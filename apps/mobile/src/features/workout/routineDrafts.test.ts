import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { act, createElement, Fragment, Suspense, use, useImperativeHandle, useLayoutEffect } from 'react';
import ts from 'typescript';

import { groupsKey, programLimits, type SessionLog } from '../../../../../packages/shared/workoutProgram.ts';
import { transferableDeviceKey } from '../backup/device.ts';
import { recordKeys } from '../sync/records.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification/index.ts';
import { parseAlternatives, writeAlternatives } from './alternatives.ts';
import { archive, type Entry, exerciseInfo, exerciseLabel, openDraft, packed, pointer } from './model.ts';
import { writingPrefix } from './memoDraft.ts';
import { copy } from './program/copy.ts';
import { initialGroups, reconcile, updateResult } from './program/live.ts';
import { readRunning } from './program/runningBooks.ts';
import { finishRegular, regularDraft, saveRegularDraft, type WorkoutPair } from './program/regular.ts';
import { programDiskPrefix } from './program/replica.ts';
import { groupsFor, saveGroups, saveProgramDraft, saveSession } from './program/state.ts';
import { createProgramView } from './program/view.ts';
import { parseRoutineDrafts, putRoutineDraft, resumeRoutine, routineKey, saveRoutineEdit, snapshotRoutine } from './routineDraftsModel.ts';
import { history, liveOf, routines, routinesKey, saveEntry, saveLive, workoutPrefix } from './state.ts';
import { applyPresses, workoutSteps } from './workoutPresses.ts';

const key = 'dayframe-routine-drafts-v1';
const original: Entry = {
  id: 'one', name: 'A', start: 0, end: 0, blocks: [[['Lift', [['12', '7', 45, false], ['15', '6', 60, false]]]]],
};
const other = { ...original, id: 'two', name: 'B' };
const resumed = '작성 중이던 루틴 초안을 불러왔어요.';

test('repeating the same save against a changed source reuses its conflict copy', () => {
  const draft = { ...openDraft(original, false, []), name: 'mine' };
  const meta = initialGroups(draft);
  const pair = { workouts: saveEntry(new Map(), { ...original, name: 'theirs' }), programs: new Map() };
  const submit = (current: WorkoutPair) => saveRoutineEdit(current, draft, meta, '2026-12-20');
  const once = submit(pair);
  assert.deepEqual(routines(once.workouts).map(p => p.name), ['theirs', 'mine · 보관본']);
  assert.deepEqual(submit(once), once);
});

test('swapping sets during recovery and back after reopening keeps the warmup at 12 kg', () => {
  const draft = openDraft(original, false, []);
  const groups = updateResult(initialGroups(draft), draft.blocks[0][0].sets[0].id, null, 'warmup')[0].groups;
  const row = { id: original.id, basis: original, slots: [{ block: 0, exercise: 0, groups }] };
  const pair = { workouts: saveEntry(new Map(), original), programs: saveGroups(new Map(), row) };
  draft.blocks[0][0].sets.reverse();
  const { initial, details, before } = resumeRoutine(snapshotRoutine(draft, undefined), row);
  initial.blocks[0][0].sets.reverse();
  const saved = saveRoutineEdit(pair, initial, reconcile(initial, details!), '2026-12-20', before);
  const [plan] = routines(saved.workouts);
  assert.deepEqual(plan, original);
  assert.deepEqual(groupsFor(saved.programs, plan)?.slots[0].groups, groups);

  // A partial match (same weights, changed reps) cannot prove a reorder.
  draft.blocks[0][0].sets[1].reps = '8';
  assert.deepEqual(resumeRoutine(snapshotRoutine(draft, undefined), row).details?.[0].groups, groups);
});

test('groups left behind by a save during recovery are not bound by a reorder', () => {
  const lift = (first: string, second: string): Entry => ({ ...original,
    blocks: [[['Lift', [['15', first, 60, false], ['15', second, 60, false]]]]] });
  const basis = lift('5', '8');
  const start = openDraft(basis, false, []);
  const groups = updateResult(initialGroups(start), start.blocks[0][0].sets[0].id, null, 'warmup')[0].groups;
  const row = { id: basis.id, basis, slots: [{ block: 0, exercise: 0, groups }] };
  // Saved as 8/8 while the groups could not be read, then only the second set changed.
  const draft = openDraft(lift('8', '8'), false, []);
  draft.blocks[0][0].sets[1].reps = '5';
  const { initial, details } = resumeRoutine(snapshotRoutine(draft, undefined), row);
  assert.deepEqual(details?.[0].groups, groups);
  assert.deepEqual(details?.[0].sets.map(s => s.id), initial.blocks[0][0].sets.map(s => s.id));
});

test('a note saved during recovery does not hide a reorder', () => {
  const start = openDraft(original, false, []);
  const groups = updateResult(initialGroups(start), start.blocks[0][0].sets[0].id, null, 'warmup')[0].groups;
  const row = { id: original.id, basis: original, slots: [{ block: 0, exercise: 0, groups }] };
  const noted = openDraft(original, false, []);
  noted.blocks[0][0].note = 'slow';
  const source = archive(noted, true, 0);
  assert.notDeepEqual(source.blocks, original.blocks);
  const draft = openDraft(source, false, []);
  draft.blocks[0][0].sets.reverse();
  const { initial, details } = resumeRoutine(snapshotRoutine(draft, undefined), row);
  const warmup = details![0].groups.find(g => g.kind === 'warmup')!.id;
  const id = details![0].sets.find(s => s.groupId === warmup)!.id;
  assert.equal(initial.blocks[0][0].sets.find(s => s.id === id)?.kg, '12');
});

test('an exercise used twice is never bound by the order of the other one', () => {
  const lifts = (second: [string, string]): Entry => ({ ...original, blocks: [['5', '8'], second].map(reps =>
    [['Lift', reps.map(r => ['15', r, 60, false])]]) as Entry['blocks'] });
  const basis = lifts(['8', '10']);
  const start = openDraft(basis, false, []);
  const groups = updateResult(initialGroups(start), start.blocks[1][0].sets[0].id, null, 'warmup')[1].groups;
  const row = { id: basis.id, basis, slots: [{ block: 1, exercise: 0, groups }] };
  const draft = openDraft(lifts(['8', '8']), false, []);
  draft.blocks[1][0].sets[1].reps = '5';
  const { initial, details } = resumeRoutine(snapshotRoutine(draft, undefined), row);
  assert.deepEqual(details?.[1].groups, groups);
  assert.deepEqual(details?.[1].sets.map(s => s.id), initial.blocks[1][0].sets.map(s => s.id));
});

test('identical sets in different groups leave the saved group order intact', () => {
  const source = structuredClone(original);
  const sets = source.blocks[0][0][1];
  sets.unshift(sets[0]);
  const draft = openDraft(source, false, []);
  const groups = updateResult(initialGroups(draft), draft.blocks[0][0].sets[0].id, null, 'warmup')[0].groups;
  draft.blocks[0][0].sets.reverse();
  const row = { id: source.id, basis: source, slots: [{ block: 0, exercise: 0, groups }] };
  assert.deepEqual(resumeRoutine(snapshotRoutine(draft, undefined), row).details?.[0].groups, groups);
});

test('only complete routine drafts are read, with a separate slot for an unnamed new routine', () => {
  const draft = openDraft(original, false, []);
  const changed = updateResult(initialGroups(draft), draft.blocks[0][0].sets[0].id, null, 'warmup');
  const edit = snapshotRoutine(draft, changed);
  const fresh = snapshotRoutine({ ...draft, source: null, name: '' }, changed);
  const corrected = { ...fresh, edited: { ...original, name: 'Corrected' }, slots: null };
  assert.equal(putRoutineDraft(null, 'first', 'new', corrected, [original])?.drafts.new, corrected);
  const valid = { version: 1, owner: 'first', drafts: { new: fresh, 'routine:one': edit } };
  const parse = (value: unknown) => parseRoutineDrafts(JSON.stringify(value));
  assert.deepEqual(parse(valid), valid);
  assert.equal(resumeRoutine(fresh).initial.name, '');
  assert.equal(resumeRoutine(fresh).initial.source, null);
  assert.equal(resumeRoutine(edit).details?.[0].groups[0].kind, 'warmup');
  const old = openDraft({ ...original, id: 'older id' }, false, []);
  const renamed = snapshotRoutine({ ...old, name: 'renamed' }, initialGroups(old));
  assert.deepEqual(parse({ ...valid, drafts: { 'routine:older id': renamed } })?.drafts['routine:older id'], renamed);
  assert.equal(parseRoutineDrafts('{'), null);
  for (const bad of [null, [], {}, { ...valid, version: 0 }, { ...valid, owner: null }]) assert.equal(parse(bad), null);
  for (const bad of [null, {}, { ...edit, source: other }, { ...edit, source: null }, { ...edit, before: {} },
    { ...edit, edited: { ...edit.edited, start: 1 } }, { ...edit, edited: { ...edit.edited, blocks: [[]] } },
    { ...edit, slots: [] }, { ...edit, slots: [{ block: 0, exercise: 0, groups: [] }] },
    { ...edit, slots: [{ block: 0, exercise: 0, groups: [{ ...changed[0].groups[0], sets: 3 }] }] }]) {
    assert.deepEqual(parse({ ...valid, drafts: { new: fresh, 'routine:one': bad } })?.drafts, { new: fresh });
  }
  assert.equal(putRoutineDraft(null, 'first', routineKey(original), snapshotRoutine(draft, initialGroups(draft)), [original]), null);
  assert.equal(putRoutineDraft(null, 'first', 'new', snapshotRoutine(openDraft(null, false, []), [])), null);
  assert.ok(!recordKeys.includes(key));
  assert.equal(transferableDeviceKey(key), false);
});

// Mount the actual tab, Editor, set controls and confirmation sheet. Native views expose their callbacks by label.
const { createRoot } = createRequire(import.meta.url)('react-dom/client');
const controls = new Set<any>();
const listeners = new Map<string, Set<(...args: any[]) => unknown>>();
function event(name: string, fn: (...args: any[]) => unknown) {
  const set = listeners.get(name) ?? new Set();
  listeners.set(name, set);
  set.add(fn);
  return { remove: () => set.delete(fn) };
}
function Control({ ref, children, ...props }: any) {
  useImperativeHandle(ref, () => ({
    isFocused: () => true, focus() {}, setSelection() {}, measureInWindow: (read: (...args: number[]) => void) => read(0, 0, 360, 780),
  }));
  useLayoutEffect(() => {
    controls.add(props);
    return () => { controls.delete(props); };
  });
  return typeof children === 'function' ? children({ pressed: false }) : children;
}
const native = {
  Control, Header: (p: any) => createElement(Fragment, null, p.left, p.right),
  Sheet: (p: any) => p.visible ? p.children : null,
  FlatList: ({ ListHeaderComponent, ListFooterComponent, data, renderItem }: any) =>
    createElement(Fragment, null, ListHeaderComponent, ...data.map((item: unknown, index: number) => renderItem({ item, index })), ListFooterComponent),
  event,
};
/** The buttons in the status bar: `phone.presses` waits there until it is answered. */
const statusBar = 'data:text/javascript,' + encodeURIComponent(`
  const { phone, native } = globalThis.routineTest;
  export default {
    /** An installed app from before the buttons has no such thing. */
    get workoutPresses() { return phone.old ? undefined : () => {
      phone.asked++;
      if (phone.deaf) { phone.deaf--; throw Error('busy'); }
      return phone.presses;
    }; }, addListener: native.event,
    workoutPressesDone(ns) { phone.answered.push(...ns); phone.presses = phone.presses.filter(row => !ns.includes(row.n)); },
  };
`);
const mock = 'data:text/javascript,' + encodeURIComponent(`
  const { phone, native } = globalThis.routineTest;
  const noop = () => null;
  export const { Control, Header, Sheet, FlatList } = native;
  export { Control as Button, Control as IconButton, Control as Chip, Control as View, Control as Pressable,
    Control as ScrollView, Control as TextInput, Control as Card, Control as Row, Control as Screen, Control as ScreenKeyboardAvoid };
  export const Txt = p => native.Control({ ...p, text: p.children, children: null });
  export const ReadinessSheet = p => native.Control({ label: '컨디션 저장', disabled: p.busy, onPress: () => p.save({ id: 'rated', date: p.date, sleep: 3 }) });
  export const BackHandler = { addEventListener: native.event }, AppState = BackHandler;
  export const Keyboard = { addListener: native.event, dismiss: noop, isVisible: () => phone.keyboard }, AccessibilityInfo = { sendAccessibilityEvent: noop };
  export const router = { canGoBack: () => true, back: () => phone.exits++ }, haptic = { tap: noop };
  export const activateKeepAwakeAsync = async () => {}, deactivateKeepAwake = activateKeepAwakeAsync;
  export const Platform = { OS: 'android', select: choices => choices.android }, StyleSheet = { create: Object }, useWindowDimensions = () => ({ width: 360, height: 780, fontScale: 1 });
  export const useTheme = () => ({ colors: {} }), space = {}, radius = {}, type = {}, CARD_GAP = 8, CARD_INSET = 12;
  export const useLogicalTodayKey = () => '2026-12-20';
  const navigation = { setOptions: noop };
  export const Temporal = { PlainDate: { from: String } }, formatDate = String, formatTime = String;
  export const useNavigation = () => navigation;
  export const useSafeAreaInsets = () => ({ left: 0, right: 0, bottom: 0 }), usePersonalPrefs = () => ({ dayStartHour: 0 });
  export const useSession = () => ({ account: phone.owner && { id: phone.owner } }), claimedAccountId = () => phone.owner;
  export const usePrograms = () => ({ view: phone.view(), date: '2026-12-20', sheets: noop, legacy: phone.legacy, pending: phone.pending });
  export const useScreenFocused = () => phone.focused, useLocalSearchParams = () => ({ session: phone.session }), KEY_PRIORITY = {};
  export { noop as useScreenContext, noop as useKeyHandler, noop as useAddShortcut, noop as useTabScrollTop,
    noop as useAssistantSource, noop as AssistantButton, noop as safeBack, noop as BackToRecords, noop as elevation,
    noop as ProgressBar, noop as Icon, noop as Loading, noop as Segmented, noop as Divider, noop as useSubmitShortcut,
    noop as ProgramHome, noop as Days, noop as Library, noop as MaxSheet, noop as FourWeeks, noop as ImportPreview, noop as pickWorkbook,
    noop as logicalTodayInfoAtMs, activateKeepAwakeAsync as prepareAlerts, noop as PlanRow, noop as RoutineToggle, noop as matchesCombo, noop as ToastHost,
    noop as useSortScroll, noop as SortableList, noop as SortScrollContext, noop as tabBeforeWorkout,
    noop as useRecovery, noop as accountRpc, noop as refreshAccount,
    noop as sayDone, noop as Blocks, noop as canPickWorkbook, noop as deviceTimeZone, noop as logicalDateForInstant };
  export default {
    getAllKeys: async () => [...phone.disk.keys()],
    multiGet: async keys => {
      if (keys.includes(phone.failRead)) throw Error('unreadable');
      if (phone.holdRead && keys.some(k => k.includes(phone.holdRead.key))) await phone.holdRead.read.promise;
      return keys.map(k => [k, phone.disk.get(k) ?? null]);
    },
    multiSet: async pairs => {
      if (phone.fail && pairs.some(([k]) => k === phone.fail)) throw Error('disk full');
      if (phone.hold && pairs.some(([k]) => k === phone.hold.key)) await phone.hold.write.promise;
      for (const [k,v] of pairs) { phone.writes.push(k); phone.disk.set(k, v); }
      if (pairs.some(([k]) => k === phone.loseReply)) { phone.loseReply = ''; throw Error('lost reply'); }
    },
    multiRemove: async keys => keys.forEach(k => phone.disk.delete(k)),
  };
`);

test('routine drafts on the phone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let storage: typeof import('../sync/storage.ts');
  let local: typeof import('../../lib/localStore.ts');
  const phone = {
    owner: 'first' as string | null, disk: new Map<string, string>(), writes: [] as string[], fail: '', focused: true, legacy: false, pending: false,
    failRead: '', holdRead: undefined as { key: string; read: PromiseWithResolvers<void> } | undefined, loseReply: '', hold: undefined as { key: string; write: PromiseWithResolvers<void> } | undefined,
    keyboard: false, exits: 0, session: '', presses: [] as WorkoutPress[], answered: [] as number[],
    /** How often Android cannot say what was pressed, and whether the workout stands on two screens. */
    deaf: 0, twice: false,
    /** A tab that is not in front is not drawn, and keeps all it has. */
    frozen: false,
    /** How often it was asked, and whether it is an app without the buttons. */
    asked: 0, old: false,
    /** The programs as the app itself reads them. */
    programs: false,
    view: () => createProgramView()(storage.programSnapshot(phone.owner!), undefined, '2026-12-20'),
  };
  const win = { HTMLIFrameElement: class {} };
  Object.assign(globalThis, {
    routineTest: { phone, native }, window: win, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  });
  const src = new URL('../../', import.meta.url);
  let boot = 0;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name.endsWith('/modules/focus-live-notification')) return { shortCircuit: true, url: statusBar };
      if (name === 'react-native' || name === 'expo-router' || name === 'react-native-safe-area-context' ||
        name === 'expo-keep-awake' || name === '@react-native-async-storage/async-storage' || /\/(Measures|ProgramHome|usePrograms|FourWeeks|ImportPreview|picker)$/.test(name) && !(phone.programs && name.endsWith('/usePrograms')) ||
        (name.startsWith('@/') && !/^@\/(lib\/(back|inUse|josa|localStore|toast)|components\/(ConfirmSheet|confirmCopy)|features\/(workout\/|sync\/storage|settings\/accountPreferences))/.test(name))) {
        return { shortCircuit: true, url: mock };
      }
      if (name.startsWith('@/') || (name.startsWith('.') && context.parentURL?.startsWith(src.href))) {
        const base = name.startsWith('@/') ? new URL(name.slice(2), src) : new URL(name, context.parentURL);
        if (!/\.tsx?$/.test(base.pathname)) base.pathname += existsSync(new URL(base.href + '.ts')) ? '.ts' : '.tsx';
        if (/\/(workout|WorkoutEditor|RoutineEditor|Editor|usePrograms)\.tsx$|\/(localStore|storage|disk|useWorkoutPresses|runningStore)\.ts$/.test(base.pathname)) base.search = 'boot=' + boot;
        return next(base.href, context);
      }
      return next(name, context);
    },
    load(url, context, next) {
      if (!url.startsWith(src.href) || !new URL(url).pathname.endsWith('.tsx')) return next(url, context);
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    },
  });
  t.after(() => hooks.deregister());
  const host = () => ({ nodeType: 1, tagName: 'DIV', addEventListener() {},
    ownerDocument: { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} } });
  let root: ReturnType<typeof createRoot>, Tab: typeof import('../../app/(tabs)/workout.tsx').default;
  /** The app as a whole also listens to the status bar. */
  let shell: (() => ReturnType<typeof createElement>) | undefined;
  const book = () => storage.workoutSnapshot(phone.owner!)!;
  const plans = () => routines(book());
  const render = () => act(async () => root.render(createElement(shell ?? Tab)));
  const unmount = () => act(async () => root.unmount());
  async function launch() {
    boot++;
    storage = await import('../sync/storage.ts');
    local = await import('../../lib/localStore.ts');
    Tab = (await import('../../app/(tabs)/workout.tsx')).default;
    await storage.bindRecords(phone.owner!, phone.owner);
    await storage.accessWorkoutPair(phone.owner!);
    root = createRoot(host());
    if (shell) await listen();
    await render();
  }
  const never = new Promise<never>(() => {});
  const Ice = () => use(never);
  async function listen() {
    const { useWorkoutPresses } = await import('./useWorkoutPresses.ts');
    const tab = Tab;
    shell = function Shell() { useWorkoutPresses(phone.owner ?? undefined); return createElement(Fragment, null,
      createElement(Suspense, { fallback: null }, phone.frozen && createElement(Ice), createElement(tab)), phone.twice && createElement(tab)); };
  }
  async function restart() {
    // Abrupt stop: only what made it to disk BEFORE cleanup can reach the next JS runtime.
    const disk = new Map(phone.disk);
    await unmount();
    phone.disk = disk;
    await launch();
  }
  const drafts = () => parseRoutineDrafts(phone.disk.get(key) ?? '')?.drafts ?? {};
  const find = (name: string) => [...controls].reverse().find(p => (p.accessibilityLabel ?? p.label ?? p.text) === name);
  function get(name: string) {
    const p = find(name);
    assert.ok(p, 'missing ' + name);
    return p;
  }
  const tap = (label: string) => act(async () => {
    const p = get(label);
    assert.ok(!p.disabled, 'disabled ' + label);
    p.onPress();
  });
  // The one at the top: the big one below has the same name once every set is done.
  const tapFinish = () => act(async () => [...controls].find(p => p.accessibilityLabel === '마치기')!.onPress({ nativeEvent: {} }));
  const type = (label: string, text: string) => act(async () => get(label).onChangeText(text));
  const emit = (name: string, value?: string) => act(async () => {
    if (name === 'keyboardDidShow' || name === 'keyboardDidHide') phone.keyboard = name === 'keyboardDidShow';
    const entries = [...listeners.get(name) ?? []];
    assert.ok(entries.length, name);
    for (const fn of entries.reverse()) if (fn(value)) break;
  });
  const back = () => emit('hardwareBackPress');
  const name = '루틴 이름';
  const input = (label = name) => get(label).value;
  const tick = (ms: number) => act(async () => t.mock.timers.tick(ms));
  const update = (value: Entry | null, source = original) => act(async () => {
    await storage.accessWorkouts('first', b => saveEntry(b, value, source));
  });
  t.beforeEach(async () => {
    Object.assign(phone, { owner: 'first', focused: true, fail: '', failRead: '', holdRead: undefined, loseReply: '', hold: undefined,
      legacy: false, pending: false, writes: [], disk: new Map(), keyboard: false, exits: 0, session: '', presses: [], answered: [], deaf: 0, twice: false, frozen: false, asked: 0, old: false, programs: false });
    await launch();
    await act(async () => {
      await storage.accessWorkouts('first', book => saveEntry(saveEntry(book, original), other));
    });
  });
  t.afterEach(unmount);

  for (const removed of [false, true]) await t.test('returning to the old source keeps an edit after a remote ' +
    (removed ? 'deletion' : 'change'), async () => {
    await tap('A 수정');
    await type(name, 'in progress');
    await tick(1000);
    await update(removed ? null : { ...original, name: 'theirs' });
    await type(name, 'A');
    await back();
    await restart();
    await tap(removed ? '이 초안 이어 쓰기 · A' : 'theirs 수정');
    get(resumed);
    assert.equal(input(), 'A');
    await tap('저장');
    assert.ok(plans().some(p => p.name === 'A · 보관본'));
  });

  await t.test('a failed draft read blocks writes until the saved slots can be merged', async () => {
    await tap('A 수정');
    await type(name, 'kept');
    await back();
    const before = phone.disk.get(key);
    phone.failRead = key;
    await restart();
    await tap('B 수정');
    await type(name, 'typing');
    await tick(1000);
    assert.equal(input(), 'typing');
    assert.equal(phone.disk.get(key), before);
    phone.failRead = '';
    await emit('change', 'background');
    await restart();
    assert.equal(drafts()['routine:one'].edited.name, 'kept');
    assert.equal(drafts()['routine:two'].edited.name, 'typing');
  });

  await t.test('the first write after a read error never erases an unseen draft in the same slot', async () => {
    await tap('A 수정');
    await type(name, 'unseen');
    await back();
    phone.failRead = key;
    await restart();
    await tap('A 수정');
    assert.equal(input(), 'A');
    phone.failRead = '';
    await type(name, 'separate');
    await tick(1000);
    await tap('저장');
    assert.equal(plans()[0].name, 'separate');
    await restart();
    await tap('separate 수정');
    assert.equal(input(), 'unseen');
  });

  await t.test('a failed autosave retries without another keystroke on background and leaving', async () => {
    await tap('A 수정');
    for (const event of ['background', 'back']) {
      phone.fail = key;
      await type(name, event);
      await tick(1000);
      assert.notEqual(drafts()['routine:one']?.edited.name, event);
      phone.fail = '';
      if (event === 'background') await emit('change', event);
      else await back();
      assert.equal(drafts()['routine:one'].edited.name, event);
    }
  });

  await t.test('복제 copies the routine as it was saved and keeps its draft, and 삭제 asks first', async () => {
    await tap('A 수정');
    await type(name, 'changed');
    await tap('저장된 루틴 복제');
    assert.deepEqual(plans().map(plan => plan.name), ['A', 'B', 'A 복사본']);
    assert.deepEqual(plans()[2].blocks, plans()[0].blocks);
    await restart();
    await tap('A 수정');
    assert.equal(input(), 'changed');
    await tap('저장된 루틴 복제');
    assert.equal(plans().length, 4);
    assert.equal(drafts()['routine:one'].edited.name, 'changed');
    await tap('B 수정');
    await tap('루틴 복제');
    assert.equal(plans()[4].name, 'B 복사본');
    await tap('A 수정');
    await tap('루틴 삭제');
    assert.equal(plans().length, 5);
    await tap([...controls].reverse().find(p => p.label === '삭제' && p.kind !== 'secondary')!.label);
    assert.deepEqual(plans().map(plan => plan.name), ['B', 'A 복사본', 'A 복사본', 'B 복사본']);
    get('이 초안 이어 쓰기 · changed');
  });

  const past: Entry = { ...original, id: 'then', name: 'Then', start: 1000, end: 2000 };
  async function openPast() {
    phone.session = past.id;
    await restart();
  }
  const memo = () => get('Lift 한 줄 메모').accessibilityValue?.text;
  const pastPage = () => [...phone.disk.keys()].find(k => k.startsWith(workoutPrefix('first')) && phone.disk.get(k)!.includes('Then'))!;
  const toast = await import('../../lib/toast.ts');
  t.after(toast.registerToastHost(1));
  /** A record with a memo that was not saved yet. */
  async function openWritten() {
    await act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, past)); });
    await openPast();
    await tap('Lift 한 줄 메모');
    await type('Lift 한 줄 메모', 'heavy');
    await openPast();
    assert.equal(memo(), 'heavy');
  }
  await t.test('기록 삭제 leaves what was written, for 실행 취소 and when it fails', async () => {
    await openWritten();
    phone.fail = pastPage();
    await tap('기록 삭제');
    await tap('삭제');
    assert.equal(toast.getToastSnapshot().toast?.tone, 'error');
    assert.equal(memo(), 'heavy');
    assert.ok(!get('저장').disabled && !get('기록 삭제').disabled);
    phone.fail = '';
    await openPast();
    await tap('기록 삭제');
    await tap('삭제');
    assert.equal(history(book()).length, 0);
    get('A 수정');
    await act(async () => { toast.triggerActiveToastAction(); });
    assert.deepEqual(history(book()), [past]);
    await openPast();
    assert.equal(memo(), 'heavy');
  });

  for (const press of ['Back', '저장', '취소', '기록 삭제']) await t.test(press + ' does nothing while a record is being deleted', async () => {
    await openWritten();
    const write = Promise.withResolvers<void>();
    phone.hold = { key: pastPage(), write };
    await tap('기록 삭제');
    await tap('삭제');
    if (press === 'Back') await back();
    else await act(async () => get(press).onPress());
    if (press === '기록 삭제' && find('삭제')) await tap('삭제');
    get('Lift 한 줄 메모');
    phone.hold = undefined;
    await act(async () => write.resolve());
    assert.deepEqual(history(book()), []);
    get('A 수정');
    await act(async () => { toast.triggerActiveToastAction(); });
    assert.deepEqual(history(book()), [past]);
    await openPast();
    assert.equal(memo(), 'heavy');
  });

  const newerLine = '저장된 내용이 삭제돼요. 수정을 시작한 뒤 바뀌어 지금 화면과 달라요.';
  const with99 = (entry: Entry) => { const next = structuredClone(entry); next.blocks[0][0][1][0][0] = '99'; return next; };
  await t.test('an old draft over a routine changed since: 삭제 says so, and 실행 취소 brings back both', async () => {
    await tap('A 수정');
    await type('Lift 루틴 메모', 'mine');
    await back();
    const draft = { ...openDraft(original, true, [], 5000), blocks: openDraft(with99(original), true, [], 5000).blocks };
    draft.blocks[0][0].sets[0].done = true;
    await act(async () => { await storage.accessWorkoutPair('first', pair =>
      saveRegularDraft(pair, { version: 1, date: '2026-12-20', draft, exercises: initialGroups(draft) })); });
    await tapFinish();
    await tap('루틴에도 반영');
    const saved = plans()[0];
    assert.equal(saved.blocks[0][0][1][0][0], '99');
    await tap('A 수정');
    assert.equal(input('Lift 루틴 메모'), 'mine');
    await tap('저장된 루틴 복제');
    assert.deepEqual(plans()[2].blocks, saved.blocks);
    await tap('A 수정');
    await tap('루틴 삭제');
    get(newerLine);
    await tap([...controls].reverse().find(p => p.label === '삭제' && p.kind !== 'secondary')!.label);
    assert.deepEqual(plans().map(plan => plan.name), ['B', 'A 복사본']);
    await act(async () => { toast.triggerActiveToastAction(); });
    assert.deepEqual(plans()[0], saved);
    await tap('A 수정');
    assert.equal(input('Lift 루틴 메모'), 'mine');
  });

  await t.test('an old memo over a record changed since: 삭제 says so, and 실행 취소 brings back both', async () => {
    await openWritten();
    const saved = with99(past);
    await act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, saved, past)); });
    await openPast();
    assert.equal(memo(), 'heavy');
    await tap('기록 삭제');
    get(newerLine);
    await tap('삭제');
    assert.deepEqual(history(book()), []);
    await act(async () => { toast.triggerActiveToastAction(); });
    assert.deepEqual(history(book()), [saved]);
    await openPast();
    assert.equal(memo(), 'heavy');
  });

  await t.test('a version that comes while the page or its question is open is not deleted unsaid', async () => {
    await tap('A 수정');
    await tap('루틴 삭제');
    assert.equal(find(newerLine), undefined);
    await update(with99(original));
    await tap('삭제');
    assert.deepEqual(plans()[0], with99(original));
    assert.match(toast.getToastSnapshot().toast!.message, /바뀌었어요/);
    await tap('루틴 삭제');
    get(newerLine);
    await tap('삭제');
    assert.deepEqual(plans().map(plan => plan.id), ['two']);
  });

  await t.test('a record whose unsaved text cannot be read can still be deleted', async () => {
    await act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, past)); });
    phone.failRead = writingPrefix('first') + 'row/' + past.id;
    await openPast();
    assert.equal(find('기록 삭제'), undefined);
    await act(async () => { toast.triggerActiveToastAction(); });
    assert.equal(history(book()).length, 1);
    await tap('삭제');
    assert.deepEqual(history(book()), []);
    await act(async () => { toast.triggerActiveToastAction(); });
    assert.deepEqual(history(book()), [past]);
  });

  await t.test('a record that is read late does not open over the routine opened since', async () => {
    await act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, past)); });
    const read = Promise.withResolvers<void>();
    phone.holdRead = { key: '/row/' + past.id, read };
    await openPast();
    await tap('B 수정');
    phone.holdRead = undefined;
    await act(async () => read.resolve());
    assert.equal(input(), 'B');
    await tap('루틴 삭제');
    get('B 루틴을 삭제할까요?');
    await tap('삭제');
    assert.deepEqual(plans().map(plan => plan.name), ['A']);
    assert.deepEqual(history(book()), [past]);
  });

  for (const trigger of ['background', 'blur', 'reopen']) await t.test('a failed discard retries on ' + trigger, async () => {
    await tap('A 수정');
    await type(name, 'discard me');
    await back();
    await tap('A 수정');
    await tap('삭제');
    phone.fail = key;
    await tap('삭제');
    assert.ok(drafts()['routine:one']);
    phone.fail = '';
    if (trigger === 'background') await emit('change', 'background');
    if (trigger === 'blur') { phone.focused = false; await render(); }
    if (trigger === 'reopen') {
      await tap('A 수정');
      assert.equal(input(), 'A');
      await back();
    }
    await restart();
    assert.deepEqual(drafts(), {});
  });

  await t.test('a linked set still follows after restart, a manually filled field does not', async () => {
    await tap('새 루틴');
    await tap('운동 추가');
    await type('운동 이름', 'Row');
    await tap('추가');
    await tap('닫기');
    await tap('Row 세트 추가');
    await type('Row 1세트 무게 kg', '2');
    await type('Row 2세트 횟수', '7');
    assert.equal(input('Row 2세트 무게 kg'), '2');
    await back();
    await restart();
    await tap('새 루틴');
    await type('Row 1세트 무게 kg', '25');
    await type('Row 1세트 횟수', '9');
    assert.equal(input('Row 2세트 무게 kg'), '25');
    assert.equal(input('Row 2세트 횟수'), '7');
  });

  await t.test('untouched, cancelled add and reverted edits leave no draft', async () => {
    await tap('새 루틴');
    await tap('운동 추가');
    await type('운동 이름', 'unsubmitted');
    await type('운동 이름', '');
    await tap('닫기');
    await tap('취소');
    await tap('A 수정');
    await type(name, 'A+');
    await type(name, 'A');
    await back();
    assert.ok(!phone.writes.includes(key));
    await tap('A 수정');
    await type('Lift 루틴 메모', 'temporary');
    await tick(1000);
    assert.ok(drafts()['routine:one']);
    await type('Lift 루틴 메모', '');
    await back();
    assert.deepEqual(drafts(), {});
  });

  await t.test('fast typing and ✕ in one batch keep the final value, separately for each routine', async () => {
    await tap('A 수정');
    await act(async () => {
      for (let i = 1; i <= 100; i++) get(name).onChangeText('A' + i);
      assert.ok(!phone.writes.includes(key));
      get('취소').onPress();
    });
    assert.equal(drafts()['routine:one'].edited.name, 'A100');
    assert.equal(plans()[0].name, 'A');
    await tap('B 수정');
    assert.equal(find(resumed), undefined);
    await type(name, 'B edit');
    await back();
    await tap('A 수정');
    assert.equal(input(), 'A100');
    get(resumed);
    await tap('취소');
    assert.equal(phone.writes.filter(k => k === key).length, 2);
  });

  await t.test('one second after the last change, a cold launch resumes the new routine with all its sets and notes', async () => {
    await tap('새 루틴');
    await tap('운동 추가');
    await type('운동 이름', 'Row');
    await tap('추가');
    await tap('닫기');
    await tap('Row 세트 추가');
    await type('Row 1세트 무게 kg', '21.5');
    await type('Row 2세트 횟수', '9');
    await tap('Row 1세트 상세');
    await tap('워밍업');
    await tap('저장');
    await tap('운동 추가');
    await type('운동 이름', 'Pull');
    await tap('추가');
    await tap('닫기');
    await tap('Pull 메뉴');
    await tap('묶음 운동 만들기');
    await tap('Row');
    await type('Row 대체 운동 이름', 'Alternate');
    await tap('Row 대체 운동 추가');
    await tick(990);
    await type('Row 루틴 메모', 'one\ntwo');
    await tick(999);
    assert.equal(phone.disk.has(key), false);
    await tick(1);
    assert.ok(drafts().new);
    assert.equal(phone.writes.filter(k => k === key).length, 1);
    await restart();
    await tap('새 루틴');
    get(resumed);
    assert.equal(input(), '');
    assert.equal(input('Row 루틴 메모'), 'one\ntwo');
    get('Alternate 대체 운동 삭제');
    get('워밍업 1세트');
    assert.equal(input('Row 1세트 무게 kg'), '21.5');
    assert.equal(input('Row 2세트 횟수'), '9');
    assert.deepEqual(drafts().new.edited.blocks.map(b => b.map(ex => ex[0].split('\n')[0])), [['Row', 'Pull']]);
    await type(name, 'New');
    await tap('저장');
    const saved = plans().find(p => p.name === 'New')!;
    assert.equal(saved.blocks.length, 1);
    assert.equal(groupsFor(storage.programSnapshot('first')!, saved)?.slots[0].groups[0].kind, 'warmup');
    assert.deepEqual(drafts(), {});
    await tap('새 루틴');
    assert.equal(input(), '');
    assert.equal(find(resumed), undefined);
  });

  await t.test('Back dismisses the menu, panel, keypad and keyboard before leaving the editor', async () => {
    await tap('A 수정');
    await type(name, 'kept');
    await tap('Lift 메뉴');
    get('메뉴 닫기');
    await back();
    assert.equal(find('메뉴 닫기'), undefined);
    await tap('운동 추가');
    await back();
    assert.equal(input(), 'kept');
    await act(async () => get('Lift 1세트 횟수').onFocus());
    get('숫자판 닫기');
    await back();
    assert.equal(find('숫자판 닫기'), undefined);
    await emit('keyboardDidShow');
    await back();
    assert.equal(input(), 'kept');
    await emit('keyboardDidHide');
    await back();
    assert.equal(find(name), undefined);
    await restart();
    await tap('A 수정');
    assert.equal(input(), 'kept');
  });

  await t.test('tab blur, background and unmount flush immediately, even before the timer', async () => {
    await tap('새 루틴');
    await type(name, 'blur');
    phone.focused = false;
    await render();
    assert.equal(drafts().new.edited.name, 'blur');
    phone.focused = true;
    await render();
    assert.equal(input(), 'blur');
    await type(name, 'background');
    await emit('change', 'background');
    assert.equal(drafts().new.edited.name, 'background');
    await restart();
    await tap('새 루틴');
    assert.equal(input(), 'background');
    await type(name, 'unmount');
    await unmount();
    assert.equal(drafts().new.edited.name, 'unmount');
    await launch();
    await tap('새 루틴');
    assert.equal(input(), 'unmount');
  });

  await t.test('failed 저장 keeps the latest edit across restart, retry clears only that routine', async () => {
    await tap('새 루틴');
    await type(name, 'another draft');
    await tap('취소');
    await tap('A 수정');
    await type(name, 'before');
    await tick(1000);
    await type(name, 'after');
    phone.fail = workoutPrefix('first') + routinesKey;
    await tap('저장');
    get('저장하지 못했어요 · 다시 시도');
    assert.equal(drafts()['routine:one'].edited.name, 'after');
    assert.equal(plans()[0].name, 'A');
    phone.fail = '';
    await restart();
    await tap('A 수정');
    assert.equal(input(), 'after');
    await tap('저장');
    await tick(2000);
    assert.equal(plans()[0].name, 'after');
    assert.deepEqual(Object.keys(drafts()), ['new']);
    await tap('after 수정');
    assert.equal(find(resumed), undefined);
  });

  await t.test('a note too long to save with its groups still reopens for correction', async () => {
    await tap('A 수정');
    await tap('Lift 1세트 상세');
    await tap('워밍업');
    await tap('저장');
    const note = 'n'.repeat(programLimits.pageBytes);
    await type('Lift 루틴 메모', note);
    await tap('저장');
    get('저장하지 못했어요 · 다시 시도');
    await restart();
    await tap('A 수정');
    assert.equal(input('Lift 루틴 메모').length, note.length);
    get('워밍업 1세트');
    await type('Lift 루틴 메모', 'shortened');
    await tap('저장');
    assert.ok(plans()[0].blocks[0][0][0].includes('shortened'));
    assert.deepEqual(drafts(), {});
  });

  await t.test('Back while saving cannot let the first save close or erase a later edit', async () => {
    await tap('A 수정');
    await type(name, 'submitted');
    const write = Promise.withResolvers<void>();
    phone.hold = { key: workoutPrefix('first') + routinesKey, write };
    await tap('저장');
    assert.equal(drafts()['routine:one'].edited.name, 'submitted');
    await back();
    await tap('A 수정');
    await type(name, 'still typing');
    await tick(1000);
    await act(async () => { write.resolve(); });
    assert.equal(plans()[0].name, 'submitted');
    assert.equal(input(), 'still typing');
    assert.equal(drafts()['routine:one'].edited.name, 'still typing');
  });

  for (const lost of [false, true]) await t.test('a name-only correction survives a new routine save ' +
    (lost ? 'after a lost reply' : 'still in flight'), async () => {
    await tap('새 루틴');
    await type(name, 'Typo');
    await tap('운동 추가');
    await type('운동 이름', 'Pull');
    await tap('추가');
    await tap('닫기');
    const write = Promise.withResolvers<void>();
    const page = workoutPrefix('first') + routinesKey;
    if (lost) phone.loseReply = page;
    else phone.hold = { key: page, write };
    await tap('저장');
    if (lost) get('저장하지 못했어요 · 다시 시도');
    else {
      await back();
      await tap('새 루틴');
    }
    await type(name, 'Corrected');
    await tap('저장');
    await act(async () => { write.resolve(); });
    const corrected = plans().find(p => p.name === 'Corrected' || p.name === 'Corrected · 보관본');
    assert.equal(corrected?.blocks[0][0][0], 'Pull');
    assert.deepEqual(drafts(), {});
  });

  await t.test('only explicit confirmation discards, even with a pending keystroke', async () => {
    await tap('A 수정');
    await type(name, 'A+');
    await tap('취소');
    await tap('A 수정');
    await tap('삭제');
    get('이 초안을 삭제할까요? 삭제하면 되돌릴 수 없어요.');
    await tap('취소');
    assert.equal(input(), 'A+');
    await type(name, 'A++');
    await tap('삭제');
    await tap('삭제');
    await tick(2000);
    await restart();
    assert.deepEqual(drafts(), {});
    await tap('A 수정');
    assert.equal(input(), 'A');
    assert.equal(find(resumed), undefined);
  });

  for (const removed of [false, true]) await t.test('a routine ' + (removed ? 'deleted' : 'edited') + ' elsewhere stays that way, with the edit saved apart', async () => {
    await tap('A 수정');
    await type(name, 'mine');
    await tap('Lift 1세트 상세');
    await tap('워밍업');
    await tap('저장');
    await back();
    await update(removed ? null : { ...original, name: 'theirs' });
    await restart();
    await tap(removed ? '이 초안 이어 쓰기 · mine' : 'theirs 수정');
    assert.equal(input(), 'mine');
    await type('Lift 루틴 메모', 'more');
    await tap('저장');
    assert.equal(plans().find(p => p.id === 'one')?.name, removed ? undefined : 'theirs');
    const copy = plans().find(p => p.name === 'mine · 보관본')!;
    assert.notEqual(copy.id, original.id);
    assert.ok(copy.blocks[0][0][0].includes('more'));
    assert.equal(groupsFor(storage.programSnapshot('first')!, copy)?.slots[0].groups[0].kind, 'warmup');
    assert.deepEqual(drafts(), {});
  });

  await t.test('editing just the group kind cannot overwrite a newer group with an unchanged routine', async () => {
    const group = (kind: 'top' | 'backoff') => ({ id: 'one', basis: original, slots: [{ block: 0, exercise: 0,
      groups: [{ id: 'g', kind, sets: 2, reps: null, targetRpe: null }] }] });
    await storage.accessPrograms('first', book => saveGroups(book, group('top')));
    await tap('A 수정');
    await tap('Lift 1세트 상세');
    await tap('워밍업');
    await tap('저장');
    await back();
    await storage.accessPrograms('first', book => saveGroups(book, group('backoff'), group('top')));
    await restart();
    await tap('A 수정');
    get('워밍업 1세트');
    await tap('저장');
    const programs = storage.programSnapshot('first')!;
    assert.deepEqual(groupsFor(programs, original), group('backoff'));
    const copy = plans().find(p => p.name === 'A · 보관본')!;
    assert.equal(groupsFor(programs, copy)?.slots[0].groups[0].kind, 'warmup');
  });

  await t.test('a draft now identical to the saved routine is not offered', async () => {
    await tap('A 수정');
    await type(name, 'both');
    await back();
    await update({ ...original, name: 'both' });
    await tap('both 수정');
    assert.equal(input(), 'both');
    assert.equal(find(resumed), undefined);
    assert.deepEqual(drafts(), {});
  });

  await t.test('a saved new routine does not occupy the new slot again, even after a rename', async () => {
    await tap('새 루틴');
    await type(name, 'complete');
    await tap('운동 추가');
    await type('운동 이름', 'Pull');
    await tap('추가');
    await tap('닫기');
    await emit('change', 'inactive');
    const oldDraft = phone.disk.get(key)!;
    await tap('저장');
    const saved = plans().find(p => p.name === 'complete')!;
    await update({ ...saved, name: 'renamed' }, saved);
    phone.disk.set(key, oldDraft);
    await restart();
    await tap('새 루틴');
    assert.equal(input(), '');
    assert.equal(find(resumed), undefined);
    assert.deepEqual(drafts(), {});
  });

  await t.test('only the saved conflict copy clears its draft after a stop before cleanup', async () => {
    await tap('A 수정');
    await type(name, 'mine');
    await back();
    const draft = phone.disk.get(key)!;
    await update(null);
    await act(async () => {
      await storage.accessWorkouts('first', b => saveEntry(b, { ...original, id: 'unrelated', name: 'mine · 보관본' }));
    });
    await restart();
    await tap('이 초안 이어 쓰기 · mine');
    await tap('저장');
    assert.equal(plans().filter(p => p.name === 'mine · 보관본').length, 2);
    phone.disk.set(key, draft);
    await restart();
    assert.equal(find('이 초안 이어 쓰기 · mine'), undefined);
    assert.deepEqual(drafts(), {});
  });

  await t.test('a pre-upgrade draft saved without typing again also survives a lost reply and restart', async () => {
    const legacy = { source: original, before: null, edited: { ...original, name: 'mine' }, slots: null };
    phone.disk.set(key, JSON.stringify({ version: 1, owner: 'first', drafts: { 'routine:one': legacy } }));
    await update({ ...original, name: 'theirs' });
    await restart();
    await tap('theirs 수정');
    phone.loseReply = workoutPrefix('first') + routinesKey;
    await tap('저장');
    get('저장하지 못했어요 · 다시 시도');
    await restart();
    assert.deepEqual(plans().map(p => p.name), ['theirs', 'B', 'mine · 보관본']);
    assert.deepEqual(drafts(), {});
  });

  for (const conflict of [false, true]) await t.test('retry after losing the reply for ' +
    (conflict ? 'a conflict copy' : 'a group edit') + ' saves once', async () => {
    await tap('A 수정');
    await tap('Lift 1세트 상세');
    await tap('워밍업');
    await tap('저장');
    if (conflict) await update({ ...original, name: 'theirs' });
    phone.loseReply = programDiskPrefix('first') + groupsKey;
    await tap('저장');
    get('저장하지 못했어요 · 다시 시도');
    await tap('저장하지 못했어요 · 다시 시도');
    assert.equal(plans().length, conflict ? 3 : 2);
    const saved = plans().find(p => p.name === (conflict ? 'A · 보관본' : 'A'))!;
    assert.equal(groupsFor(storage.programSnapshot('first')!, saved)?.slots[0].groups[0].kind, 'warmup');
    assert.deepEqual(drafts(), {});
  });

  await t.test('a second editor saving the same draft while the first copy is in flight makes only one', async () => {
    await tap('A 수정');
    await type(name, 'mine');
    await update({ ...original, name: 'theirs' });
    const write = Promise.withResolvers<void>();
    phone.hold = { key: workoutPrefix('first') + routinesKey, write };
    await tap('저장');
    await back();
    await tap('theirs 수정');
    assert.equal(input(), 'mine');
    await tap('Lift 1세트 상세');
    await tap('저장');
    await tap('저장');
    await act(async () => { write.resolve(); });
    assert.deepEqual(plans().map(p => p.name), ['theirs', 'B', 'mine · 보관본']);
    assert.deepEqual(drafts(), {});
  });

  await t.test('a draft begun during recovery keeps current groups only on matching exercises and set counts', async () => {
    const source: Entry = { ...original, blocks: [...original.blocks, [['Row', [['', '', 90, false]]]], [['Press', [['', '', 90, false]]]]] };
    await update(source);
    phone.legacy = true;
    await render();
    await tap('A 수정');
    await tap('Lift 세트 추가');
    await type('Row 루틴 메모', 'keep');
    await tap('Press 메뉴');
    await tap('운동 바꾸기');
    await tap('다른 운동 찾기');
    await type('운동 이름', 'Curl');
    await tap('운동 바꾸기');
    await back();
    assert.equal(drafts()['routine:one'].slots, null);
    const group = { id: 'g', kind: 'warmup' as const, sets: 1, reps: null, targetRpe: null };
    const slot = { block: 1, exercise: 0, groups: [group] };
    // The old row also had Curl. The draft replaced Press, so that earlier Curl's group must stay detached.
    const basis = structuredClone(source);
    basis.blocks[2][0][0] = 'Curl';
    await storage.accessPrograms('first', b => saveGroups(b, { id: source.id, basis,
      slots: [{ block: 0, exercise: 0, groups: [{ ...group, sets: 2 }] }, slot, { ...slot, block: 2 }] }));
    phone.legacy = false;
    await restart();
    await tap('A 수정');
    get('워밍업 1세트');
    get('Lift 3세트 상세');
    get('Curl 1세트 상세');
    await tap('저장');
    assert.equal(plans().length, 2);
    const saved = groupsFor(storage.programSnapshot('first')!, plans()[0])!;
    assert.deepEqual(saved.basis, plans()[0]);
    assert.deepEqual(saved.slots[1], slot);
    assert.equal(saved.slots[0].groups[0].kind, 'work');
    assert.equal(saved.slots[0].groups[0].sets, 3);
    assert.equal(saved.slots[2].groups[0].kind, 'work');
  });

  await t.test('an earlier rename leaves groups attached after a restart without a spurious conflict', async () => {
    const slot = { block: 0, exercise: 0, groups: [{ id: 'g', kind: 'top' as const, sets: 2, reps: 5, targetRpe: null }] };
    await storage.accessPrograms('first', b => saveGroups(b, { id: original.id, basis: original, slots: [slot] }));
    const renamed = { ...original, name: 'renamed' };
    await update(renamed);
    await tap('renamed 수정');
    await type('Lift 루틴 메모', 'after rename');
    await back();
    await restart();
    await tap('renamed 수정');
    await tap('저장');
    assert.equal(plans().length, 2);
    const saved = plans()[0];
    assert.ok(saved.blocks[0][0][0].includes('after rename'));
    assert.deepEqual(groupsFor(storage.programSnapshot('first')!, saved)?.slots, [slot]);
  });

  await t.test('the legacy editor without group support keeps its original save path', async () => {
    phone.legacy = true;
    await render();
    await tap('A 수정');
    await type(name, 'legacy');
    await back();
    assert.equal(drafts()['routine:one'].slots, null);
    await restart();
    await tap('A 수정');
    assert.equal(input(), 'legacy');
    await tap('저장');
    assert.deepEqual(plans()[0], { ...original, name: 'legacy' });
    assert.deepEqual(drafts(), {});
  });

  const blocksOf = (routine: string) => plans().find(p => p.name === routine)!.blocks.map(([[label, sets]]) => [label, sets.length, sets[0][2]]);
  const exercise = '운동 이름', restField = '새 운동 휴식 시간(초)';

  await t.test('a double tap on undo removes only the last addition, and a later tap still works', async t => {
    let now = 5000;
    t.mock.method(Date, 'now', () => now);
    await tap('새 루틴');
    await type(name, 'Three');
    await tap('운동 추가');
    for (const text of ['Row', 'Chest', 'Lift']) {
      await type(exercise, text);
      await tap('추가');
    }
    await tap('Lift 추가 되돌리기');
    now += 100;
    await tap('Chest 추가 되돌리기');
    await tick(1000);
    assert.deepEqual(drafts().new.edited.blocks.flat().map(([name]) => name), ['Row', 'Chest']);
    now += 400;
    await tap('Chest 추가 되돌리기');
    now += 400;
    await tap('Row 추가 되돌리기');
    now += 100;
    // The last undo disappeared and a choice moved under the finger.
    await tap('벤치프레스');
    assert.equal(find('벤치프레스 추가 되돌리기'), undefined);
    await type(exercise, 'Row');
    await tap('추가');
    await back();
    await tap('저장');
    assert.deepEqual(blocksOf('Three'), [['Row', 3, 90]]);
  });

  for (const key of ['Done', '추가']) await t.test(key + ' uses the last Korean syllable before the next render', async () => {
    await update({ ...original, blocks: [[['바벨', Array.from({ length: 4 }, () => ['', '', 125, false])]]] });
    await tap('새 루틴');
    await type(name, 'Bar');
    await tap('운동 추가');
    await type(exercise, '바베');
    await act(async () => {
      if (key === 'Done') get(exercise).onSubmitEditing({ nativeEvent: { text: '바벨' } });
      else { get(exercise).onChangeText('바벨'); get('추가').onPress(); }
    });
    assert.equal(input(exercise), '');
    await back();
    await tap('저장');
    assert.deepEqual(blocksOf('Bar'), [['바벨', 4, 125]]);
  });

  await t.test('sets and rest entered before the name survive a cold launch', async () => {
    await tap('새 루틴');
    await tap('운동 추가');
    await tap('세트 수 늘리기');
    await type(restField, '120');
    await emit('change', 'background');
    await restart();
    await tap('새 루틴');
    assert.equal(input(exercise), '');
    get('4세트');
    assert.equal(input(restField), '120');
  });

  for (const leave of [true, false]) await t.test('a slow save keeps the next half-typed exercise ' + (leave ? 'after leaving' : 'before leaving'), async () => {
    await tap('새 루틴');
    await type(name, 'First');
    await tap('운동 추가');
    await tap('Lift');
    await back();
    const write = Promise.withResolvers<void>();
    phone.hold = { key: workoutPrefix('first') + routinesKey, write };
    await tap('저장');
    await back();
    await tap('새 루틴');
    await tap('운동 추가');
    await type(exercise, 'Half');
    if (leave) { await back(); await back(); }
    await act(async () => { write.resolve(); });
    if (!leave) { await back(); await back(); }
    assert.deepEqual(blocksOf('First'), [['Lift', 2, 45]]);
    assert.equal(drafts().new?.adding?.name, 'Half');
    await restart();
    await tap('새 루틴');
    assert.equal(input(exercise), 'Half');
    await back();
    assert.equal(input(), '');
  });

  const date = '2026-12-20';
  const live = () => liveOf(book())!;
  /** `warm`: how many sets of the first exercise are its warm-up; the first of them is the set to do. */
  async function start(blocks = original.blocks, warm = 0) {
    const draft = openDraft({ ...original, blocks }, true, [], 5000);
    let exercises = initialGroups(draft);
    const sets = draft.blocks[0]?.[0]?.sets.slice(0, warm) ?? [];
    for (const set of sets) exercises = updateResult(exercises, set.id, null, 'warmup');
    if (sets.length) draft.selected = sets[0].id;
    await act(async () => {
      await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, { version: 1, date, draft, exercises }));
    });
  }

  // The buttons in the status bar, against the screen that holds the workout.
  let pressed = 0;
  /** Android keeps the press, on top of those before it, and says so. Sets are named by exercise and place. */
  const wait = (kind: WorkoutPress['kind'], exerciseAt = 0, setAt = 0, at = Date.now()) => {
    const kept = readRunning({ workouts: book(), programs: storage.programSnapshot('first') }, live().id)!;
    const d = applyPresses(kept.draft, phone.presses, kept.exercises);
    const key = kind === 'rest' ? String(d.rest?.start) : d.blocks.flat()[exerciseAt].sets[setAt].id;
    const step = workoutSteps(d, kept.exercises, 0)!.split('\n').slice(1).map(row => row.split('\t')).find(row => row[0] === packed(key));
    phone.presses = [...phone.presses, { n: ++pressed, kind, session: 'first ' + d.id, at, key,
      print: (step?.[3] ?? '') + (pointer(d.selected).skipped.includes(key) ? '*' : '') }];
  };
  const ring = () => { for (const fn of listeners.get('onWorkoutPress') ?? []) fn(); };
  const press = (...what: Parameters<typeof wait>) => act(async () => { wait(...what); ring(); });
  const checks = () => live().blocks.flat().flatMap(ex => ex.sets.map(s => s.done));
  const lift3 = (): Entry['blocks'] => [[['Lift', [['12', '7', 45, false], ['15', '6', 60, false], ['15', '', 0, false]]]]];
  const inShell = (name: string, run: () => Promise<void>) => t.test(name, async () => {
    await listen();
    await render();
    try { await run(); } finally { shell = undefined; }
  });

  await inShell('a press in the status bar goes through the open screen, and nothing written there is lost', async () => {
    await start(lift3());
    await act(async () => get('Lift 1세트 무게 kg').onFocus());
    await type('Lift 1세트 무게 kg', '99');
    get('숫자판 닫기');
    await press('done', 0, 0);
    assert.deepEqual(checks(), [true, false, false]);
    assert.equal(live().blocks[0][0].sets[0].kg, '99');
    assert.equal(live().rest?.end, live().rest!.start + 45_000);
    assert.deepEqual([phone.answered, phone.presses], [[pressed], []]);
    // The pad on that set is gone, as after a check on the screen.
    assert.equal(find('숫자판 닫기'), undefined);
    get('2세트 완료하기, 15 kg × 6회, Lift');
    await press('rest', 0, 0);
    assert.equal(live().rest, null);
    await press('skip', 0, 1);
    get('3세트 완료하기, 15 kg, Lift');
    // What the screen writes next holds all of it.
    await tap('Lift 3세트 완료');
    assert.deepEqual(checks(), [true, false, true]);
    assert.deepEqual(pointer(live().selected), { at: null, through: pressed, skipped: [live().blocks[0][0].sets[1].id] });
    get('2세트 완료하기, 15 kg × 6회, Lift');
    await tap('되돌리기, 완료 취소');
    assert.deepEqual(checks(), [true, false, false]);
  });

  await inShell('pressed there and on the screen at once, only one set is done', async () => {
    await start(lift3());
    const big = get('1세트 완료하기, 12 kg × 7회, Lift').onPress, row = get('Lift 1세트 완료').onPress;
    await act(async () => { wait('done', 0, 0); ring(); big({ nativeEvent: {} }); row(); });
    assert.deepEqual(checks(), [true, false, false]);
    // First on the screen, then there.
    t.mock.method(Date, 'now', () => 9e12);
    await act(async () => { get('Lift 2세트 완료').onPress(); wait('done', 0, 1); ring(); });
    assert.deepEqual(checks(), [true, true, false]);
    assert.deepEqual(phone.presses, []);
    t.mock.restoreAll();
  });

  await inShell('while the screen is not drawn, every change still holds what was pressed', async () => {
    await start(lift3());
    const choose = get('Lift 2세트 선택').onPress;
    // All of it before the screen is drawn again, as behind another tab.
    await act(async () => {
      wait('done', 0, 0); ring();
      await null;
      phone.presses = phone.presses.filter(row => row.n > pressed);
      wait('rest', 0, 0); ring();
      wait('skip', 0, 1); ring();
      choose();
    });
    assert.deepEqual(checks(), [true, false, false]);
    assert.deepEqual(phone.presses, []);
    assert.equal(pointer(live().selected).through, pressed);
  });

  await inShell('a press is answered only once the screen has saved it', async () => {
    await start(lift3());
    phone.fail = workoutPrefix('first') + '.active';
    await press('done', 0, 0);
    assert.deepEqual([phone.answered, phone.presses.length], [[], 1]);
    get('저장하지 못했어요 · 다시 시도');
    phone.fail = '';
    await emit('change', 'active');
    assert.deepEqual([phone.answered, checks()], [[pressed], [true, false, false]]);
    // So is a check made on the screen, without any press.
    phone.fail = workoutPrefix('first') + '.active';
    await tap('Lift 2세트 완료');
    assert.deepEqual(checks(), [true, false, false]);
    phone.fail = '';
    await emit('change', 'active');
    assert.deepEqual(checks(), [true, true, false]);
  });

  await inShell('presses made while the app was gone are in the workout as it opens, each at its own time', async () => {
    await start(lift3());
    wait('done', 0, 0, 6_000);
    wait('rest');
    wait('done', 0, 1, 50_000);
    await restart();
    assert.deepEqual(checks(), [true, true, false]);
    assert.deepEqual([live().rest?.start, live().rest?.end, live().lastAction], [50_000, 110_000, 50_000]);
    get('3세트 완료하기, 15 kg, Lift');
    // It ended after saving them, before Android heard of it.
    const kept = [...phone.presses];
    assert.deepEqual(kept, []);
    wait('done', 0, 2, 200_000);
    const again = phone.presses;
    await act(async () => ring());
    phone.presses = again;
    await tap('되돌리기, 완료 취소');
    await restart();
    assert.deepEqual(checks(), [true, true, false]);
    assert.deepEqual(phone.presses, []);
  });

  await inShell('a screen that opens after a press was saved starts from it', async () => {
    // The tab has read the workout, but still waits for the programs.
    phone.pending = true;
    await render();
    // One without a routine: for a set of it, what the tab has read is not read again.
    const draft = { ...openDraft({ ...original, blocks: lift3() }, true, [], 5000), source: null };
    await act(async () => {
      await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, { version: 1, date, draft, exercises: initialGroups(draft) }));
    });
    assert.equal(find('Lift 1세트 완료'), undefined);
    await press('done', 0, 0);
    assert.deepEqual(checks(), [true, false, false]);
    phone.pending = false;
    await render();
    get('2세트 완료하기, 15 kg × 6회, Lift');
    await tap('Lift 2세트 완료');
    assert.deepEqual(checks(), [true, true, false]);
  });

  await inShell('a skipped set is not recorded, and a press after the end changes nothing', async () => {
    await start(lift3());
    await press('skip', 0, 0);
    await press('done', 0, 1);
    const id = live().blocks[0][0].sets[0].id, session = live().id;
    await act(async () => { await storage.accessWorkoutPair('first', pair => finishRegular(pair, session, false, 99_000)); });
    const log = history(book()).find(entry => entry.id === session)!;
    assert.deepEqual(log.blocks[0][0][1].map(s => s[3]), [false, true, false]);
    phone.presses = [{ n: ++pressed, kind: 'done', session: 'first ' + session, key: id, print: '', at: 100_000 }];
    await act(async () => ring());
    assert.deepEqual(phone.presses, []);
    assert.equal(liveOf(book()), null);
    assert.deepEqual(history(book()).find(entry => entry.id === session), log);
  });

  const pair = (): Entry['blocks'] => [[['Lift', [['12', '7', 45, false], ['15', '6', 60, false]]]], [['Row', [['30', '9', 45, false]]]]];

  await inShell('a dialog that was open during a press closes, and does nothing any more', async () => {
    await start(pair());
    const ask = async () => { if (!find('Row 메뉴')) await tap('Row 펼치기'); await tap('Row 메뉴'); await tap('운동 삭제'); return get('삭제').onPress; };
    const remove = await ask();
    await press('done', 0, 0);
    assert.equal(find('삭제'), undefined);
    await act(async () => remove());
    assert.deepEqual([checks(), live().blocks.length], [[true, false, false], 2]);
    await ask();
    await tap('삭제');
    assert.deepEqual([checks(), live().blocks.length], [[true, false], 1]);
  });

  await inShell('모두 완료 and its 되돌리기 go with the first press after them', async () => {
    await start([[['Lift', [['12', '7', 45, false], ['15', '6', 60, false]]], ['Row', [['30', '9', 45, false], ['30', '9', 45, false]]]]]);
    await tap('Lift 메뉴');
    await tap('모두 완료');
    const all = get('모두 완료').onPress;
    await press('done', 0, 0);
    assert.equal(find('Lift 남은 세트를 모두 완료할까요?'), undefined);
    await act(async () => all());
    assert.deepEqual(checks(), [true, false, false, false]);
    await tap('Row 메뉴');
    await tap('모두 완료');
    await tap('모두 완료');
    assert.deepEqual(checks(), [true, false, true, true]);
    // It would take back the set pressed since as well.
    const undo = get('되돌리기, 모두 완료 취소').onPress;
    await press('done', 0, 1);
    assert.equal(find('되돌리기, 모두 완료 취소'), undefined);
    await act(async () => undo());
    assert.deepEqual(checks(), [true, true, true, true]);
  });

  await inShell('a change and a press before the screen is drawn again both stay', async () => {
    await start(lift3());
    await act(async () => get('Lift 2세트 무게 kg').onFocus());
    await act(async () => { get('Lift 2세트 무게 kg').onChangeText('99'); wait('done', 0, 0); ring(); });
    assert.deepEqual([checks(), live().blocks[0][0].sets[1].kg], [[true, false, false], '99']);
  });

  await inShell('a workout finished right after two presses holds both, with the first still being saved', async () => {
    await start([[['Lift', [['12', '7', 45, false]]], ['Row', [['30', '9', 45, false]]]]]);
    const id = live().id, write = Promise.withResolvers<void>();
    phone.hold = { key: workoutPrefix('first') + '.active', write };
    await press('done', 0, 0);
    await act(async () => { wait('done', 1, 0); ring(); });
    await tapFinish();
    await tap(find('이대로 저장') ? '이대로 저장' : '기록만 저장');
    await act(async () => { write.resolve(); });
    const log = history(book()).find(entry => entry.id === id)!;
    assert.deepEqual(log.blocks.flat().map(([, sets]) => sets.map(s => s[3])), [[true], [true]]);
    assert.deepEqual(phone.presses, []);
  });

  await inShell('a screen that comes back while a press is being saved holds it', async () => {
    await start(lift3());
    const write = Promise.withResolvers<void>();
    phone.hold = { key: workoutPrefix('first') + '.active', write };
    await press('done', 0, 0);
    phone.pending = true;
    await render();
    phone.pending = false;
    await render();
    await act(async () => { write.resolve(); });
    phone.hold = undefined;
    await tap('Lift 2세트 완료');
    assert.deepEqual(checks(), [true, true, false]);
  });

  await inShell('a press that Android has just heard of is in the workout that is finished, and one after that is in none', async () => {
    await start(lift3());
    const id = live().id;
    await press('skip', 0, 2);
    await tapFinish();
    // It has not rung yet.
    wait('done', 0, 0);
    phone.fail = workoutPrefix('first') + '.active';
    await tap(find('이대로 저장') ? '이대로 저장' : '기록만 저장');
    assert.deepEqual([phone.presses.length, live().id], [1, id]);
    phone.fail = '';
    await tapFinish();
    const write = Promise.withResolvers<void>();
    phone.hold = { key: workoutPrefix('first') + '.active', write };
    await tap(find('이대로 저장') ? '이대로 저장' : '기록만 저장');
    await act(async () => { wait('done', 0, 1); ring(); });
    await act(async () => { write.resolve(); });
    const log = history(book()).find(entry => entry.id === id)!;
    assert.deepEqual(log.blocks[0][0][1].map(s => s[3]), [true, false, false]);
    assert.deepEqual([phone.presses, liveOf(book())], [[], null]);
  });

  const swapToBench = async () => {
    await tap('Lift 메뉴');
    await tap('운동 바꾸기');
    await tap('다른 운동 찾기');
    await type(exercise, 'Bench');
    await tap('운동 바꾸기');
  };
  await inShell('a button of an exercise that was swapped records nothing', async () => {
    await start(lift3());
    wait('done', 0, 0);
    const late = phone.presses;
    phone.presses = [];
    await swapToBench();
    // Pressed as the notification still showed the exercise before.
    phone.presses = late;
    await act(async () => ring());
    assert.deepEqual([live().blocks[0][0].name, checks(), live().rest], ['Bench', [false, false, false], null]);
    assert.deepEqual(phone.presses, []);
  });

  await inShell('with one book unreadable a press waits, and neither book changes', async () => {
    await start(lift3());
    wait('done', 0, 0);
    const page = programDiskPrefix('first') + '.active', rows = () => [page, workoutPrefix('first') + '.active'].map(k => phone.disk.get(k));
    const before = rows();
    assert.ok(before.every(Boolean));
    await unmount();
    phone.failRead = page;
    boot++;
    storage = await import('../sync/storage.ts');
    local = await import('../../lib/localStore.ts');
    Tab = (await import('../../app/(tabs)/workout.tsx')).default;
    await storage.bindRecords('first', 'first');
    root = createRoot(host());
    await listen();
    await render();
    assert.deepEqual([rows(), phone.presses.length], [before, 1]);
    phone.failRead = '';
    await act(async () => { await storage.retryPrograms('first'); });
    await emit('change', 'active');
    assert.deepEqual([phone.presses, checks()], [[], [true, false, false]]);
    assert.notDeepEqual(rows()[0], before[0]);
  });

  const save = () => tap(find('이대로 저장') ? '이대로 저장' : '기록만 저장');
  const page = workoutPrefix('first') + '.active', closed = '불러오지 못했어요 · 다시 시도';
  const recorded = (id: string) => history(book()).find(entry => entry.id === id)!;
  /** The screen goes, or comes back. */
  const show = async (there: boolean) => { phone.pending = !there; await render(); };

  await inShell('a check on a screen that came and went while a press was being saved keeps both', async () => {
    await start(lift3());
    await show(false);
    const write = Promise.withResolvers<void>();
    phone.hold = { key: page, write };
    await press('done', 0, 0);
    await show(true);
    await tap('Lift 2세트 완료');
    await show(false);
    await act(async () => { write.resolve(); });
    assert.deepEqual([checks(), phone.presses], [[true, true, false], []]);
  });

  await inShell('of two screens of one workout, the one that stays holds what was pressed after the other went', async () => {
    await start(lift3());
    phone.twice = true;
    await render();
    phone.twice = false;
    await render();
    await press('done', 0, 0);
    await tap('Lift 2세트 완료');
    assert.deepEqual([checks(), phone.presses], [[true, true, false], []]);
  });

  await inShell('a memo stays with its workout when the screen comes back while a press is being saved', async () => {
    await start(lift3());
    await tap('Lift 1세트 완료');
    await tap('Lift 한 줄 메모');
    await type('Lift 한 줄 메모', 'heavy');
    await tick(300);
    const id = live().id, write = Promise.withResolvers<void>();
    phone.hold = { key: page, write };
    await press('done', 0, 1);
    await show(false);
    await show(true);
    await act(async () => { write.resolve(); });
    phone.hold = undefined;
    await tap('Lift 3세트 완료');
    assert.equal(live().blocks[0][0].memo, 'heavy');
    await tapFinish();
    await save();
    const [label, sets] = recorded(id).blocks[0][0];
    assert.match(label, /heavy/);
    assert.deepEqual(sets.map(s => s[3]), [true, true, true]);
  });

  await inShell('while Android cannot say what was pressed, the workout does not end', async () => {
    await start(lift3());
    const id = live().id;
    wait('done', 0, 0);
    // Neither opens nor saves, also where it opened before.
    phone.deaf = 2;
    await tapFinish();
    assert.equal(find('기록 없이 끝내기'), undefined);
    get(closed);
    phone.presses = [];
    await tapFinish();
    const keep = find('이대로 저장') ?? get('기록만 저장'), leave = get('기록 없이 끝내기');
    wait('done', 0, 0);
    for (const button of [keep, leave]) {
      phone.deaf = 2;
      await act(async () => button.onPress());
      if (button === leave) { phone.deaf = 2; await act(async () => get('기록 없이 끝내기').onPress()); }
      assert.deepEqual([liveOf(book())?.id, phone.presses.length, phone.answered], [id, 1, []]);
      get(closed);
    }
    // Asked again, it says so: that is seen first, and the end is asked for once more.
    phone.deaf = 1;
    await tapFinish();
    assert.equal(find('기록 없이 끝내기'), undefined);
    await tapFinish();
    await save();
    assert.deepEqual(recorded(id).blocks[0][0][1].map(s => s[3]), [true, false, false]);
    assert.deepEqual(phone.presses, []);
  });

  await inShell('without its notes a workout takes no press, and has it once they are back', async () => {
    const draft = openDraft({ ...original, blocks: [[['Hold', [['', '30', 90, false], ['', '30', 90, false]]]]] }, true, [], 5000);
    const exercises = initialGroups(draft);
    exercises[0].groups[0].reps = { seconds: 30 };
    await act(async () => {
      await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, { version: 1, date, draft, exercises }));
    });
    wait('done', 0, 0);
    const notes = programDiskPrefix('first') + '.active', before = phone.disk.get(notes);
    await unmount();
    phone.failRead = notes;
    phone.legacy = true;
    boot++;
    storage = await import('../sync/storage.ts');
    local = await import('../../lib/localStore.ts');
    Tab = (await import('../../app/(tabs)/workout.tsx')).default;
    await storage.bindRecords('first', 'first');
    await storage.accessWorkouts('first');
    root = createRoot(host());
    await listen();
    await render();
    get('Hold 1세트 횟수');
    await emit('change', 'active');
    assert.deepEqual([phone.presses.length, phone.disk.get(notes)], [1, before]);
    phone.failRead = '';
    phone.legacy = false;
    await act(async () => { await storage.retryPrograms('first'); await storage.accessPrograms('first'); });
    await emit('change', 'active');
    assert.deepEqual([phone.presses, checks()], [[], [true, false]]);
    const running = regularDraft({ workouts: book(), programs: storage.programSnapshot('first')! })!;
    assert.deepEqual(running.exercises[0].groups[0].reps, { seconds: 30 });
  });

  await inShell('마지막 세트 시간에 마치기 goes by the last set, also one that was only pressed', async () => {
    await start(lift3());
    const id = live().id, later = 10_000 + 5 * 3600_000;
    await press('done', 0, 0, 10_000);
    await tapFinish();
    wait('done', 0, 1, later);
    // The sheet closes: it was about another end.
    await tap('마지막 세트 시간에 마치기');
    assert.deepEqual([live().id, checks(), find('마지막 세트 시간에 마치기')], [id, [true, true, false], undefined]);
    await tapFinish();
    await tap('마지막 세트 시간에 마치기');
    assert.deepEqual([recorded(id).end, recorded(id).blocks[0][0][1].map(s => s[3])], [later, [true, true, false]]);
  });

  await inShell('a clock set back does not hold up the correction of a set', async () => {
    await start(lift3());
    t.mock.method(Date, 'now', () => 9e12);
    await press('done', 0, 0);
    t.mock.method(Date, 'now', () => 9e12 - 3600_000);
    await tap('Lift 1세트 완료');
    assert.deepEqual(checks(), [false, false, false]);
    t.mock.restoreAll();
  });

  // The owner does something in the app while a press waits: the press always comes first, and the tap is dropped.
  await t.test('an editor made before a press is not one of the workout any more', async () => {
    await start(lift3());
    await unmount();
    const store = await import('./runningStore.ts');
    const workout = store.openRunning('first', live(), date), screen = workout.screen();
    wait('done', 0, 0);
    await store.catchUp('first');
    assert.deepEqual([checks(), phone.presses], [[true, false, false], []]);
    assert.deepEqual([screen.stale(), screen.fresh()], [true, false]);
    // For as long as it runs there is but one of it, whoever asks.
    assert.equal(store.openRunning('first', live(), date), workout);
    const next = workout.screen();
    assert.equal(next.fresh(), true);
    // The account is left: only what could not be saved outlives that.
    phone.fail = page;
    await act(async () => { await next.update(now => ({ ...now, draft: { ...now.draft, name: 'B' } })).catch(() => {}); });
    store.leaveRunning('first');
    assert.equal(store.openRunning('first', live(), date), workout);
    phone.fail = '';
    await workout.catchUp();
    assert.equal(live().name, 'B');
    store.leaveRunning('first');
    const again = store.openRunning('first', live(), date), draft = live();
    assert.notEqual(again, workout);
    // Ended somewhere else, and brought back: it is another one.
    const put = (value: typeof draft | null) => storage.accessWorkoutPair('first', pair => value ?
      saveRegularDraft(pair, { version: 1, date, draft, exercises: initialGroups(draft) }) : saveRegularDraft(pair, null, draft.id));
    await put(null);
    await store.catchUp('first');
    await put(draft);
    assert.notEqual(store.openRunning('first', live(), date), again);
    await restart();
  });

  // An editor holds for as long as all changes are its own (reviews 59 and 60). A tab in the back is frozen, not gone.
  const freeze = async (frozen: boolean) => { phone.frozen = frozen; await render(); };
  const notesOf = () => regularDraft({ workouts: book(), programs: storage.programSnapshot('first')! })!.exercises[0].sets;
  /** The handler of a button as it stood then. */
  const later = (label: string) => { const p = get(label); return () => act(async () => p.onPress({ nativeEvent: {} })); };

  // What the owner does one after the other all counts, on what is there by then: also if React draws nothing in between,
  // as Fabric hands over together what came while it was busy. Then it is just what it is with a render after each.
  await inShell('two and three things done before the next render are the same as one by one', async () => {
    t.mock.method(Date, 'now', () => 10_000);
    let letters = 0;
    const kinds: Record<string, string> = { five: '5', nought: '0', next: '다음 입력칸', check: 'Lift 2세트 완료', select: 'Lift 3세트 선택', longer: '휴식 5초 늘리기',
      skip: '건너뛰기', undo: '되돌리기, 완료 취소', memo: 'Lift 한 줄 메모' };
    const handler = (kind: string): (() => void) | undefined => {
      const p = find(kinds[kind]) ?? (kind === 'next' ? find('세트 완료') : undefined), press = kind === 'memo' ? p?.onChangeText : p?.disabled || p?.accessibilityState?.disabled ? undefined : p?.onPress;
      return press && (() => press(kind === 'memo' ? 'm'.repeat(++letters) : { nativeEvent: {} }));
    };
    async function course(what: string[], drawn: boolean) {
      await start([[['Lift', [['12', '7', 45, false], ['15', '6', 60, false], ['', '', 0, false]]]]]);
      await tap('Lift 1세트 완료');
      // 되돌리기 is there only without the keypad and the memo.
      if (!what.includes('undo')) {
        await tap('Lift 한 줄 메모');
        await act(async () => get('Lift 2세트 무게 kg').onFocus());
      }
      letters = 0;
      // A key that is not there any more by the time cannot be hit in the ordinary course.
      if (drawn) for (const kind of what) await act(async () => handler(kind)?.());
      else {
        const all = what.map(kind => { const run = handler(kind); assert.ok(run, 'missing ' + kinds[kind]); return run; });
        await act(async () => { for (const run of all) run(); });
      }
      const pad = !!find('숫자판 닫기');
      await tick(300);
      const { id, blocks, rest, selected, undo } = live(), sets = blocks[0][0].sets, at = (id?: string | null) => sets.findIndex(s => s.id === id);
      await act(async () => { await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, null, id)); });
      return { sets: sets.map(s => [s.kg, s.reps, s.done]), memo: blocks[0][0].memo, rest: rest && [at(rest.from), rest.end], chosen: at(pointer(selected).at), undo: at(undo?.id), pad };
    }
    const pairs = (names: string[]) => names.flatMap(a => names.map(b => [a, b]));
    const triples = (names: string[]) => pairs(names).flatMap(two => names.map(c => [...two, c]));
    const { undo: _, ...typing } = kinds, { five, nought, next, memo, ...without } = kinds;
    const courses = [typing, without].flatMap(all => [...pairs(Object.keys(all)), ...triples(Object.keys(all))]);
    for (const what of courses) assert.deepEqual(await course(what, false), await course(what, true), what.join(', '));
    // And some of them told in full.
    const end = async (...what: string[]) => { const { sets, memo, rest } = await course(what, false); return [sets[1][0], sets[1][2], rest && rest[1], memo]; };
    assert.deepEqual(await end('five', 'nought'), ['50', false, 55_000, undefined]);
    assert.deepEqual(await end('five', 'check'), ['5', true, 70_000, undefined]);
    assert.deepEqual(await end('longer', 'skip'), ['15', false, null, undefined]);
    assert.deepEqual(await end('check', 'check'), ['15', false, 55_000, undefined]);
    assert.deepEqual(await end('five', 'next', 'next'), ['5', true, 70_000, undefined]);
    assert.deepEqual(await end('five', 'memo', 'nought'), ['50', false, 55_000, 'm']);
    t.mock.restoreAll();

    await start([[['Lift', [['12', '', 45, false], ['15', '', 60, false]]]]]);
    await act(async () => get('Lift 1세트 횟수').onFocus());
    // Until the digit there was nothing to record.
    const digit = get('5').onPress, key = get('세트 완료').onPress;
    await act(async () => { digit(); key({ nativeEvent: {} }); });
    assert.deepEqual([checks(), live().blocks[0][0].sets[0].reps], [[true, false], '5']);
    const { id } = live();
    await act(async () => { await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, null, id)); });

    // The field itself says that it is open only once it is drawn.
    await start([[['Lift', [['12', '7', 45, false], ['15', '123456789', 60, false]]]]]);
    const typed = () => live().blocks[0][0].sets.map(s => s.reps);
    await act(async () => get('Lift 1세트 무게 kg').onFocus());
    const on = get('다음 입력칸').onPress, one = get('1').onPress;
    await act(async () => { on({ nativeEvent: {} }); one(); });
    await act(async () => get('Lift 1세트 횟수').onFocus());
    await tap('2');
    assert.deepEqual(typed(), ['12', '123456789']);
    // A digit too many leaves the cursor where it was.
    await act(async () => get('Lift 2세트 횟수').onFocus());
    await act(async () => { get('Lift 2세트 횟수').onPressIn(); get('Lift 2세트 횟수').onSelectionChange({ nativeEvent: { selection: { start: 3, end: 3 } } }); });
    await tap('0');
    await tap('한 자리 지우기');
    assert.deepEqual(typed(), ['12', '12456789']);
  });

  /** All of it before anything is drawn again. With a text it is typed, else tapped. */
  const atOnce = (...steps: [string, string?][]) => {
    const run = steps.map(([label, text]) => {
      const p = get(label);
      return () => text === undefined ? p.onPress({ nativeEvent: {} }) : p.onChangeText(text);
    });
    return act(async () => { for (const go of run) go(); });
  };
  await inShell('운동 바꾸기 takes the name typed last, and 지난 기록 사용 as it was left', async () => {
    const past: Entry = { ...original, id: 'then', start: 1000, end: 2000, blocks: [[['Bench', [['40', '8', 60, true]]], ['Row', [['30', '9', 60, true]]]]] };
    await act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, past)); });
    for (const swaps of [1, 2]) {
      await start([[['Lift', [['12', '7', 45, false]]]]]);
      await tap('Lift 메뉴');
      await tap('운동 바꾸기');
      await tap('다른 운동 찾기');
      await type(exercise, 'Bench');
      const use = later('지난 기록 사용'), swap = later('운동 바꾸기');
      if (swaps === 1) await act(async () => { void use(); void swap(); });
      else await atOnce([exercise, 'Rowing'], ['운동 바꾸기']);
      const [ex] = live().blocks[0];
      assert.deepEqual([ex.name, ex.sets[0].kg, ex.sets[0].reps], swaps === 1 ? ['Bench', '40', '8'] : ['Rowing', '', '']);
      const { id } = live();
      await act(async () => { await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, null, id)); });
    }
    // The name picked from the list, and a new one of the other exercises of its routine.
    await start([[[exerciseLabel('Lift', writeAlternatives('Lift', '', ['Press', 'Row'])), [['12', '7', 45, false]]]]]);
    await tap('Lift 메뉴');
    await tap('운동 바꾸기');
    const radio = (name: string) => [...controls].find(p => p.accessibilityRole === 'radio' && p.accessibilityLabel.split(', ')[0] === name)!.onPress;
    await act(async () => radio('Press')());
    const row = radio('Row'), use = later('이번 운동에만 적용');
    await act(async () => { row(); void use(); });
    assert.equal(live().blocks[0][0].name, 'Row');
  });

  await inShell('names and notes of a routine changed before the next render all stay', async () => {
    await update({ ...original, blocks: [[[exerciseLabel('Lift', writeAlternatives('Lift', '', ['Press', 'Row', 'Dip'])), original.blocks[0][0][1]]]] });
    await tap('A 수정');
    await atOnce(['Press 대체 운동 삭제'], ['Dip 대체 운동 삭제'], ['Lift 루틴 메모', 'slow'], ['Lift 대체 운동 이름', 'Pull']);
    await atOnce(['Lift 대체 운동 이름', 'Pullup'], ['Lift 대체 운동 추가'], ['Lift 루틴 메모', 'slowly']);
    await tap('저장');
    const { note } = exerciseInfo(plans().find(p => p.id === original.id)!.blocks[0][0][0]);
    assert.deepEqual(parseAlternatives('Lift', note), { text: 'slowly', names: ['Row', 'Pullup'] });
    // Deleted as the sheet that still offers it opens.
    await tap('A 수정');
    await tap('Lift 메뉴');
    await atOnce(['Row 대체 운동 삭제'], ['운동 바꾸기']);
    const radio = (name: string) => [...controls].find(p => p.accessibilityRole === 'radio' && p.accessibilityLabel.split(', ')[0] === name)!.onPress;
    await act(async () => radio('Pullup')());
    const row = radio('Row'), swap = later('기본 운동 바꾸기');
    await act(async () => { row(); void swap(); });
    await tap('저장');
    assert.equal(exerciseInfo(plans().find(p => p.id === original.id)!.blocks[0][0][0]).name, 'Lift');
  });

  await inShell('a set of an older workout tapped twice before the next render is as it was', async () => {
    const past: Entry = { ...original, id: 'then', start: 1000, end: 2000, blocks: lift3() };
    await act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, past)); });
    phone.session = past.id;
    await restart();
    await atOnce(['Lift 3세트 완료'], ['Lift 1세트 완료'], ['Lift 1세트 완료'], ['Lift 2세트 완료']);
    await tap('저장');
    assert.deepEqual(history(book()).find(e => e.id === past.id)!.blocks[0][0][1].map(s => s[3]), [false, true, true]);
  });

  await inShell('what is typed or chosen in a sheet and confirmed before the next render is what is saved', async () => {
    const { MaxSheet } = await import('./program/Measures.tsx'), { ImportPreview } = await import('./program/ImportPreview.tsx');
    const { Days } = await import('./program/ProgramHome.tsx'), { TipEditor } = await import('./ExerciseWriting.tsx');
    const saved: unknown[] = [], save = (...what: unknown[]) => { saved.push(what); }, close = () => {};
    const sheet = (made: ReturnType<typeof createElement>) => act(async () => root.render(made));
    const { liftNames, copy: said } = await import('./program/copy.ts');
    const max = { id: 'm', date, squatKg: 100, benchKg: 60 };
    await sheet(createElement(MaxSheet, { entries: [max], date, busy: false, close, save } as never));
    await type(liftNames.squatKg, '1');
    await atOnce([liftNames.squatKg, '120'], [liftNames.benchKg, '80'], [said.save]);
    // Not a weight any more by then.
    await atOnce([liftNames.squatKg, ''], [liftNames.benchKg, '0'], [said.save]);
    assert.deepEqual(saved.map(row => (row as object[])[0]).map(({ id, ...rest }: any) => [!!id, rest]), [[true, { date, squatKg: 120, benchKg: 80 }]]);
    await tap([...controls].find(p => p.label?.endsWith(said.editMax))!.label);
    await atOnce([liftNames.benchKg, '65'], [said.save]);
    assert.deepEqual(saved.pop(), [{ ...max, benchKg: 65 }, max]);
    saved.length = 0;

    await sheet(createElement(ImportPreview, { preview: { template: { name: 'P', days: [] }, unread: [], maxima: [], readiness: [] }, busy: false, close, save } as never));
    await atOnce([said.name, 'Plan'], [said.importConfirm]);
    await atOnce([said.name, ' '], [said.importConfirm]);
    assert.deepEqual(saved.splice(0), [['Plan']]);

    const days = [1, 2].flatMap(week => [1, 2].map(day => ({ block: 1, week, day, items: [] })));
    await sheet(createElement(Days, { current: { day: days[0], template: { days } }, close, set: save } as never));
    await atOnce([said.day(2)], [said.startDay]);
    // That week is no longer on the screen.
    await atOnce([said.week(2)], [said.startDay]);
    assert.deepEqual(saved.splice(0), [[{ block: 1, week: 1, day: 2 }]]);

    const journal = { readTip: async () => undefined, tip: async () => {} };
    await sheet(createElement(TipEditor, { name: 'Lift', tips: [], journal, close, save: async (...what: unknown[]) => { save(...what); } } as never));
    await atOnce(['Lift 팁', 'elbows in'], ['팁 저장'], ['팁 저장']);
    assert.deepEqual(saved, [['Lift', 'elbows in', []]]);
  });

  await inShell('모두 완료 and 마치기 do nothing once their numbers are not true any more', async () => {
    await start(lift3());
    const check = later('Lift 1세트 완료');
    await tap('Lift 메뉴');
    await tap('모두 완료');
    const all = later('모두 완료');
    await act(async () => { void check(); void all(); });
    assert.deepEqual(checks(), [true, false, false]);
    await tap('Lift 2세트 완료');
    const third = later('Lift 3세트 완료');
    await tapFinish();
    const keep = later(find('이대로 저장') ? '이대로 저장' : '기록만 저장');
    await act(async () => { void third(); void keep(); });
    assert.deepEqual(checks(), [true, true, true]);
  });

  for (const [choices, ...course] of [[['Press', 'Row'], 'Press', 'Row'], [['Press', 'Row'], 'Row', '-Lift', 'Press'], [['Press', 'Row', 'Dip'], 'Press', 'Row', 'Dip'], [[], 'Press', '-Lift', 'Press']] as [string[], ...string[]][]) {
    await inShell('the last 기본으로 저장 counts, also while the one before is still being saved: ' + course.join(', '), async () => {
      const plan: Entry = { ...original, blocks: [[[exerciseLabel('Lift', writeAlternatives('Lift', '', choices)), [['12', '7', 45, false], ['15', '6', 60, false]]]]] };
      await update(plan);
      const draft = openDraft(plan, true, [], 5000);
      await act(async () => {
        await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, { version: 1, date, draft, exercises: initialGroups(draft) }));
      });
      const write = Promise.withResolvers<void>();
      let now = 'Lift';
      await tap('Lift 1세트 완료');
      await tap('Lift 1세트 완료');
      phone.hold = { key: page, write };
      for (const step of course) {
        // With a minus only for this workout.
        const name = step.replace('-', ''), radio = () => [...controls].find(p => p.accessibilityRole === 'radio' && p.accessibilityLabel.split(', ')[0] === name);
        await tap(now + ' 메뉴');
        await tap('운동 바꾸기');
        if (!radio()) {
          await type('Lift 대체 운동 이름', name);
          await tap('Lift 대체 운동 추가');
        } else await act(async () => radio()!.onPress());
        await tap(step === name ? '기본으로 저장' : '이번 운동에만 적용');
        now = name;
      }
      assert.equal(liveOf(book())!.blocks[0][0].name, 'Lift');
      phone.hold = undefined;
      await act(async () => { write.resolve(); });
      await tick(300);
      assert.equal(find('저장하지 못했어요 · 다시 시도'), undefined);
      const saved = plans().find(p => p.id === plan.id)!;
      assert.deepEqual([exerciseInfo(saved.blocks[0][0][0]).name, live().blocks[0][0].name, live().source?.blocks], [now, now, saved.blocks]);
      assert.equal(plans().length, 2);
    });
  }

  const rate = copy.readiness + ' ' + copy.write, rated = () => regularDraft({ workouts: book(), programs: storage.programSnapshot('first')! })?.readinessId;
  await inShell('오늘 컨디션 of 자유 운동 can still be changed once it is saved', async () => {
    phone.programs = true;
    await restart();
    const draft = openDraft(null, true, [], 5000);
    await act(async () => { await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, { version: 1, date, draft, exercises: [] })); });
    await tap('운동 추가');
    await type('운동 이름', 'Squat');
    await tap('추가');
    await back();
    assert.equal(live().blocks[0][0].name, 'Squat');
    await tap(rate);
    await tap('컨디션 저장');
    assert.equal(rated(), 'rated');
    assert.equal(find(copy.readiness + ' ' + copy.change), undefined);
    await tapFinish();
    get(copy.readiness + ' ' + copy.change);
  });

  await inShell('오늘 컨디션 is saved after what was pressed, and not while that cannot be said', async () => {
    await start(lift3());
    await tap(rate);
    wait('done', 0, 0);
    phone.deaf = 2;
    await tap('컨디션 저장');
    assert.deepEqual([rated(), checks(), phone.presses.length], [undefined, [false, false, false], 1]);
    // The sheet stays, with what was put in.
    await tap('컨디션 저장');
    assert.deepEqual([rated(), checks(), phone.presses.length], ['rated', [true, false, false], 0]);
  });

  await inShell('a rest that ends between two seconds never counts below zero', async () => {
    await start([[['Lift', [['12', '7', 0, false], ['15', '6', 60, false]]]]]);
    let at = 10_000;
    t.mock.method(Date, 'now', () => at);
    await tap('Lift 1세트 완료');
    at += 600;
    await tap('휴식 5초 늘리기');
    const shown = async (ms: number) => { at = 10_000 + ms; await emit('change', 'active'); return [...controls].find(p => /^휴식 .*:/.test(p.accessibilityLabel))!.accessibilityLabel; };
    assert.deepEqual([await shown(5500), await shown(5600), await shown(5999), await shown(7100)], ['휴식 0:01', '휴식 +0:00', '휴식 +0:00', '휴식 +0:01']);
    t.mock.restoreAll();
  });

  await inShell('a new exercise half typed stays in a workout of an older app, before anything of it was saved', async () => {
    const draft = openDraft({ ...original, blocks: lift3() }, true, [], 5000);
    await act(async () => { await storage.accessWorkouts('first', b => saveLive(b, draft, undefined)); });
    await tap('운동 추가');
    await type('운동 이름', '스쿼');
    await emit('change', 'background');
    await emit('change', 'active');
    assert.equal(find('운동 이름')?.value, '스쿼');
  });

  await inShell('되돌리기 of 모두 완료 is gone on a tab that comes back after a press', async () => {
    await start(pair());
    const id = live().id;
    await tap('Lift 메뉴');
    await tap('모두 완료');
    await tap('모두 완료');
    const undo = later('되돌리기, 모두 완료 취소');
    await freeze(true);
    await press('done', 1, 0, Date.now() + 60_000);
    await freeze(false);
    assert.equal(find('되돌리기, 모두 완료 취소'), undefined);
    await undo();
    assert.deepEqual(checks(), [true, true, true]);
    await tapFinish();
    await save();
    assert.deepEqual(recorded(id).blocks.flat().flatMap(([, sets]) => sets.map(s => s[3])), [true, true, true]);
  });

  await inShell('a tab that comes back while the other screen still saves has what was done there', async () => {
    await start(lift3());
    await freeze(true);
    phone.twice = true;
    await render();
    const write = Promise.withResolvers<void>();
    phone.hold = { key: page, write };
    await tap('Lift 1세트 완료');
    phone.twice = false;
    await freeze(false);
    phone.hold = undefined;
    await act(async () => { write.resolve(); });
    await press('done', 0, 1);
    assert.deepEqual(checks(), [true, true, false]);
    await tap('Lift 3세트 완료');
    assert.deepEqual(checks(), [true, true, true]);
  });

  await inShell('a memo written on another screen since stays', async () => {
    await start(lift3());
    const memo = async (text: string) => {
      if (!find('Lift 한 줄 메모')?.onChangeText) await tap('Lift 한 줄 메모');
      await type('Lift 한 줄 메모', text);
      await tick(300);
    };
    await tap('Lift 1세트 완료');
    await memo('first');
    await freeze(true);
    phone.twice = true;
    await render();
    await memo('second');
    phone.twice = false;
    await freeze(false);
    await press('done', 0, 1);
    await tap('Lift 3세트 완료');
    assert.equal(live().blocks[0][0].memo, 'second');
    await restart();
    assert.equal(live().blocks[0][0].memo, 'second');
  });

  await inShell('a workout is not thrown away for what was asked before a press', async () => {
    await start(lift3());
    const id = live().id, leave = async () => { await tapFinish(); await tap('기록 없이 끝내기'); };
    await leave();
    wait('done', 0, 0);
    await tap('기록 없이 끝내기');
    assert.deepEqual([live().id, checks(), find('기록 없이 끝내기')], [id, [true, false, false], undefined]);
    await leave();
    await tap('기록 없이 끝내기');
    assert.equal(liveOf(book()), null);
  });

  await inShell('되돌리기 tapped before a waiting press is seen takes nothing back', async () => {
    await start([[['Lift', [['12', '7', 45, false]]], ['Row', [['30', '9', 45, false]]]]]);
    await tap('Lift 1세트 완료');
    wait('done', 1, 0);
    await tap('되돌리기, 완료 취소');
    assert.deepEqual(checks(), [true, true]);
    await tap('되돌리기, 완료 취소');
    assert.deepEqual(checks(), [true, false]);
  });

  await inShell('a digit for a keypad opened before a press goes nowhere', async () => {
    await start(lift3());
    await act(async () => get('Lift 1세트 무게 kg').onFocus());
    const digit = get('Lift 1세트 무게 kg').onChangeText;
    wait('done', 0, 0);
    wait('rest');
    wait('done', 0, 1);
    await act(async () => digit('9'));
    assert.deepEqual([checks(), live().blocks[0][0].sets.map(s => s.kg)], [[true, true, false], ['12', '15', '15']]);
    assert.equal(find('숫자판 닫기'), undefined);
  });

  await inShell('완료하기 of a warm-up that is being skipped does nothing, as on the notification', async () => {
    await start(lift3(), 1);
    wait('done', 0, 0);
    const late = phone.presses;
    phone.presses = [];
    const write = Promise.withResolvers<void>();
    phone.hold = { key: page, write };
    await tap('워밍업 건너뛰기');
    phone.presses = late;
    await act(async () => ring());
    phone.hold = undefined;
    await act(async () => { write.resolve(); });
    assert.deepEqual([checks(), notesOf().map(s => !!s.skipped), phone.presses], [[false, false, false], [true, false, false], []]);
  });

  await inShell('a weight still goes on to the next empty sets after another tab was in front', async () => {
    await start([[['Lift', [['', '', 45, false], ['', '', 60, false]]]]]);
    const kg = () => live().blocks[0][0].sets.map(s => s.kg);
    await type('Lift 1세트 무게 kg', '12');
    assert.deepEqual(kg(), ['12', '12']);
    const wrote = phone.writes.length;
    await freeze(true);
    await freeze(false);
    assert.equal(phone.writes.length, wrote);
    await type('Lift 1세트 무게 kg', '25');
    assert.deepEqual(kg(), ['25', '25']);
  });

  await inShell('while it is closed a memo is kept, and the workout itself is not written', async () => {
    await start(lift3());
    await tap('Lift 1세트 완료');
    await tap('Lift 한 줄 메모');
    const before = [page, programDiskPrefix('first') + '.active'].map(k => phone.disk.get(k));
    phone.deaf = Infinity;
    await type('Lift 한 줄 메모', 'heavy');
    await tick(300);
    await emit('change', 'background');
    assert.deepEqual([page, programDiskPrefix('first') + '.active'].map(k => phone.disk.get(k)), before);
    phone.deaf = 0;
    await restart();
    assert.equal(live().blocks[0][0].memo, 'heavy');
  });

  await t.test('a routine with a warm-up does not start as long as its notes cannot be read', async () => {
    const draft = openDraft({ ...original, blocks: lift3() }, false, []);
    const plan: Entry = { ...original, blocks: lift3() };
    const groups = updateResult(initialGroups(draft), draft.blocks[0][0].sets[0].id, null, 'warmup')[0].groups;
    await act(async () => {
      await storage.accessWorkoutPair('first', pair => ({ workouts: saveEntry(pair.workouts, plan, original),
        programs: saveGroups(pair.programs, { id: plan.id, basis: plan, slots: [{ block: 0, exercise: 0, groups }] }) }));
    });
    const disk = new Map(phone.disk);
    await unmount();
    phone.disk = disk;
    phone.failRead = [...disk.keys()].find(k => k.startsWith(programDiskPrefix('first')))!;
    boot++;
    storage = await import('../sync/storage.ts');
    await storage.bindRecords('first', 'first');
    await storage.accessWorkouts('first');
    const { usePrograms } = await import('./program/usePrograms.tsx');
    let programs!: ReturnType<typeof usePrograms>;
    root = createRoot(host());
    await act(async () => root.render(createElement(function Probe() { programs = usePrograms('first', true, book(), []); return null; })));
    assert.equal(programs.failure, true);
    await act(async () => programs.regular(plan));
    assert.equal(liveOf(book()), null);
    phone.failRead = '';
    await act(async () => programs.regular(plan));
    assert.equal(regularDraft({ workouts: book(), programs: storage.programSnapshot('first')! })!.exercises[0].groups[0].kind, 'warmup');
  });

  await inShell('a set chosen in the app never takes back a press that waited', async () => {
    await start(lift3());
    wait('skip', 0, 0);
    wait('done', 0, 1);
    wait('rest');
    wait('done', 0, 0);
    await act(async () => get('Lift 2세트 선택').onPress());
    await act(async () => ring());
    assert.deepEqual([checks(), phone.presses], [[true, true, false], []]);
  });

  await inShell('a check taken back in the app stays so, though Android could not say at first what was pressed', async () => {
    await start(lift3());
    wait('done', 0, 0);
    phone.deaf = 2;
    await tap('Lift 1세트 완료');
    assert.deepEqual([checks(), phone.presses.length], [[false, false, false], 1]);
    await tap(closed);
    assert.deepEqual([checks(), find(closed)], [[true, false, false], undefined]);
    t.mock.method(Date, 'now', () => 9e12);
    await tap('되돌리기, 완료 취소');
    t.mock.restoreAll();
    await act(async () => ring());
    await restart();
    assert.deepEqual([checks(), phone.presses], [[false, false, false], []]);
  });

  await inShell('skipping the warm-up leaves alone what was done of it, and stays', async () => {
    await start(lift3(), 2);
    wait('done', 0, 0);
    await tap('워밍업 건너뛰기');
    assert.deepEqual([checks(), notesOf().some(s => s.skipped)], [[true, false, false], false]);
    await tap('워밍업 건너뛰기');
    // Before Android is told of the skipped ones, or it would not take its own press for one.
    assert.deepEqual([checks(), pointer(live().selected).through], [[true, false, false], pressed]);
    await act(async () => ring());
    assert.deepEqual([checks(), notesOf().map(s => !!s.skipped)], [[true, false, false], [false, true, false]]);
    // The other way round it is a button of a set that is not that any more.
    await tap('Lift 3세트 완료');
    assert.deepEqual([checks(), notesOf().map(s => !!s.skipped)], [[true, false, true], [false, true, false]]);
  });

  await inShell('one partner pressed and the other checked: each has its time, and the record its length', async () => {
    await start([[['Lift', [['12', '7', 45, false], ['12', '7', 45, false]]], ['Row', [['30', '9', 30, false], ['30', '9', 30, false]]]]]);
    const id = live().id;
    await tap('Row 펼치기');
    wait('done', 0, 0, 60_000);
    t.mock.method(Date, 'now', () => 90_000);
    await tap('Row 1세트 완료');
    assert.deepEqual(checks(), [true, false, false, false]);
    await tap('Row 1세트 완료');
    assert.deepEqual([live().rest?.start, live().rest?.end], [90_000, 120_000]);
    await tap('되돌리기, 완료 취소');
    t.mock.method(Date, 'now', () => 8 * 3600_000);
    await tapFinish();
    await tap('마지막 세트 시간에 마치기');
    t.mock.restoreAll();
    assert.deepEqual([recorded(id).start, recorded(id).end], [5000, 60_000]);
  });

  await inShell('a workout ends as it is asked to, not once the save before it is through', async () => {
    await start(lift3());
    const id = live().id, write = Promise.withResolvers<void>(), asked = Date.UTC(2026, 2, 1, 23, 57);
    t.mock.method(Date, 'now', () => asked - 60_000);
    phone.hold = { key: page, write };
    await tap('Lift 1세트 완료');
    t.mock.method(Date, 'now', () => asked);
    await tapFinish();
    await save();
    t.mock.method(Date, 'now', () => asked + 6 * 60_000);
    await act(async () => { write.resolve(); });
    t.mock.restoreAll();
    assert.equal(recorded(id).end, asked);
  });

  await inShell('a workout never ends before its last set, though the clock went back', async () => {
    await start(lift3());
    const id = live().id;
    t.mock.method(Date, 'now', () => 7_200_000);
    await tap('Lift 1세트 완료');
    t.mock.method(Date, 'now', () => 3_600_000);
    await tapFinish();
    await save();
    t.mock.restoreAll();
    assert.equal(recorded(id).end, 7_200_000);
  });

  await inShell('a screen has what was pressed before it shows anything', async () => {
    await start(lift3());
    await show(false);
    wait('done', 0, 0);
    await show(true);
    assert.deepEqual([checks(), phone.presses], [[true, false, false], []]);
  });

  await inShell('a skipped set is no skipped one of the exercise it is swapped for', async () => {
    await start(lift3());
    await press('skip', 0, 0);
    await swapToBench();
    assert.deepEqual(pointer(live().selected).skipped, []);
    get('1세트 완료하기, Bench');
  });

  /** A new process that cannot read the notes about the sets. */
  async function restartWithoutNotes(damage?: string) {
    const notes = programDiskPrefix('first') + '.active';
    await unmount();
    Object.assign(phone, { failRead: damage ? '' : notes, legacy: true });
    if (damage) phone.disk.set(notes, damage);
    boot++;
    storage = await import('../sync/storage.ts');
    local = await import('../../lib/localStore.ts');
    Tab = (await import('../../app/(tabs)/workout.tsx')).default;
    await storage.bindRecords('first', 'first');
    await storage.accessWorkouts('first');
    root = createRoot(host());
    await listen();
    await render();
    return () => [page, notes].map(k => phone.disk.get(k));
  }
  /** Everything there is to press, type or move, whatever it does. */
  const everything = () => act(async () => {
    for (const p of [...controls]) {
      if (p.accessibilityLabel === '뒤로' || p.text === closed || (p.label ?? p.accessibilityLabel) === closed) continue;
      try {
        p.onPress?.({ nativeEvent: {} });
        p.onFocus?.();
        p.onChangeText?.('7');
      } catch { /* Some want more of the event than there is. */ }
    }
  });

  await inShell('without its notes a workout is neither changed nor ended, and the link opens it again', async () => {
    await start(lift3(), 1);
    const id = live().id;
    wait('done', 0, 0);
    wait('done', 0, 1);
    const rows = await restartWithoutNotes(), before = rows();
    assert.ok(before.every(Boolean));
    get(closed);
    await everything();
    await tapFinish();
    assert.equal(find('기록 없이 끝내기'), undefined);
    await tap(closed);
    await emit('change', 'active');
    get(closed);
    assert.deepEqual([rows(), phone.presses.length, live().id], [before, 2, id]);
    Object.assign(phone, { failRead: '', legacy: false });
    await tap(closed);
    assert.deepEqual([find(closed), phone.presses, checks()], [undefined, [], [true, true, false]]);
    await tapFinish();
    await save();
    // The warm-up is one there too.
    const extra = createProgramView()(storage.programSnapshot('first')!, undefined, date).logs.find(log => log.id === id);
    assert.equal(JSON.stringify(extra ?? [...storage.programSnapshot('first')!.values()]).includes('warmup'), true);
    assert.deepEqual(recorded(id).blocks[0][0][1].map(s => s[3]), [true, true, false]);
  });

  await inShell('with its notes damaged for good a workout goes on, ends, and the next one starts, as in 3.10.0', async () => {
    // The row itself, a part of it, or a workout only a newer version knows.
    for (const damage of ['{"broken', '~dayframe-record-parts:2', '{"version":1,"revision":0,"pending":"{\\"version\\":2}"}']) {
      await start(lift3(), 1);
      const id = live().id;
      wait('done', 0, 0);
      wait('done', 0, 1);
      phone.presses.at(-1)!.print = 'Row,회,work';
      const rows = await restartWithoutNotes(damage);
      assert.deepEqual([find(closed), phone.presses, checks()], [undefined, [], [true, false, false]]);
      await tap('Lift 3세트 완료');
      await emit('change', 'active');
      assert.deepEqual([checks(), rows()[1]], [[true, false, true], damage]);
      // One that comes while no screen shows it.
      await show(false);
      wait('done', 0, 1);
      phone.presses.at(-1)!.print = 'Row,회,work';
      await act(async () => ring());
      assert.deepEqual([checks(), phone.presses], [[true, false, true], []]);
      await show(true);
      await tapFinish();
      await save();
      assert.deepEqual(recorded(id).blocks[0][0][1].map(s => s[3]), [true, false, true]);
      await act(async () => { await storage.accessWorkouts('first', b => saveLive(b, openDraft({ ...original, blocks: lift3() }, true, [], 6000), undefined)); });
      await tap('Lift 1세트 완료');
      assert.deepEqual(checks(), [true, false, false]);
      await tapFinish();
      await tap('기록 없이 끝내기');
      await act(async () => get('기록 없이 끝내기').onPress());
      assert.deepEqual([liveOf(book()), rows()[1]], [null, damage]);
      // Mended, it is a workout that ended without them: 3.10.0 asks what to do with those as well.
      phone.disk.set(programDiskPrefix('first') + '.active', '{"version":1,"revision":0,"pending":"null"}');
      phone.legacy = false;
      await restart();
    }
  });

  await inShell('the link reads the notes again also with nothing pressed', async () => {
    await start(lift3(), 1);
    await restartWithoutNotes();
    get(closed);
    Object.assign(phone, { failRead: '', legacy: false });
    await tap(closed);
    assert.equal(find(closed), undefined);
    await tap('Lift 2세트 완료');
    assert.deepEqual(checks(), [false, true, false]);
  });

  await inShell('while Android cannot say what was pressed nothing here changes the workout, and all of it can again after', async () => {
    await start([...lift3(), ...pair()]);
    await tap('Lift 메뉴');
    await tap('모두 완료');
    wait('done', 0, 0);
    const before = [live(), phone.disk.get(page)];
    phone.deaf = Infinity;
    await everything();
    await everything();
    assert.deepEqual([live(), phone.disk.get(page)], before);
    get(closed);
    // It opens again by itself: on the way back, with the next press, on a new screen, in a new process, by the link.
    const ways: (() => Promise<unknown>)[] = [() => emit('change', 'active'), () => act(async () => ring()), async () => { await show(false); await show(true); },
      restart, () => tap(closed)];
    for (const way of ways) {
      phone.deaf = Infinity;
      await emit('change', 'active');
      get(closed);
      // Asked and left in the middle of it.
      await emit('change', 'background');
      phone.deaf = 0;
      await way();
      assert.equal(find(closed), undefined);
      assert.equal(checks()[0], true);
    }
    const done = checks().filter(Boolean).length;
    await tap('Lift 2세트 완료');
    assert.equal(checks().filter(Boolean).length, done + 1);
  });

  await inShell('모두 완료 that was not taken has nothing to take back', async () => {
    await start(pair());
    await tap('Lift 메뉴');
    await tap('모두 완료');
    phone.deaf = 2;
    await tap('모두 완료');
    get(closed);
    await tap(closed);
    assert.deepEqual([checks(), find('되돌리기, 모두 완료 취소')], [[false, false, false], undefined]);
  });

  await inShell('signed out while it is closed, it is open for the next one who signs in', async () => {
    await start(lift3());
    phone.deaf = Infinity;
    await emit('change', 'active');
    get(closed);
    phone.owner = null;
    await render();
    phone.owner = 'first';
    phone.deaf = 0;
    await render();
    assert.equal(find(closed), undefined);
    await tap('Lift 1세트 완료');
    assert.deepEqual(checks(), [true, false, false]);
  });

  await inShell('with nothing waiting it is one question and one save, and none in an app without the buttons', async () => {
    await start(lift3());
    const cost = async (label: string) => {
      const asked = phone.asked, wrote = phone.writes.length;
      await tap(label);
      return [phone.asked - asked, phone.writes.length - wrote];
    };
    const drawn = [...controls].length;
    await emit('change', 'active');
    assert.equal([...controls].length, drawn);
    const [asked, wrote] = await cost('Lift 1세트 완료');
    assert.equal(asked, 1);
    phone.old = true;
    assert.deepEqual(await cost('Lift 2세트 완료'), [0, wrote]);
    assert.deepEqual(checks(), [true, true, false]);
    assert.equal(find(closed), undefined);
  });

  await inShell('whatever is done first in the app, a press that waited stands', async () => {
    await start([...lift3(), ...pair()]);
    const count = [...controls].length, seen = new Set<string>();
    for (let i = 0; i < count; i++) {
      phone.presses = [];
      await act(async () => { await storage.accessWorkoutPair('first', now => saveRegularDraft(now, null, live().id)); });
      await start([...lift3(), ...pair()]);
      const p = [...controls][i], label = p?.accessibilityLabel ?? p?.label ?? p?.text;
      if (!p || seen.has(label)) continue;
      seen.add(label);
      wait('done', 0, 0);
      await act(async () => { try { p.onPress?.({ nativeEvent: {} }); p.onChangeText?.('7'); } catch { /* As above. */ } });
      await act(async () => ring());
      assert.deepEqual([checks()[0], live().blocks[0][0].sets[0].kg, phone.presses], [true, '12', []], label);
    }
    assert.ok(seen.size > 15);
  });

  const rowLog = (start: number, count: number, kg: string, rest: number): Entry => ({
    id: 'row' + start, name: 'Rows', start, end: start + 1,
    blocks: [[['Row', Array.from({ length: count }, (_, i) => [kg, String(5 + i), rest, true])]]],
  });
  const log = (entry: Entry) => act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, entry)); });
  await t.test('a workout that arrives while training supplies the rest and all the numbers together', async () => {
    await log(rowLog(1000, 2, '15', 60));
    await start();
    const recent = rowLog(3000, 5, '40', 150);
    await log(recent);
    await tap('운동 추가');
    await tap('Row');
    const added = live().blocks.at(-1)![0].sets;
    assert.deepEqual(added.map(s => [s.kg, s.reps, s.seconds, s.done]), recent.blocks[0][0][1].map(([kg, reps, rest]) => [kg, reps, rest, false]));
    await back();
    await type('Row 1세트 무게 kg', '45');
    get('Row 1세트 지난번 40 kg × 5회 적용');
  });

  await t.test('an earlier workout from another phone reaches the previous value of an exercise already added', async () => {
    await start();
    await tap('운동 추가');
    await type(exercise, 'Row');
    await tap('추가');
    await back();
    if (find('Row 펼치기')) await tap('Row 펼치기');
    assert.equal(find('Row 1세트 지난번 15 kg × 5회 적용'), undefined);
    await log(rowLog(1000, 3, '15', 60));
    get('Row 1세트 지난번 15 kg × 5회 적용');
    await log(rowLog(3000, 3, '40', 60));
    get('Row 1세트 지난번 40 kg × 5회 적용');
    await restart();
    if (find('Row 펼치기')) await tap('Row 펼치기');
    get('Row 1세트 지난번 40 kg × 5회 적용');
  });

  await t.test('sets, weights, rest and an appended set all come from the workout of this routine', async () => {
    await log({ ...rowLog(1000, 4, '15', 60), id: 'a/routine/' + original.id });
    await log(rowLog(3000, 2, '40', 150));
    // One that started later is not a previous one, here or on 지난번.
    await log(rowLog(6000, 5, '70', 30));
    await start();
    await tap('운동 추가');
    await type(exercise, 'Row');
    await tap('세트 수 줄이기');
    await tap('추가');
    await back();
    if (find('Row 펼치기')) await tap('Row 펼치기');
    const sets = () => live().blocks.at(-1)![0].sets.map(s => [s.kg, s.reps, s.seconds]);
    const four = ['5', '6', '7', '8'].map(reps => ['15', reps, 60]);
    assert.deepEqual(sets(), four.slice(0, 3));
    await tap('Row 세트 추가');
    assert.deepEqual(sets(), four);
  });

  await t.test('되돌리기 stands above everything a new exercise is made with', async () => {
    const above = (label: string) => {
      const order = [...controls], undo = order.indexOf(get('Row 추가 되돌리기'));
      assert.ok(undo < order.indexOf(get(label)), label);
      assert.equal(order.filter(p => p.accessibilityLabel?.endsWith(' 추가 되돌리기')).length, 1);
    };
    await log(rowLog(1000, 2, '15', 60));
    await tap('B 수정');
    await tap('운동 추가');
    for (const add of ['Row', '추가']) {
      if (add === '추가') {
        await type(exercise, 'Row');
        await type(restField, '125');
      }
      await tap(add);
      for (const label of [exercise, '세트 수 늘리기', restField, '추가', 'Row']) above(label);
      await tap('Row 추가 되돌리기');
    }
  });

  await t.test('adding to an older log never checks the new sets', async () => {
    const old = { ...original, id: 'older', start: 1000, end: 2000 };
    await log(old);
    await log(rowLog(6000, 6, '40', 150));
    phone.session = old.id;
    await restart();
    await tap('운동 추가');
    await tap('Row');
    await back();
    await tap('저장');
    const [label, sets] = history(book()).find(log => log.id === old.id)!.blocks[1][0];
    assert.equal(label, 'Row');
    assert.equal(sets.length, 6);
    assert.ok(sets.every(s => !s[3]));
  });

  const program = { id: 'p', day: { block: 1, week: 1, day: 1 }, expectedCursorId: 'go' } as const;
  const prior: SessionLog = { id: 'prior', name: 'Prior', date, start: 1000, end: 2000, program, blocks: [[{
    id: 'hold', name: 'Hold', groups: [{ id: 'time', sets: 3, kind: 'work', reps: { seconds: 30 }, targetRpe: null }],
    sets: [30, 31, 32].map(actualSeconds => ({ id: 'h' + actualSeconds, groupId: 'time', kg: '', reps: '', done: true, restSeconds: 90, actualSeconds, actualRpe: 8 })),
  }], [{
    id: 'lift', name: 'Lift', groups: [{ id: 'warm', sets: 2, kind: 'warmup', reps: 8, targetRpe: null },
      { id: 'work', sets: 2, kind: 'work', reps: 5, targetRpe: null }],
    sets: [30, 45, 165, 120].map((restSeconds, i) => ({ id: 's' + i, groupId: i < 2 ? 'warm' : 'work',
      kg: '20', reps: '5', restSeconds, done: i !== 0, actualRpe: null, ...(i === 0 && { skipped: true as const }) })),
  }]] };
  async function startProgram(record = prior) {
    await storage.accessPrograms('first', book => saveProgramDraft(saveSession(book, record), {
      version: 1, draft: openDraft(null, true, [], 5000), date, program, exercises: [],
    }));
    await render();
    await tap('운동 추가');
  }

  await t.test('the first completed work set supplies the rest, past skipped and completed warm-ups', async () => {
    await startProgram();
    await tap('Lift');
    assert.deepEqual(phone.view().current!.draft.blocks[0][0].sets.map(s => s.seconds), [165, 165, 165, 165]);
  });

  await t.test('every set of a timed exercise added again is saved in seconds', async () => {
    await startProgram();
    await tap('Hold');
    await back();
    await tap('Hold 메뉴');
    await tap('모두 완료');
    await tap('모두 완료');
    await tapFinish();
    await tap('기록만 저장');
    const saved = phone.view().logs.find(log => log.id !== prior.id)!;
    assert.deepEqual(saved.blocks[0][0].sets.map(s => [s.actualSeconds, s.reps, s.actualRpe]), [[30, '', null], [31, '', null], [32, '', null]]);
  });

  const saved = () => phone.view().logs.find(log => log.id !== prior.id)!;
  async function finish() {
    await tapFinish();
    await tap(find('이대로 저장') ? '이대로 저장' : '기록만 저장');
  }
  async function reopen(id: string) {
    phone.session = id;
    await restart();
  }
  await t.test('a time entered but not checked is still there after saving, in a running and an older workout', async () => {
    await startProgram();
    await tap('Hold');
    await back();
    await type('Hold 1세트 초', '48');
    await back();
    await finish();
    assert.deepEqual([saved().blocks[0][0].sets[0].done, saved().blocks[0][0].sets[0].reps], [false, '']);
    await reopen(saved().id);
    assert.equal(input('Hold 1세트 초'), '48');
    await tap('운동 추가');
    await tap('Hold');
    await back();
    const again = () => [...controls].filter(p => p.accessibilityLabel === 'Hold 1세트 초').at(-1);
    await act(async () => again().onChangeText('52'));
    await tap('저장');
    await reopen(saved().id);
    assert.equal(again().value, '52');
  });

  async function swapTo(from: string, to: string, reuse: boolean) {
    await tap(from + ' 메뉴');
    await tap('운동 바꾸기');
    await tap('다른 운동 찾기');
    await type(exercise, to);
    if (reuse) await tap('지난 기록 사용');
    await tap('운동 바꾸기');
  }
  await t.test('an added exercise takes the unit of the one it is swapped for', async () => {
    await startProgram();
    await tap('Hold');
    await back();
    await swapTo('Hold', 'Lift', true);
    const now = () => phone.view().current!.draft.blocks[0][0].sets.map(s => [s.kg, s.reps]);
    assert.deepEqual(now(), [['', ''], ['20', '5'], ['20', '5']]);
    get('Lift 2세트 횟수');
    await swapTo('Lift', 'Hold', true);
    assert.deepEqual(now(), [['', '30'], ['', '31'], ['', '32']]);
    get('Hold 2세트 초');
    await swapTo('Hold', 'Lift', false);
    await tap('Lift 2세트 지난번 20 kg × 5회 적용');
    await tap('Lift 2세트 완료');
    await finish();
    const { groups, sets } = saved().blocks[0][0];
    assert.deepEqual(groups.map(g => g.reps), [null]);
    assert.deepEqual([sets[1].kg, sets[1].reps, sets[1].actualSeconds], ['20', '5', undefined]);
  });

  await t.test('a swap in an older workout takes the unit of the new exercise too', async () => {
    const older: SessionLog = { ...prior, id: 'older', start: 3000, end: 4000, blocks: [[{ ...prior.blocks[0][0], id: 'again',
      sets: prior.blocks[0][0].sets.map(s => ({ ...s, id: 'a' + s.id })) }]] };
    await storage.accessPrograms('first', book => saveSession(saveSession(book, prior), older));
    await reopen(older.id);
    await tap('Hold 메뉴');
    await act(async () => find('운동 바꾸기').onPress());
    await tap('Lift');
    await type('Lift 2세트 횟수', '8');
    await tap('저장');
    const { name, sets } = phone.view().logs.find(log => log.id === older.id)!.blocks[0][0];
    assert.equal(name, 'Lift');
    assert.deepEqual(sets.map(s => [s.reps, s.actualSeconds, s.done]), [['30', undefined, true], ['8', undefined, true], ['32', undefined, true]]);
  });

  await t.test('going back to the first exercise of an older workout brings back its unit', async () => {
    const bench = (id: string, name: string): SessionLog['blocks'][number][number] => ({
      id, name, groups: [{ id: id + 'g', sets: 2, kind: 'work', reps: null, targetRpe: null }],
      sets: [true, false].map((done, i) => ({ id: id + i, groupId: id + 'g', kg: '35', reps: '8', restSeconds: 90, done, actualRpe: null })),
    });
    const older: SessionLog = { ...prior, id: 'older', start: 3000, end: 4000, blocks: [[bench('b', 'Bench')],
      [{ ...prior.blocks[0][0], id: 'p', name: 'Plank', sets: prior.blocks[0][0].sets.map(s => ({ ...s, id: 'p' + s.id })) }]] };
    await storage.accessPrograms('first', book => saveSession(saveSession(book, prior), older));
    await reopen(older.id);
    const to = async (from: string, name: string) => {
      await tap(from + ' 메뉴');
      await act(async () => find('운동 바꾸기').onPress());
      await type(exercise, name);
      await tap('운동 바꾸기');
    };
    await to('Bench', 'Hold');
    get('Hold 1세트 초');
    await to('Hold', 'Bench');
    await to('Plank', 'Lift');
    get('Lift 1세트 횟수');
    await to('Lift', 'Plank');
    await tap('저장');
    const { blocks } = phone.view().logs.find(log => log.id === older.id)!;
    assert.deepEqual(blocks.flat().map(e => [e.name, e.sets.map(s => [s.kg, s.reps, s.actualSeconds])]), [
      ['Bench', [['35', '8', undefined], ['35', '8', undefined]]],
      ['Plank', [['', '', 30], ['', '', 31], ['', '', 32]]]]);
  });

  await t.test('seconds erased from an older workout are gone, checked before or after', async () => {
    const older = structuredClone(prior);
    Object.assign(older, { id: 'older', start: 3000, end: 4000 });
    older.blocks.pop();
    older.blocks[0][0].sets[0].done = false;
    await storage.accessPrograms('first', book => saveSession(book, older));
    await reopen(older.id);
    await tap('Hold 1세트 완료');
    await type('Hold 1세트 초', '');
    await type('Hold 2세트 초', '');
    await tap('저장');
    const sets = () => phone.view().logs.find(log => log.id === older.id)!.blocks[0][0].sets.map(s => [s.actualSeconds, s.reps, s.done]);
    assert.deepEqual(sets(), [[undefined, '', true], [undefined, '', true], [32, '', true]]);
    await reopen(older.id);
    assert.equal(input('Hold 1세트 초'), '');
  });

  await t.test('a warm-up counted in repetitions stays so when its exercise is added again', async () => {
    const mixed = structuredClone(prior);
    const [ex] = mixed.blocks[0];
    ex.groups = [{ id: 'up', sets: 1, kind: 'warmup', reps: 10, targetRpe: null }, { ...ex.groups[0], sets: 2 }];
    ex.sets[0] = { id: 'up1', groupId: 'up', kg: '', reps: '10', done: true, restSeconds: 30, actualRpe: null };
    await startProgram(mixed);
    await tap('Hold');
    await back();
    await tap('Hold 메뉴');
    await tap('모두 완료');
    await tap('모두 완료');
    await finish();
    assert.deepEqual(saved().blocks[0][0].sets.map(s => [s.actualSeconds, s.reps, s.restSeconds]), [[undefined, '10', 90], [31, '', 90], [32, '', 90]]);
  });

  await t.test('a checked blank duration stays editable even with a rest', async () => {
    const draft = openDraft({ ...original, blocks: [[['Hold', [['', '30', 90, false]]]]] }, true, [], 5000);
    const exercises = initialGroups(draft);
    exercises[0].groups[0].reps = { seconds: 30 };
    await act(async () => {
      await storage.accessWorkoutPair('first', pair => saveRegularDraft(pair, { version: 1, date, draft, exercises }));
    });
    await type('Hold 1세트 초', '');
    await tap('Hold 1세트 완료');
    const overlay = () => [...controls].some(p => p['aria-hidden'] && p.tabIndex === -1 && p.onPress);
    assert.equal(overlay(), false);
    await act(async () => get('Hold 1세트 초').onFocus());
    await type('Hold 1세트 초', '45');
    await back();
    assert.equal(overlay(), true);
  });

  for (const paired of [false, true]) await t.test('rating a completed set keeps the chosen set' + (paired ? ' in a superset' : ''), async () => {
    const [a] = original.blocks[0], b: typeof a = ['Row', a[1]];
    await start(paired ? [[a, b]] : [[a], [b]]);
    await tap('Lift 1세트 완료');
    if (find('Row 펼치기')) await tap('Row 펼치기');
    const row = paired ? 2 : 1;
    await tap('Row ' + row + '세트 선택');
    if (find('Lift 펼치기')) await tap('Lift 펼치기');
    await tap('Lift 1세트 상세');
    await tap('체감 강도 8');
    await tap('저장');
    assert.equal(phone.view().current?.exercises[0].sets[0].actualRpe, 8);
    assert.equal(live().selected, live().blocks.flat()[1].sets[row - 1].id);
    assert.ok(get('Row ' + row + '세트 선택').accessibilityState.selected);
  });

  for (const exit of [back, () => tap('뒤로')]) await t.test((exit === back ? 'Back' : 'the arrow') + ' works after leaving with a keyboard open', async () => {
    await start();
    for (const visible of [false, true]) {
      const before = phone.exits;
      await emit('keyboardDidShow');
      phone.focused = false;
      await render();
      phone.keyboard = visible;
      phone.focused = true;
      await render();
      if (visible) {
        await exit();
        assert.equal(phone.exits, before);
        // No keyboardDidHide callback after dismissal.
      }
      await exit();
      assert.equal(phone.exits, before + 1);
    }
    assert.ok(live());
  });

  await t.test('undoing an addition still allows undoing all remaining sets and restoring rest', async () => {
    await start();
    await tap('Lift 1세트 완료');
    const before = live();
    await tap('Lift 메뉴');
    await tap('모두 완료');
    await tap('모두 완료');
    await tap('운동 추가');
    await tap('풀업');
    await tap('풀업 추가 되돌리기');
    await back();
    await tap('되돌리기, 모두 완료 취소');
    assert.deepEqual(live(), before);
  });

  await t.test('the empty weight question comes back after replacing the exercise', async () => {
    await start([[['Pushup', [['', '8', 90, false]]]]]);
    await tap('Pushup 1세트 완료');
    await tapFinish();
    await tap('다 맨몸 맞아요');
    assert.equal(find('다 맨몸 맞아요'), undefined);
    await back();
    await tap('Pushup 1세트 완료');
    await tap('Pushup 메뉴');
    await tap('운동 바꾸기');
    await tap('다른 운동 찾기');
    await type(exercise, 'Bench');
    await tap('운동 바꾸기');
    await type('Bench 1세트 횟수', '5');
    await tap('Bench 1세트 완료');
    await tapFinish();
    get('Bench, 1세트');
  });

  await t.test('one press saves, however soon after the empty weight question is answered', async () => {
    await start([[['Pushup', [['', '8', 90, false]]]]]);
    await tap('Pushup 1세트 완료');
    await tapFinish();
    // Not a moment passes between the answer and the button.
    const now = Date.now();
    t.mock.method(Date, 'now', () => now);
    await tap('다 맨몸 맞아요');
    await tap('기록만 저장');
    t.mock.restoreAll();
    assert.equal(live(), null);
    assert.equal(find('기록만 저장'), undefined);
  });

  await t.test('five exercises go in one after another, and an empty or repeated press adds nothing', async () => {
    t.mock.method(Date, 'now', () => 5000);
    await tap('새 루틴');
    await type(name, 'Five');
    await tap('운동 추가');
    assert.equal(get('추가').disabled, true);
    await act(async () => get(exercise).onSubmitEditing());
    for (const next of ['One', 'Two', 'Three', 'Four', 'Five']) {
      await type(exercise, next);
      // A press and the keyboard's own key answer the same screen, before it can change.
      await act(async () => { const { onPress } = get('추가'); onPress(); onPress(); get(exercise).onSubmitEditing(); });
      assert.equal(input(exercise), '');
      // The keyboard can hand the finished word over once more.
      await type(exercise, next);
      await tap('추가');
      await type(exercise, '');
    }
    await tap('닫기');
    await tap('저장');
    assert.deepEqual(blocksOf('Five'), ['One', 'Two', 'Three', 'Four', 'Five'].map(n => [n, 3, 90]));
    t.mock.restoreAll();
  });

  await t.test('a second press on a choice does not add the one that moved under it', async () => {
    let now = 9000;
    t.mock.method(Date, 'now', () => now);
    await tap('B 수정');
    await tap('운동 추가');
    await type(exercise, '풀');
    await tap('풀업');
    now += 200;
    await tap('벤치프레스');
    now += 200;
    await tap('스쿼트');
    await tap('스쿼트 추가 되돌리기');
    get('풀업 추가 되돌리기');
    await back();
    await tap('저장');
    assert.deepEqual(blocksOf('B'), [['Lift', 2, 45], ['풀업', 3, 90]]);
    t.mock.restoreAll();
  });

  await t.test('a new exercise left half-typed comes back after a kill, also over an untouched routine', async () => {
    for (const open of ['새 루틴', 'A 수정']) {
      await tap(open);
      await tap('운동 추가');
      await type(exercise, 'Half ro');
      await tap('세트 수 늘리기');
      await tap('새 운동 휴식 5초 줄이기');
      await tick(1000);
      await restart();
      await tap(open);
      assert.equal(input(exercise), 'Half ro');
      assert.equal(input(restField), '85');
      get('4세트');
      await tap('닫기');
      get(resumed);
      get('운동 추가 · Half ro');
      await back();
    }
    await tap('A 수정');
    await type(exercise, 'Half row');
    await tap('추가');
    await back();
    await tap('저장');
    assert.deepEqual(blocksOf('A'), [['Lift', 2, 45], ['Half row', 4, 85]]);
    assert.deepEqual(Object.keys(drafts()), ['new']);
    const all = JSON.parse(phone.disk.get(key)!);
    all.drafts.new.adding = { name: 5 };
    phone.disk.set(key, JSON.stringify(all));
    await restart();
    await tap('새 루틴');
    assert.equal(input(), '');
    assert.equal(find(resumed), undefined);
  });

  await t.test('a half-typed exercise is retried after a failed write, and goes with the routine it was saved with', async () => {
    await tap('A 수정');
    await tap('운동 추가');
    phone.fail = key;
    await type(exercise, 'Half ro');
    await tick(1000);
    assert.equal(phone.disk.has(key), false);
    phone.fail = '';
    await emit('change', 'background');
    assert.deepEqual(drafts()['routine:one'].adding, { name: 'Half ro' });
    await restart();
    // The list has looked through the drafts by now. The routine itself is as it was saved.
    assert.ok(drafts()['routine:one']);
    await tap('A 수정');
    assert.equal(input(exercise), 'Half ro');
    await tap('닫기');
    await type(name, 'A+');
    await tick(1000);
    await update({ ...original, name: 'theirs' });
    const left = phone.disk.get(key)!;
    await tap('저장');
    assert.ok(plans().some(p => p.name === 'A+ · 보관본'));
    // Stopped between the save and the removal of the draft.
    phone.disk.set(key, left);
    await restart();
    assert.deepEqual(drafts(), {});
    await tap('새 루틴');
    await type(name, 'New');
    await tap('운동 추가');
    await type(exercise, 'Row');
    await tap('추가');
    await type(exercise, 'Half');
    await tick(1000);
    const fresh = phone.disk.get(key)!;
    await back();
    await tap('저장');
    phone.disk.set(key, fresh);
    await restart();
    await tap('새 루틴');
    assert.equal(find(exercise), undefined);
    assert.equal(input(), '');
  });

  await t.test('the default rest is set where exercises are added, for new ones only and for one account only', async () => {
    const { bindPreferences, getPreference, unbindPreferences, writePreference } = await import('../settings/accountPreferences.ts');
    await bindPreferences('first', 'first');
    await act(async () => { await storage.accessWorkouts('first', b => saveEntry(b, {
      ...original, id: 'log', start: 1000, end: 2000, blocks: [[['Known', Array.from({ length: 5 }, () => ['20', '8', 150, true])]]],
    })); });
    await tap('A 수정');
    await tap('운동 추가');
    get('기본 휴식 90초');
    await type(exercise, 'Before');
    await tap('추가');
    await type(exercise, 'Plain');
    assert.equal(find('기본 휴식, 120초를 기본으로 저장'), undefined);
    await type(restField, '');
    assert.equal(find('기본 휴식, 90초를 기본으로 저장'), undefined);
    await type(restField, '120');
    let now = 9000;
    t.mock.method(Date, 'now', () => now);
    await tap('기본 휴식, 120초를 기본으로 저장');
    get('기본 휴식 120초');
    assert.equal(find('기본 휴식, 120초를 기본으로 저장'), undefined);
    // 추가 has moved into its place: the second press of a double tap adds nothing.
    await tap('추가');
    assert.equal(input(exercise), 'Plain');
    now += 500;
    await tap('추가');
    t.mock.restoreAll();
    await type(exercise, 'known');
    assert.equal(input(restField), '150');
    get('5세트');
    await tap('추가');
    await type(exercise, 'Next');
    assert.equal(input(restField), '120');
    await tap('추가');
    await back();
    await tap('저장');
    assert.deepEqual(blocksOf('A'), [['Lift', 2, 45], ['Before', 3, 90], ['Plain', 3, 120], ['known', 5, 150], ['Next', 3, 120]]);
    assert.deepEqual(blocksOf('B'), [['Lift', 2, 45]]);

    await act(unbindPreferences);
    assert.equal(phone.disk.has('dayframe-workout-rest'), false);
    await act(() => bindPreferences('second', 'first'));
    await tap('B 수정');
    await tap('운동 추가');
    get('기본 휴식 90초');
    await act(() => writePreference('dayframe-workout-rest', 'damaged'));
    get('기본 휴식 90초');
    await back();
    await back();
    await act(unbindPreferences);
    await act(() => bindPreferences('first', 'second'));
    assert.equal(getPreference('dayframe-workout-rest'), '120');
    await act(unbindPreferences);
  });

  await t.test('invalid JSON and an old format never obstruct the editor', async () => {
    for (const broken of ['{', '{"version":0,"owner":"first","drafts":{"new":{}}}', 'null']) {
      phone.disk.set(key, broken);
      await restart();
      await tap('A 수정');
      assert.equal(input(), 'A');
      await back();
      await tap('새 루틴');
      assert.equal(input(), '');
      await back();
    }
  });

  await t.test('account reset and stale callbacks never reveal or replace another account’s edit', async () => {
    await tap('새 루틴');
    await type(name, 'private');
    await tick(1000);
    const leftover = phone.disk.get(key)!;
    await type(name, 'late');
    const oldClose = get('취소').onPress;
    await act(async () => {
      phone.owner = null;
      await storage.detachRecords('first');
      await local.resetAccountLocalStores();
    });
    assert.equal(phone.disk.has(key), false);
    // Even if an old key survived a failed removal, the next owner cannot see it.
    phone.disk.set(key, leftover);
    phone.owner = 'second';
    await restart();
    await tap('새 루틴');
    assert.equal(input(), '');
    assert.equal(find(resumed), undefined);
    await type(name, 'second edit');
    await act(async () => oldClose());
    await tick(1000);
    assert.equal(drafts().new.edited.name, 'second edit');
    assert.equal(phone.disk.get(key)?.includes('private'), false);
  });
});
