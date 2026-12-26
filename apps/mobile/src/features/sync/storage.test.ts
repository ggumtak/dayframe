import { catalogKey, checksKey as stepChecks, type StepAction } from '../../../../../packages/shared/habitSteps.ts';
import { checkboxIntent, confirmedTap, editStep, exportSteps, stepPrefix, viewSteps } from '../habitSteps/state.ts';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { dayKeys, dayTransaction } from '../../../../../packages/shared/dayChanges.ts';
import { memoChange } from '../../../../../packages/shared/personalRecords.ts';
import { feedbackDomain } from '../../../../../packages/shared/scheduleFeedback.ts';
import { setSessionMemo } from '../../../../../packages/shared/workoutWriting.ts';
import {
  type DayRef, indexKey, logKey, maxKey, type ProgramDraft, type ProgramTemplate, readinessKey, templateKey,
} from '../../../../../packages/shared/workoutProgram.ts';
import { lift } from '../../../../../packages/shared/workout.ts';
import { exportPrograms, restoreProgramBackup } from '../workout/program/backup.ts';
import { finishRegular, regularDraft, saveRegularDraft } from '../workout/program/regular.ts';
import { programDiskPrefix } from '../workout/program/replica.ts';
import {
  addProgram, createProgramHistorySelector, extraFor, finishProgram, maximaOf, programDraft, programIndex, readinessOf,
  saveMax, saveProgramDraft, saveReadiness,
} from '../workout/program/state.ts';
import { parseDayTypeState } from '../dayType/model.ts';
import { activeResolutionKey, type Insight } from '../insights/model.ts';
import { saveInsightDraft } from '../insights/resolutionDraft.ts';
import { addMistakeEntry, type MistakeField, mistakeFieldEntry, mistakeFieldText, type MistakeStoreState, parseMistakeStoreState, saveMistakeEdit, saveMistakeField } from '../diary/model.ts';
import { importRewriteDay, parseRewriteMap, rewriteEntries, writeRewrite } from '../diary/rewrite.ts';
import { parseWeeklyMemos } from '../diary/weeklyMemo.ts';
import {
  changePlanning, defaultPlanning, exportPlanning, planningDay, planningDayKey, planningKey, planningPrefix,
  planningSettings, recordPlanningDay, type PlanningDay,
} from '../planning/state.ts';
import { writingPrefix } from '../workout/memoDraft.ts';
import { archive, exerciseInfo, mark, openDraft, type Entry } from '../workout/model.ts';
import {
  exportWorkouts, finish, history, liveKey, liveOf, monthKey, routines, routinesKey,
  saveEntry, saveLive, saveProgress, saveTip, tipsOf, workoutPrefix,
} from '../workout/state.ts';
import { checksKey, checksOf, exportSkin, fileOf, parseRoutine, replace, save, skinKey, skinPrefix, toggle } from '../skin/state.ts';

import { recoveryAction } from './mcpRecovery.ts';
import { mergeQuotes } from './bothTexts.ts';
import { DamagedRecord, diaryKey, type Json, legacyMemoCopiesKey, mistakeMemoKey, rewriteKey, taskAppsKey, taskPomosKey, weeklyMemoKey } from './records.ts';

// Node loads one isolated module per simulated device or restart.
const loadStorage = (query: string): Promise<typeof import('./storage.ts')> => import('./storage.ts?' + query);

// Run the released mirror and merger together, including how they handle unknown revisions.
const legacySources = new Map<string, string>();
function legacySource(file: string) {
  if (!legacySources.has(file)) {
    const revision = '5d5dd7094f51a11d1842fd243e571edc022a3773';
    legacySources.set(file, execFileSync('git', ['show', revision + ':apps/mobile/src/features/sync/' + file],
      { cwd: new URL('.', import.meta.url), encoding: 'utf8' }));
  }
  return legacySources.get(file)!;
}

function memoryDevices() {
  return registerHooks({ load(url, context, next) {
    const { pathname, searchParams } = new URL(url);
    if (searchParams.has('legacyInsights') && /\/sync\/(storage|records)\.ts$/.test(pathname)) {
      return { format: 'module-typescript', shortCircuit: true, source: legacySource(pathname.split('/').at(-1)!) };
    }
    return next(url, context);
  }, resolve(specifier, context, next) {
    if (specifier === './records.ts' && new URL(context.parentURL!).searchParams.has('legacyInsights')) {
      const target = next(specifier, context);
      return { ...target, url: target.url + '?legacyInsights' };
    }
    if (specifier === '../meditation/state.ts' && new URL(context.parentURL!).searchParams.has('noExtras')) {
      const url = next(specifier, context).url;
      const code = 'import { meditationPages as p } from "' + url + '"; export * from "' + url
        + '"; export const meditationPages = {...p, matches: () => false};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === '../habitSteps/state.ts' && new URL(context.parentURL!).searchParams.has('legacy')) {
      const url = next(specifier, context).url;
      const code = 'import { stepPages as p } from "' + url + '"; export * from "' + url
        + '"; export const stepPages = {...p, matches: () => false};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === '../planning/state.ts' && new URL(context.parentURL!).searchParams.has('legacy')) {
      const code = 'import { planningPages as p } from "' + next(specifier, context).url
        + '"; export const planningPages = {...p, matches: () => false};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === '../planning/extras.ts' && new URL(context.parentURL!).searchParams.has('noExtras')) {
      const url = next(specifier, context).url;
      const code = 'import { planningExtrasPages as p } from "' + url + '"; export * from "' + url
        + '"; export const planningExtrasPages = {...p, matches: () => false};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === '../workout/program/replica.ts' && new URL(context.parentURL!).searchParams.has('noPrograms')) {
      const url = next(specifier, context).url;
      const code = 'import { programPages as p } from "' + url + '"; export * from "' + url
        + '"; export const programPages = {...p, matches: () => false};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === '../workout/state.ts' && new URL(context.parentURL!).searchParams.has('legacy')) {
      const url = next(specifier, context).url;
      const code = 'import { workoutPages as p } from "' + url + '"; export * from "' + url
        + '"; export const workoutPages = {...p, matches: () => false};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === '../skin/state.ts' && new URL(context.parentURL!).searchParams.has('legacy')) {
      // Exercise the real unknown-key mirror and write paths without a registered skin domain.
      const module = next(specifier, context).url;
      const code = `import { skinPages as pages } from "${module}";
        export const skinPages = { ...pages, matches: () => false };`;
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + new URL(context.parentURL!).search };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const device = new URL(context.parentURL!).searchParams.get('device');
    const source = `
      const data = new Map();
      const refuse = (what, keys) => {
        if (keys.some(k => k.includes('simulate-disk-fault'))) return;
        const fault = data.get('simulate-disk-fault');
        if (keys.some(k => k.startsWith('account-sync/quarantine/owner/' + fault + '/'))) throw Error('disk refused');
        if (fault === 'all' || fault === what || (fault === 'copy' && keys.some(k => k.startsWith('account-sync/quarantine/')))) throw Error('disk refused');
      };
      const unread = keys => { if (keys.includes(data.get('simulate-unreadable'))) throw Error('read refused'); };
      export default {
        getAllKeys: async () => [...data.keys()],
        multiGet: async keys => { unread(keys); return keys.map(k => [k, data.get(k) ?? null]); },
        multiSet: async pairs => {
          refuse('set', pairs.map(([k]) => k));
          const fault = data.get('simulate-step-write');
          const step = pairs.some(([k]) => k.startsWith('local/habit-steps-v1/'));
          if (step && fault === 'before') throw Error('disk full');
          pairs.forEach(([k,v]) => data.set(k,v));
          if (step && fault === 'after') throw Error('lost disk reply');
        },
        multiRemove: async keys => { refuse('remove', keys); keys.forEach(k => data.delete(k)); },
        getItem: async k => { unread([k]); return data.get(k) ?? null; },
        setItem: async (k,v) => { refuse('set', [k]); data.set(k,v); },
        removeItem: async k => { data.delete(k); }
      };
    `;
    return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(source) + '#' + device };
  } });
}

test('insights · deleting peer stays deleted across first selection, switch and clear, in either order and version', async () => {
  const hooks = memoryDevices();
  try {
    const key = 'dayframe-insights-v1';
    const createdAt = '2026-12-10T10:00:00.000Z';
    const a = { id: 'a', kind: 'resolve', text: 'first', createdAt };
    const b = { ...a, id: 'b', text: 'second' };
    for (const id of ['a', 'b', null]) for (const legacy of [true, false]) for (const pickerFirst of [true, false]) {
      const prefix = ['resolution', id, legacy, pickerFirst].join('-');
      const picker = await loadStorage('device=' + prefix + '-picker');
      const peerDevice = 'device=' + prefix + '-peer';
      const peer = await loadStorage(peerDevice + (legacy ? '&legacyInsights' : ''));
      const rows = new Map();
      const sync = async (phone: typeof peer) => {
        for (let i = 0; i < 6; i++) {
          if (!await phone.exchangeRecords('owner', async (known, changes) => {
            for (const c of changes) {
              const revision = rows.get(c.key)?.revision ?? 0;
              if (revision === c.revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
            }
            return [...rows.values()].filter(r => known[r.record_key] !== r.revision);
          })) return;
        }
        assert.fail('insights exchange did not settle');
      };
      await picker.bindRecords('owner', 'owner');
      await peer.bindRecords('owner', 'owner');
      await picker.recordStorage.setItem(key, JSON.stringify([a, b]));
      if (id !== 'a') await picker.recordStorage.setItem(activeResolutionKey, JSON.stringify({ id: 'a', at: createdAt }));
      await sync(picker);
      await sync(peer);
      const list = JSON.parse((await peer.recordStorage.getItem(key))!) as { id: string }[];
      assert.deepEqual(list, [a, b]);
      await peer.recordStorage.setItem(key, JSON.stringify(list.filter(row => row.id !== 'a')));
      const choice = { id, at: '2026-12-11T10:00:00.000Z' };
      await picker.recordStorage.setItem(activeResolutionKey, JSON.stringify(choice));
      for (const phone of pickerFirst ? [picker, peer, picker, peer] : [peer, picker, peer, picker]) await sync(phone);
      assert.deepEqual(rows.get(key), { record_key: key, revision: 2, payload: [b] });
      for (const phone of [peer, picker]) {
        assert.deepEqual(JSON.parse((await phone.recordStorage.getItem(key))!), [b]);
      }
      if (legacy) {
        assert.equal(await peer.recordStorage.getItem(activeResolutionKey), null);
        // Upgrade the same disk after the old build cached the unknown server revision.
        const upgraded = await loadStorage(peerDevice + '&upgrade');
        await upgraded.bindRecords('owner', 'owner');
        await sync(upgraded);
        assert.deepEqual(JSON.parse((await upgraded.recordStorage.getItem(activeResolutionKey))!), choice);
        assert.deepEqual(JSON.parse((await upgraded.recordStorage.getItem(key))!), [b]);
      }
      assert.deepEqual(rows.get(activeResolutionKey).payload, choice);
      assert.deepEqual(JSON.parse((await picker.recordStorage.getItem(activeResolutionKey))!), choice);
    }
  } finally { hooks.deregister(); }
});

function resolutionServer() {
  type Phone = typeof import('./storage.ts');
  type Row = { record_key: string; revision: number; payload: Json };
  const rows = { A: new Map<string, Row>(), B: new Map<string, Row>() };
  type Owner = keyof typeof rows;
  const sent: { owner: Owner; revision: number; value: Json }[] = [];
  const key = 'dayframe-insights-v1';
  const sync = async (phone: Phone, owner: Owner) => {
    const table = rows[owner];
    for (let i = 0; i < 6; i++) {
      if (!await phone.exchangeRecords(owner, async (known, changes) => {
        for (const { key, revision, value } of changes) {
          if (key === activeResolutionKey) sent.push({ owner, revision, value });
          if ((table.get(key)?.revision ?? 0) === revision) {
            table.set(key, { record_key: key, revision: revision + 1, payload: value });
          }
        }
        return [...table.values()].filter(row => known[row.record_key] !== row.revision);
      })) return;
    }
    assert.fail('resolution exchange did not settle');
  };
  const seed = async (phone: Phone, owner: Owner, choice: { id: string | null; at: string }) => {
    await phone.bindRecords(owner, null);
    const item = { id: owner, text: owner, kind: 'resolve', createdAt: choice.at };
    await phone.recordStorage.setItem(key, JSON.stringify([item]));
    await phone.recordStorage.setItem(activeResolutionKey, JSON.stringify(choice));
    await sync(phone, owner);
  };
  const checkPeer = async (device: string, owner: Owner, choice: Json, revision = 1) => {
    const peer = await loadStorage(device + '-peer-' + owner);
    await peer.bindRecords(owner, null);
    await sync(peer, owner);
    assert.deepEqual(rows[owner].get(activeResolutionKey), { record_key: activeResolutionKey, revision, payload: choice });
    assert.equal(await peer.recordStorage.getItem(activeResolutionKey), JSON.stringify(choice));
    assert.equal(JSON.parse((await peer.recordStorage.getItem(key))!)[0].id, owner);
  };
  return { seed, sync, sent, checkPeer };
}

test('a file deletion added beside a local rewrite must not erase writing on another phone', async t => {
  const hooks = memoryDevices();
  t.after(() => hooks.deregister());
  const date = '2026-12-19';
  for (const state of ['new', 'known', 'interrupted']) await t.test(state, async () => {
    const { sync } = resolutionServer();
    const source = await loadStorage('device=mixed-rewrite-source-' + state);
    const target = 'device=mixed-rewrite-' + state;
    const phone = await loadStorage(target);
    await source.bindRecords('A', null);
    await phone.bindRecords('A', null);
    const here = writeRewrite({}, date, 'cover', 'local', date, null, 'local');
    await phone.recordStorage.setItem(rewriteKey, JSON.stringify(here));
    if (state === 'known') await sync(phone, 'A');
    if (state === 'interrupted') await assert.rejects(phone.exchangeRecords('A', async () => { throw Error('offline'); }));
    const there = writeRewrite(state === 'known' ? here : {}, date, 'cover', 'account', date, null, 'account');
    await source.recordStorage.setItem(rewriteKey, JSON.stringify(there));
    await sync(source, 'A');
    const combined = importRewriteDay(here[date], { date, deletedIds: ['account'] });
    await phone.restoreRecord('A', rewriteKey, JSON.stringify(here), JSON.stringify({ [date]: combined }));
    const restart = await loadStorage(target + '&restart');
    await restart.bindRecords('A', 'A');
    await sync(restart, 'A');
    const stored = parseRewriteMap((await restart.recordStorage.getItem(rewriteKey))!);
    assert.deepEqual(rewriteEntries(stored[date]).map(entry => entry.original).sort(), ['account', 'local']);
  });
});

test('restoring an offline file before the first pull keeps unseen writing as if it was already on the device', async t => {
  const hooks = memoryDevices();
  t.after(() => hooks.deregister());
  const date = '2026-12-19';
  for (const edited of [false, true]) for (const key of [diaryKey, weeklyMemoKey, rewriteKey]) await t.test(key + (edited ? ' edited' : ''), async () => {
    const { sync } = resolutionServer();
    const source = await loadStorage('device=source-' + key + edited);
    const target = 'device=restore-' + key + edited;
    const offline = await loadStorage(target);
    await source.bindRecords('A', null);
    await offline.bindRecords('A', null);
    const account = key === rewriteKey
      ? writeRewrite({}, date, 'cover', 'account', date, null, 'one')[date]
      : { content: 'account' };
    const file = key === rewriteKey ? { date, deletedIds: ['one'] } : { content: 'file' };
    await source.recordStorage.setItem(key, JSON.stringify({ [date]: account }));
    await sync(source, 'A');
    await offline.restoreRecord('A', key, null, JSON.stringify({ [date]: file }));
    if (edited) {
      const value = key === rewriteKey
        ? writeRewrite(parseRewriteMap(JSON.stringify({ [date]: file })), date, 'cover', 'typed', date, null, 'two')[date]
        : { content: 'typed' };
      await offline.recordStorage.setItem(key, JSON.stringify({ [date]: value }));
    }
    const restart = await loadStorage(target + '&restart');
    await restart.bindRecords('A', 'A');
    await sync(restart, 'A');
    await sync(source, 'A');
    for (const phone of [source, restart]) {
      const result = JSON.parse(await phone.recordStorage.getItem(key) ?? '{}')[date];
      if (key === rewriteKey && edited) {
        assert.deepEqual([result.original, result.more?.[0].original].sort(), ['account', 'typed']);
      } else if (key === rewriteKey) assert.deepEqual(result, account);
      else assert.deepEqual(result, edited
        ? { content: 'typed', otherTexts: ['account'] } : { content: 'account', otherTexts: ['file'] });
    }
  });
});

test('insights · a legacy switch from A to B cannot transfer a selection or dated clear, even offline', async () => {
  const hooks = memoryDevices();
  try {
    for (const id of ['A', null]) for (const returning of [false, true]) for (const offline of [false, true]) {
      const device = 'device=switch-' + [id, returning, offline].join('-');
      const { seed, sync, sent, checkPeer } = resolutionServer();
      const a = { id, at: '2026-12-12T00:00:00.000Z' };
      const b = { id: 'B', at: '2026-12-11T00:00:00.000Z' };
      const first = await loadStorage(device);
      await seed(returning ? first : await loadStorage(device + '-seed'), 'B', b);
      if (returning) await first.detachRecords('B');
      await seed(first, 'A', offline ? { id: id ? null : 'A', at: b.at } : a);
      if (offline) await first.recordStorage.setItem(activeResolutionKey, JSON.stringify(a));
      sent.length = 0;

      const old = await loadStorage(device + '&legacyInsights');
      await old.bindRecords('A', 'A');
      await old.detachRecords('A');
      await old.bindRecords('B', null);
      await sync(old, 'B');
      // Also exercise a leftover shared value from the previous, unscoped format.
      if (!offline) await old.recordStorage.setItem(activeResolutionKey, JSON.stringify(a));
      const upgraded = await loadStorage(device + '&upgraded');
      const seen: (string | null)[] = [];
      const off = upgraded.onRecordChange(activeResolutionKey, raw => seen.push(raw));
      await upgraded.bindRecords('B', 'B');
      assert.deepEqual(seen, [returning ? JSON.stringify(b) : null]);
      assert.equal(await old.recordStorage.getItem(activeResolutionKey), null);
      await sync(upgraded, 'B');
      off();
      assert.equal(seen.at(-1), JSON.stringify(b));
      await checkPeer(device, 'B', b);
      assert.deepEqual(sent, []);

      await upgraded.detachRecords('B');
      await upgraded.bindRecords('A', null);
      assert.equal(await upgraded.recordStorage.getItem(activeResolutionKey), JSON.stringify(a));
      await sync(upgraded, 'A');
      await checkPeer(device, 'A', a, offline ? 2 : 1);
      assert.deepEqual(sent, offline ? [{ owner: 'A', revision: 1, value: a }] : []);
    }
  } finally { hooks.deregister(); }
});

for (const taskKey of [taskAppsKey, taskPomosKey]) test(taskKey + ' · 3.6.0 beside a new phone, its upgrade, two devices offline and an account switch', async () => {
  const hooks = memoryDevices();
  try {
    const rows = new Map();
    const sync = async (phone: Awaited<ReturnType<typeof loadStorage>>, owner = 'owner') => {
      for (let i = 0; i < 6; i++) {
        if (!await phone.exchangeRecords(owner, async (known, changes) => {
          if (owner !== 'owner') {
            assert.ok(!changes.some(c => c.key === taskKey && c.value));
            return [];
          }
          for (const c of changes) {
            const revision = rows.get(c.key)?.revision ?? 0;
            if (revision === c.revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
          }
          return [...rows.values()].filter(r => known[r.record_key] !== r.revision);
        })) return;
      }
      assert.fail('exchange did not settle');
    };
    const read = async (phone: Awaited<ReturnType<typeof loadStorage>>) => JSON.parse(await phone.recordStorage.getItem(taskKey) ?? 'null');
    const write = (phone: Awaited<ReturnType<typeof loadStorage>>, value: object) => phone.recordStorage.setItem(taskKey, JSON.stringify(value));
    const book = { app: 'book', appLabel: '책' }, video = { app: 'video' }, words = { app: 'words' };
    const phone = await loadStorage('device=' + taskKey + '-phone');
    await phone.bindRecords('owner', 'owner');
    await write(phone, { a: book, b: video });
    await sync(phone);

    // The old version mirrors the row without reading it, and must not clear it once it is updated.
    const old = await loadStorage('device=' + taskKey + '-tablet&legacyInsights');
    await old.bindRecords('owner', 'owner');
    await sync(old);
    await old.recordStorage.setItem('dayframe-insights-v1', '[]');
    await sync(old);
    assert.deepEqual(rows.get(taskKey), { record_key: taskKey, revision: 1, payload: { a: book, b: video } });
    const tablet = await loadStorage('device=' + taskKey + '-tablet&upgraded');
    await tablet.bindRecords('owner', 'owner');
    await sync(tablet);
    assert.deepEqual(await read(tablet), { a: book, b: video });
    assert.equal(rows.get(taskKey).revision, 1);

    // Offline on both: one deletes a and changes b, the other links c.
    await write(phone, { b: words });
    await write(tablet, { a: book, b: video, c: book });
    for (const device of [phone, tablet, phone]) await sync(device);
    assert.deepEqual(await read(phone), { b: words, c: book });
    assert.deepEqual(await read(tablet), await read(phone));
    // One picks the app again under another name, the other changes the app: a link never mixes the two.
    await write(phone, { b: { app: 'words', appLabel: 'Words' }, c: book });
    await write(tablet, { b: video, c: book });
    for (const device of [phone, tablet, phone]) await sync(device);
    assert.deepEqual(await read(phone), { b: video, c: book });
    assert.deepEqual(await read(tablet), await read(phone));
    // The last link removed offline stays removed after a restart.
    await write(phone, {});
    const restarted = await loadStorage('device=' + taskKey + '-phone&restarted');
    await restarted.bindRecords('owner', 'owner');
    for (const device of [restarted, tablet]) await sync(device);
    assert.deepEqual(await read(tablet), {});

    await write(restarted, { d: book });
    await restarted.detachRecords('owner');
    await restarted.bindRecords('other', null);
    assert.equal(await read(restarted), null);
    await sync(restarted, 'other');
    await restarted.detachRecords('other');
    await restarted.bindRecords('owner', null);
    assert.deepEqual(await read(restarted), { d: book });

    // The account changes while an older version is installed again. It leaves rows it does not know where they are.
    const rolledBack = await loadStorage('device=' + taskKey + '-phone&legacyInsights');
    await rolledBack.bindRecords('owner', 'owner');
    await rolledBack.detachRecords('owner');
    await rolledBack.bindRecords('other', null);
    const updated = await loadStorage('device=' + taskKey + '-phone&updated');
    await updated.bindRecords('other', 'other');
    assert.equal(await read(updated), null);
    await sync(updated, 'other');
    await updated.detachRecords('other');
    await updated.bindRecords('owner', null);
    assert.deepEqual(await read(updated), { d: book });
  } finally { hooks.deregister(); }
});

test('insights · sign out, sign back in on legacy and upgrade recovers the owner shadow before publishing', async () => {
  const hooks = memoryDevices();
  try {
    for (const offline of [false, true]) {
      const device = 'device=signout-' + offline;
      const { seed, sync, sent, checkPeer } = resolutionServer();
      const first = await loadStorage(device);
      const initial = { id: 'A', at: '2026-12-11T00:00:00.000Z' };
      const choice = offline ? { id: null, at: '2026-12-12T00:00:00.000Z' } : initial;
      await seed(first, 'A', initial);
      sent.length = 0;
      if (offline) await first.recordStorage.setItem(activeResolutionKey, JSON.stringify(choice));
      await first.detachRecords('A');
      await first.recordStorage.removeItem(activeResolutionKey); // account store reset after detach
      const old = await loadStorage(device + '&legacyInsights');
      await old.bindRecords('A', null);
      await sync(old, 'A');
      if (!offline) {
        // f5a0925 encoded the raw string once more when it detached.
        const shadow = 'account-sync/local/A/' + activeResolutionKey;
        await old.recordStorage.setItem(shadow, JSON.stringify(JSON.stringify(choice)));
      }
      const upgraded = await loadStorage(device + '&upgraded');
      const seen: (string | null)[] = [];
      upgraded.onRecordChange(activeResolutionKey, raw => seen.push(raw));
      await upgraded.bindRecords('A', 'A');
      assert.deepEqual(seen, [JSON.stringify(choice)]);
      await sync(upgraded, 'A');
      await checkPeer(device, 'A', choice, offline ? 2 : 1);
      assert.deepEqual(sent, offline ? [{ owner: 'A', revision: 1, value: choice }] : []);
    }
  } finally { hooks.deregister(); }
});

test('insights · a missing acknowledged marker pulls again without sending a deletion', async () => {
  const hooks = memoryDevices();
  try {
    const { seed, sync, sent, checkPeer } = resolutionServer();
    const device = 'device=missing-marker';
    const phone = await loadStorage(device);
    const choice = { id: 'A', at: '2026-12-11T00:00:00.000Z' };
    await seed(phone, 'A', choice);
    sent.length = 0;
    await phone.recordStorage.removeItem(activeResolutionKey);
    await sync(phone, 'A');
    assert.deepEqual(sent, []);
    assert.equal(await phone.recordStorage.getItem(activeResolutionKey), JSON.stringify(choice));
    await checkPeer(device, 'A', choice);
  } finally { hooks.deregister(); }
});

test('planning · offline completion wins, settings merge and a legacy phone pulls both records again on upgrade', async () => {
  const hooks = memoryDevices();
  try {
    const device = async (name: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=' + name);
      await api.bindRecords('owner', 'owner');
      return api;
    };
    const a = await device('plan-a'), b = await device('plan-b');
    const date = '2026-12-19';
    const dayKey = planningDayKey(date);
    const day: PlanningDay = { version: 1, date, at: '2026-12-19T00:00:00.000Z', status: 'done' };
    const rows = new Map();
    type Exchange = Parameters<typeof a.exchangeRecords>[1];
    const exchange: Exchange = async (known, changes) => {
      for (const c of changes) {
        const revision = rows.get(c.key)?.revision ?? 0;
        if (c.revision === revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
      }
      return [...rows.values()].filter(r => known[r.record_key] !== r.revision).slice(0, 48);
    };
    const sync = async (d: typeof a) => { while (await d.exchangeRecords('owner', exchange)) { /* drain */ } };
    await a.accessPlanning('owner', book => changePlanning(book, { enabled: true, quietUntilDone: true }));
    await sync(a);
    await sync(b);
    await a.accessPlanning('owner', book => recordPlanningDay(changePlanning(book, { quietUntilDone: false }), day));
    await b.accessPlanning('owner', book => recordPlanningDay(changePlanning(book, { cutoffMinutes: 600 }), { ...day, status: 'skipped' }));
    await a.detachRecords('owner');
    await a.bindRecords('owner', null);
    assert.equal(planningDay(await a.accessPlanning('owner'), date)?.status, 'done');
    await sync(b);
    await sync(a);
    await sync(b);
    const merged = await a.accessPlanning('owner');
    assert.deepEqual(planningSettings(merged), { ...defaultPlanning, enabled: true, cutoffMinutes: 600 });
    assert.deepEqual(planningDay(merged, date), day);
    assert.deepEqual(exportPlanning(await b.accessPlanning('owner')), exportPlanning(merged));
    const before = structuredClone(rows);
    const legacy = await device('plan-old&legacy=1');
    await sync(legacy);
    assert.equal((await legacy.accessPlanning('owner')).size, 0);
    for (const [k, v] of before) {
      assert.deepEqual(JSON.parse(await legacy.recordStorage.getItem('account-sync/base/owner/' + k) ?? 'null'), v);
      assert.equal(await legacy.recordStorage.getItem(k), null);
    }
    await legacy.recordStorage.setItem(diaryKey, JSON.stringify({ [date]: { content: 'old client' } }));
    await sync(legacy);
    await legacy.detachRecords('owner');
    const upgraded = await device('plan-old');
    await sync(upgraded);
    assert.deepEqual(exportPlanning(await upgraded.accessPlanning('owner')), exportPlanning(merged));
    for (const k of [planningKey, dayKey]) assert.deepEqual(rows.get(k), before.get(k));
    await upgraded.detachRecords('owner');
    await upgraded.bindRecords('other', null);
    assert.equal((await upgraded.accessPlanning('other')).size, 0);
    await assert.rejects(upgraded.accessPlanning('owner', book => changePlanning(book, { enabled: false })));
    await upgraded.erasePlanning('owner');
    for (const k of [planningKey, dayKey]) {
      assert.equal(await upgraded.recordStorage.getItem('account-sync/base/owner/' + k), null);
      assert.equal(await upgraded.recordStorage.getItem(planningPrefix('owner') + k), null);
    }
    const future = { record_key: dayKey, revision: 20, payload: { version: 2 } };
    rows.set(dayKey, future);
    await sync(a);
    assert.equal(a.planningSnapshot('owner'), null);
    await a.detachRecords('owner');
    await a.bindRecords('owner', null);
    await assert.rejects(a.accessPlanning('owner', book => recordPlanningDay(book, day)));
    await sync(a);
    assert.deepEqual(rows.get(dayKey), future);
  } finally { hooks.deregister(); }
});

test('planning bindings · 3.6.0 keeps its records, an opaque mirror never acknowledges them, erase removes both', async () => {
  const hooks = memoryDevices();
  try {
    const device = async (name: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=' + name);
      await api.bindRecords('owner', 'owner');
      return api;
    };
    // Generic fixtures only.
    const morning = '00000000-0000-4000-8000-0000000000a1';
    const evening = '00000000-0000-4000-8000-0000000000b2';
    const date = '2026-12-20';
    const rows = new Map();
    const exchange: Parameters<Awaited<ReturnType<typeof device>>['exchangeRecords']>[1] = async (known, changes) => {
      for (const c of changes) {
        const revision = rows.get(c.key)?.revision ?? 0;
        if (c.revision === revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
      }
      return [...rows.values()].filter(r => known[r.record_key] !== r.revision).slice(0, 48);
    };
    const sync = async (d: Awaited<ReturnType<typeof device>>) => { while (await d.exchangeRecords('owner', exchange)) { /* drain */ } };
    const a = await device('bind-a');
    const { changeSettings, settings, meditationKey } = await import('../meditation/state.ts');
    await a.accessMeditation('owner', book => changeSettings(book, { durationMinutes: 17 }));
    const { bindRole, planningBindings, planningBindingsKey, planningExtrasPrefix } = await import('../planning/extras.ts');
    await a.accessPlanning('owner', book => recordPlanningDay(changePlanning(book, { enabled: true, quietUntilDone: true }),
      { version: 1, date, status: 'done', at: '2026-12-20T00:00:00.000Z' }));
    await a.accessPlanningExtras('owner', book => bindRole(bindRole(book, 'morning', morning), 'evening', evening));
    await sync(a);
    const legacySettings = structuredClone(rows.get(planningKey));
    // A 3.6.0 phone: the companion record is an unknown row it only caches, never applies.
    const legacy = await device('bind-old&noExtras=1');
    await sync(legacy);
    assert.equal(legacy.planningExtrasSnapshot('owner')?.size, 0);
    assert.deepEqual(planningSettings(await legacy.accessPlanning('owner')), { ...defaultPlanning, enabled: true, quietUntilDone: true });
    assert.equal(planningDay(await legacy.accessPlanning('owner'), date)?.status, 'done');
    assert.deepEqual(JSON.parse(await legacy.recordStorage.getItem('account-sync/base/owner/' + planningBindingsKey) ?? 'null'),
      rows.get(planningBindingsKey));
    assert.equal(rows.get(meditationKey).revision, 1);
    assert.equal(legacy.meditationSnapshot('owner')?.size, 0);
    await legacy.detachRecords('owner');
    // The same phone after this update: the cached opaque revision must not count as already read.
    const upgraded = await device('bind-old');
    await sync(upgraded);
    assert.equal(settings(await upgraded.accessMeditation('owner')).durationMinutes, 17);
    assert.deepEqual(planningBindings(await upgraded.accessPlanningExtras('owner')),
      { version: 1, morningHabitId: morning, eveningHabitId: evening });
    assert.deepEqual(rows.get(planningKey), legacySettings);
    // Unbinding is a real record that syncs, and 3.6.0's strict settings record is never touched.
    await upgraded.accessPlanningExtras('owner', book => bindRole(book, 'evening', null));
    await sync(upgraded);
    await sync(a);
    assert.deepEqual(planningBindings(await a.accessPlanningExtras('owner')),
      { version: 1, morningHabitId: morning, eveningHabitId: null });
    assert.deepEqual(rows.get(planningKey), legacySettings);
    // Signing out keeps unsynced pages; an explicit erase removes the pages and any opaque mirror copy.
    await upgraded.accessPlanningExtras('owner', book => bindRole(book, 'evening', evening));
    await upgraded.detachRecords('owner');
    await upgraded.bindRecords('owner', null);
    assert.equal(planningBindings(await upgraded.accessPlanningExtras('owner'))?.eveningHabitId, evening);
    await upgraded.erasePlanningExtras('owner');
    assert.equal(await upgraded.recordStorage.getItem(planningExtrasPrefix('owner') + planningBindingsKey), null);
    assert.equal(await upgraded.recordStorage.getItem('account-sync/base/owner/' + planningBindingsKey), null);
    assert.equal(upgraded.planningExtrasSnapshot('owner'), null);
  } finally { hooks.deregister(); }
});

test('skin · offline replicas, unknown legacy rows, a concurrent MCP write and protected revisions', async () => {
  const hooks = memoryDevices();
  try {
    const device = async (name: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=' + name);
      await api.bindRecords('owner', 'owner');
      return api;
    };
    const a = await device('phone'), b = await device('tablet');
    const day = '2026-12-14';
    const rows = new Map();
    type Exchange = Parameters<typeof a.exchangeRecords>[1];
    const exchange: Exchange = async (known, changes) => {
      for (const c of changes) {
        const revision = rows.get(c.key)?.revision ?? 0;
        if (c.revision === revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
      }
      return [...rows.values()].filter(r => known[r.record_key] !== r.revision);
    };
    const sync = async (d: typeof a) => { while (await d.exchangeRecords('owner', exchange)) { /* drain */ } };
    const doc = parseRoutine({ title: '원본', week: Array(7).fill(['r', 'r']),
      routines: [{ id: 'r', title: '솜별', blocks: [{ steps: [{ id: 's', text: '구름콩' }] }] }] });
    await a.accessSkin('owner', book => toggle(save(book, undefined, doc), day, '0:s'));
    await sync(a);
    await sync(b);
    const first = { ...doc, title: '폰' }, second = { ...doc, title: '태블릿' };
    await a.accessSkin('owner', book => toggle(save(book, doc, first), day, '0:s'));
    await b.accessSkin('owner', book => toggle(save(book, doc, second), day, '1:s'));
    await sync(a);
    await sync(b);
    await sync(a);
    const merged = await a.accessSkin('owner');
    assert.deepEqual(exportSkin(merged), exportSkin(await b.accessSkin('owner')));
    assert.deepEqual(fileOf(merged), { version: 1, document: first, previous: doc, copies: [second] });
    assert.deepEqual(checksOf(merged, day).checked, ['1:s']);
    const third = { ...doc, title: '다른 기기' };
    await a.accessSkin('owner', book => save(book, first, third));
    const row = rows.get(skinKey);
    rows.set(skinKey, { ...row, revision: row.revision + 1, payload: {
      ...replace(row.payload, { ...doc, title: '연결' }), writeId: 'other',
    } });
    await sync(a);
    const file = fileOf(await a.accessSkin('owner'))!;
    assert.equal(file.document.title, '연결');
    assert.deepEqual(file.copies, [second, third]);

    // Older clients mirror unrecognized rows, then edit a known domain. On
    // upgrade neither the cache nor a missing local document is a deletion.
    const legacy = await device('legacy-skin&legacy=1');
    const previous = structuredClone(rows);
    await sync(legacy);
    assert.equal((await legacy.accessSkin('owner')).size, 0);
    for (const [key, value] of rows) {
      assert.deepEqual(JSON.parse(await legacy.recordStorage.getItem('account-sync/base/owner/' + key) ?? 'null'), value);
    }
    await legacy.recordStorage.setItem(diaryKey, JSON.stringify({ [day]: { content: '메모' } }));
    await sync(legacy);
    await legacy.detachRecords('owner');
    const old = await device('legacy-skin');
    await sync(old);
    for (const key of [skinKey, checksKey(day)]) assert.deepEqual(rows.get(key), previous.get(key));
    assert.deepEqual(exportSkin(await old.accessSkin('owner')), exportSkin(await a.accessSkin('owner')));
    await old.detachRecords('owner');
    await old.bindRecords('B', null);
    assert.equal((await old.accessSkin('B')).size, 0);
    await assert.rejects(old.accessSkin('owner'));
    await old.eraseSkin('owner');
    assert.equal(await old.recordStorage.getItem('account-sync/base/owner/' + skinKey), null);
    assert.equal(await old.recordStorage.getItem(skinPrefix('owner') + skinKey), null);

    const future = { record_key: skinKey, revision: 99, payload: { version: 2 } };
    rows.set(skinKey, future);
    await sync(a);
    await assert.rejects(a.accessSkin('owner', book => save(book, first, doc)));
    await a.detachRecords('owner');
    await a.bindRecords('owner', null);
    await assert.rejects(a.accessSkin('owner'));
    assert.deepEqual(rows.get(skinKey), future);
    const broken = await device('unreadable');
    const key = skinPrefix('owner') + skinKey;
    await broken.recordStorage.setItem(key, '{broken');
    await assert.rejects(broken.accessSkin('owner', book => save(book, undefined, doc)));
    await sync(broken);
    assert.equal(await broken.recordStorage.getItem(key), '{broken');
  } finally { hooks.deregister(); }
});

test('two device stores converge after migration, offline edits, deletion, and switching accounts', async () => {
  // Each replica uses its own disk, as on two separate phones. Run the production exchange loop.
  const hooks = memoryDevices();
  try {
    const device = (name: string) => import('./storage.ts?device=' + name) as Promise<typeof import('./storage.ts')>;
    const a = await device('a'), b = await device('b');
    const day = '2026-11-30';
    const write = (d: typeof a, content: string) => d.recordStorage.setItem(diaryKey, JSON.stringify({[day]:{date:day,content}}));
    const read = async (d: typeof a) => JSON.parse(await d.recordStorage.getItem(diaryKey) ?? '{}')[day];
    await write(a,'기존 기록');
    await a.bindRecords('owner','owner');
    await b.bindRecords('owner','owner');
    const rows = new Map();
    type Exchange = Parameters<typeof a.exchangeRecords>[1];
    const exchange: Exchange = async (known,patch) => {
      for (const c of patch) {
        const rev = rows.get(c.key)?.revision ?? 0;
        if (c.revision === rev) rows.set(c.key,{record_key:c.key,revision:rev+1,payload:c.value});
      }
      return [...rows.values()].filter(r => known[r.record_key] !== r.revision);
    };
    const sync = async (d: typeof a) => { while(await d.exchangeRecords('owner',exchange)) { /* drain */ } };
    await sync(a);
    await sync(b);
    assert.equal((await read(b)).content,'기존 기록');
    await write(a,'휴대폰 편집');
    await write(b,'태블릿 편집');
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual(await read(a), await read(b));
    assert.deepEqual((await read(a)).otherTexts,['휴대폰 편집']);
    await a.recordStorage.removeItem(diaryKey);
    await sync(a);
    await sync(b);
    assert.equal(await read(b),undefined);
    const old = '  이전 메모\r\n'.repeat(3000);
    const sat = '2026-12-05', later = '2026-12-12';
    const memoRow = weeklyMemoKey + '/' + sat;
    const memos = async (d: typeof a) => JSON.parse(await d.recordStorage.getItem(weeklyMemoKey) ?? '{}');
    const writeMemos = (d: typeof a, map: object) => d.recordStorage.setItem(weeklyMemoKey, JSON.stringify(map));
    await a.recordStorage.setItem(mistakeMemoKey, JSON.stringify(old));
    await sync(a);
    await sync(b);
    assert.deepEqual(await memos(b), {});
    const first = { content: '첫 주' }, second = { content: '둘째 주' };
    await writeMemos(a, { [sat]: first });
    await writeMemos(b, { [later]: second });
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual(await memos(a), { [sat]: first, [later]: second });
    assert.deepEqual(await memos(a), await memos(b));
    assert.equal(rows.get(mistakeMemoKey).revision, 1);
    // An upgrade must pull an unknown cached row even with an empty local store.
    const fresh = await device('memo-upgrade');
    await fresh.recordStorage.setItem('account-sync/base/owner/' + memoRow, JSON.stringify(rows.get(memoRow)));
    await fresh.bindRecords('owner', 'owner');
    await sync(fresh);
    assert.deepEqual(await memos(fresh), await memos(a));
    assert.equal(rows.get(memoRow).revision, 1);
    await writeMemos(a, { [sat]: { content: '폰' }, [later]: second });
    await writeMemos(b, { [sat]: { content: '태블릿' }, [later]: second });
    // A legacy client continues to write the global string while both new clients edit one week.
    rows.set(mistakeMemoKey, { record_key: mistakeMemoKey, revision: 2, payload: '구버전 새 내용' });
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual(await memos(a), await memos(b));
    assert.deepEqual(await memos(a), { [sat]: { content: '태블릿', otherTexts: ['폰'] }, [later]: second });
    assert.equal(rows.get(mistakeMemoKey).payload, '구버전 새 내용');
    assert.deepEqual(rows.get(legacyMemoCopiesKey).payload, [old]);
    assert.equal(await b.recordStorage.getItem(legacyMemoCopiesKey), JSON.stringify([old]));
    // An acknowledged but missing map is fetched again. Clearing one field is explicit.
    await fresh.recordStorage.removeItem(weeklyMemoKey);
    await sync(fresh);
    assert.deepEqual(await memos(fresh), await memos(a));
    assert.equal(await fresh.recordStorage.getItem(legacyMemoCopiesKey), JSON.stringify([old]));
    await writeMemos(a, { ...await memos(a), [later]: { content: '' } });
    await sync(a);
    await sync(b);
    assert.deepEqual((await memos(b))[later], { content: '' });
    assert.deepEqual((await memos(b))[sat].otherTexts, ['폰']);
    await fresh.detachRecords('owner');
    await fresh.bindRecords('other', null);
    assert.deepEqual(await memos(fresh), {});
    assert.equal(await fresh.recordStorage.getItem(mistakeMemoKey), null);
    assert.equal(await fresh.recordStorage.getItem(legacyMemoCopiesKey), null);

    // Several long diary days exceed the size of a single Android SQLite cursor row.
    const days = Object.fromEntries(Array.from({length:25},(_,i) => {
      const date = '2026-11-' + String(i+1).padStart(2,'0');
      return [date,{date,content:'긴 기록'.repeat(12_000)}];
    }));
    const large = JSON.stringify(days);
    await a.recordStorage.setItem(diaryKey,large);
    await sync(a);
    await sync(b);
    assert.deepEqual(JSON.parse(await b.recordStorage.getItem(diaryKey) ?? '{}'),days);

    // An older build saw the row, but did not understand the domain. Its cached
    // revision must trigger a pull on upgrade, even if the first local map is empty.
    const remote = { original: '속상했다', rewrite: '다음 기회가 있어' };
    const rowKey = rewriteKey + '/' + day;
    const row = { record_key: rowKey, revision: 1, payload: { date: day, ...remote } };
    rows.set(rowKey, row);
    const upgraded = await device('upgrade');
    await upgraded.recordStorage.setItem('account-sync/base/owner/' + rowKey, JSON.stringify(row));
    await upgraded.bindRecords('owner', 'owner');
    const rewrites = async (d: typeof a) => JSON.parse(await d.recordStorage.getItem(rewriteKey) ?? '{}');
    await sync(upgraded);
    assert.deepEqual((await rewrites(upgraded))[day], row.payload);
    assert.equal(rows.get(rowKey).revision, 1);
    await sync(a);
    await sync(b);
    const phone = { original: '휴대폰 원문', rewrite: '휴대폰 한 줄' };
    const tablet = { original: '태블릿 원문', rewrite: '태블릿 한 줄' };
    const past = '2026-11-21';
    await a.recordStorage.setItem(rewriteKey, JSON.stringify({ [day]: phone, [past]: remote }));
    await b.recordStorage.setItem(rewriteKey, JSON.stringify({ [day]: tablet }));
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual(await rewrites(a), await rewrites(b));
    assert.deepEqual((await rewrites(b))[day].otherVersions, [phone]);
    assert.equal((await rewrites(a))[day].rewrite, tablet.rewrite);
    assert.deepEqual((await rewrites(b))[past], remote);
    await b.recordStorage.setItem(rewriteKey, JSON.stringify({ [past]: remote }));
    await sync(b);
    await sync(a);
    assert.deepEqual(await rewrites(a), { [past]: remote });
    await write(a,'오프라인 기록');
    await a.detachRecords('owner');
    await a.bindRecords('someone-else',null);
    assert.equal(await read(a),undefined);
    assert.deepEqual(await rewrites(a), {});
    await a.detachRecords('someone-else');
    await a.bindRecords('owner',null);
    assert.equal((await read(a)).content,'오프라인 기록');
    assert.deepEqual(await rewrites(a), { [past]: remote });
    await sync(a);
    await sync(b);
    assert.equal((await read(b)).content,'오프라인 기록');
    // A new build has applied the base. An offline deletion still wins after restart.
    await a.recordStorage.setItem(rewriteKey, '{}');
    await a.detachRecords('owner');
    await a.bindRecords('owner',null);
    await sync(a);
    await sync(b);
    assert.equal(rows.get(rewriteKey + '/' + past).payload, null);
    assert.deepEqual(await rewrites(b), {});

    // Two phones add independently to an empty day, then one deletes while
    // the other edits a sibling. Drain the real revision/retry loop each time.
    const writeDay = (d: typeof a, item: object) => d.recordStorage.setItem(rewriteKey, JSON.stringify({ [day]: item }));
    const firstLine = { date: day, id: 'phone', ...phone, createdAt: day, updatedAt: day };
    const secondLine = { date: day, id: 'tablet', ...tablet, createdAt: day + 'T12:00:00Z', updatedAt: day };
    await writeDay(a, firstLine);
    await writeDay(b, secondLine);
    await sync(a);
    await sync(b);
    await sync(a);
    const both = { ...firstLine, more: [secondLine] };
    assert.deepEqual((await rewrites(a))[day], both);
    assert.deepEqual(await rewrites(a), await rewrites(b));

    // An older binary drops unknown fields from the mirror but retains the
    // applied base revision. On restart, pull before an unconditional overwrite.
    const oldEdit = { date: day, ...phone, rewrite: '구버전 수정', createdAt: day, updatedAt: day };
    await writeDay(a, oldEdit);
    await a.detachRecords('owner');
    await a.bindRecords('owner', null);
    await sync(a);
    await sync(b);
    assert.deepEqual((await rewrites(b))[day], { ...both, rewrite: oldEdit.rewrite });
    assert.deepEqual(await rewrites(a), await rewrites(b));

    const edited = { ...secondLine, rewrite: '새 글' };
    await writeDay(a, { ...secondLine, deletedIds: [firstLine.id] });
    await writeDay(b, { ...firstLine, rewrite: oldEdit.rewrite, more: [edited] });
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual((await rewrites(a))[day], { ...edited, deletedIds: [firstLine.id] });
    assert.deepEqual(await rewrites(a), await rewrites(b));

    const before = (await rewrites(a))[day];
    const earlier = { text: '산책', updatedAt: day + 'T13:00:00Z' };
    const newer = { text: '따뜻한 물', updatedAt: day + 'T14:00:00Z' };
    await writeDay(a, { ...before, happiness: newer });
    await writeDay(b, { ...before, happiness: earlier });
    await sync(a);
    await sync(b);
    await sync(a);
    assert.deepEqual((await rewrites(b))[day], { ...before, happiness: newer });
    assert.deepEqual(await rewrites(a), await rewrites(b));

    const oldClient = { ...before, rewrite: '기준을 모르는 버전의 수정' };
    await writeDay(a, oldClient);
    await a.detachRecords('owner');
    await a.bindRecords('owner', null);
    await sync(a);
    await sync(b);
    assert.deepEqual((await rewrites(b))[day], { ...oldClient, happiness: newer });
    const cleared = { text: '', updatedAt: day + 'T15:00:00Z' };
    await writeDay(a, { ...oldClient, happiness: cleared });
    await writeDay(b, { ...oldClient, happiness: newer, rewrite: '고친 글' });
    await sync(b);
    await sync(a);
    await sync(b);
    assert.deepEqual((await rewrites(a))[day], { ...oldClient, happiness: cleared, rewrite: '고친 글' });
    assert.deepEqual(await rewrites(a), await rewrites(b));

    const only = { date: past, deletedIds: [], happiness: newer };
    await a.recordStorage.setItem(rewriteKey, JSON.stringify({ ...await rewrites(a), [past]: only }));
    await sync(a);
    await sync(b);
    assert.deepEqual((await rewrites(b))[past], only);
    await writeDay(b, (await rewrites(b))[day]); // Old build omits the line-only date.
    await sync(b);
    assert.deepEqual((await rewrites(b))[past], only);
  } finally { hooks.deregister(); }
});

test('corrupt shadow/base JSON and missing record chunks never block bindRecords, and reloadWidgetRecord reloads focus rest', async () => {
  const backing = new Map<string, string>();
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + '?corrupt-test=1' };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const source = `
      const data = globalThis.__dayframeCorruptTestStore;
      export default {
        getAllKeys: async () => [...data.keys()],
        multiGet: async keys => keys.map(k => [k, data.get(k) ?? null]),
        multiSet: async pairs => pairs.forEach(([k,v]) => data.set(k,v)),
        multiRemove: async keys => keys.forEach(k => data.delete(k)),
        getItem: async k => data.get(k) ?? null,
        setItem: async (k,v) => { data.set(k,v); },
        removeItem: async k => { data.delete(k); }
      };
    `;
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) + '#corrupt' };
  } });
  (globalThis as Record<string, unknown>).__dayframeCorruptTestStore = backing;
  try {
    // Seed corrupt shadow entry, corrupt base row, and a chunked record missing part 1.
    backing.set('account-sync/local/user-corrupt/dayframe-ai-review-v1', '{broken-json');
    backing.set('account-sync/base/user-corrupt/dayframe-ai-review-v1', '{broken-base-row');
    backing.set('account-sync/local/user-corrupt/' + diaryKey, '~dayframe-record-parts:2');
    backing.set('record-parts/account-sync/local/user-corrupt/' + diaryKey + '/0', '"part-only"');

    const storage = await loadStorage('corrupt-test=1');
    // Must not throw or lock the user out of sign-in.
    await storage.bindRecords('user-corrupt', null);

    // Simulate widget runtime updating both focus-session-mod and focus-rest directly on disk.
    const seenMod: (string | null)[] = [];
    const seenRest: (string | null)[] = [];
    storage.onRecordChange('dayframe-focus-session-mod', (raw) => seenMod.push(raw));
    storage.onRecordChange('dayframe-focus-rest-v1', (raw) => seenRest.push(raw));

    backing.set('dayframe-focus-session-mod', JSON.stringify({ id: 's1', pausedAt: null, pausedMs: 0, extraSeconds: 300 }));
    backing.set('dayframe-focus-rest-v1', JSON.stringify({ endsAt: 9999999999999, seconds: 300, long: false }));
    await storage.reloadWidgetRecord('user-corrupt');

    assert.equal(seenMod.length, 1);
    assert.equal(seenRest.length, 1);
    assert.ok(seenRest[0]?.includes('"seconds":300'));
  } finally {
    delete (globalThis as Record<string, unknown>).__dayframeCorruptTestStore;
    hooks.deregister();
  }
});

test('unreadable records · a missing part or corrupt row sends no deletion, keeps a copy and is restored after an edit and restart', async () => {
  const hooks = memoryDevices();
  try {
    type Phone = typeof import('./storage.ts');
    type Row = { record_key: string; revision: number; payload: Json };
    const rows = new Map<string, Row>();
    const sent: { key: string; value: Json }[] = [];
    const sync = async (phone: Phone) => {
      for (let i = 0; i < 8; i++) {
        if (!await phone.exchangeRecords('owner', async (known, changes) => {
          for (const { key, revision, value } of changes) {
            sent.push({ key, value });
            if ((rows.get(key)?.revision ?? 0) === revision) rows.set(key, { record_key: key, revision: revision + 1, payload: value });
          }
          return [...rows.values()].filter(row => known[row.record_key] !== row.revision).slice(0, 48);
        })) return;
      }
      assert.fail('record exchange did not settle');
    };
    const metaKey = 'dayframe-habit-meta-v1';
    const day = (date: string, content: string) => ({ date, content });
    // The first day is long enough to be stored in several parts.
    const days = { '2026-12-01': day('2026-12-01', '긴 기록 '.repeat(40_000)), '2026-12-02': day('2026-12-02', '둘째 날') };
    const meta = { h1: { color: 'red' } };
    const first = await loadStorage('device=unreadable-records');
    await first.recordStorage.setItem(diaryKey, JSON.stringify(days));
    await first.recordStorage.setItem(metaKey, JSON.stringify(meta));
    await first.bindRecords('owner', 'owner');
    await sync(first);
    assert.deepEqual(rows.get(diaryKey + '/2026-12-02')?.payload, days['2026-12-02']);

    const { recordDisk: disk } = await import('./disk.ts?device=unreadable-records&probe=1');
    const keys = await disk.getAllKeys();
    assert.ok(keys.includes('record-parts/' + diaryKey + '/1'));
    await disk.removeItem('record-parts/' + diaryKey + '/1');
    await disk.setItem(metaKey, '{"h1":');

    // Offline, every start finds the same missing part again. One copy is enough.
    const quarantined = async () => (await disk.getAllKeys()).filter(key => key.startsWith('account-sync/quarantine/owner/'));
    for (let i = 0; i < 3; i++) {
      await (await loadStorage('device=unreadable-records&offline=' + i)).bindRecords('owner', 'owner');
      assert.equal((await quarantined()).length, 1);
      await new Promise(resolve => setTimeout(resolve, 2));
    }

    // The diary screen shows nothing and she writes a new day before any sync. Then the app is killed.
    const second = await loadStorage('device=unreadable-records&restart=1');
    await second.bindRecords('owner', 'owner');
    assert.equal(await second.recordStorage.getItem(diaryKey), null);
    await assert.rejects(second.recordStorage.getWhole(diaryKey), DamagedRecord);
    const added = day('2026-12-03', '새 기록');
    await second.recordStorage.setItem(diaryKey, JSON.stringify({ '2026-12-03': added }));
    // The row reads well again, but it holds only what was written since.
    await assert.rejects(second.recordStorage.getWhole(diaryKey), DamagedRecord);

    sent.length = 0;
    const third = await loadStorage('device=unreadable-records&restart=2');
    await third.bindRecords('owner', 'owner');
    await sync(third);
    assert.deepEqual(sent, [{ key: diaryKey + '/2026-12-03', value: added }]);
    assert.deepEqual(JSON.parse(await third.recordStorage.getItem(diaryKey) ?? '{}'), { ...days, '2026-12-03': added });
    assert.equal(await third.recordStorage.getWhole(diaryKey), await third.recordStorage.getItem(diaryKey));
    assert.deepEqual(JSON.parse(await third.recordStorage.getItem(metaKey) ?? '{}'), meta);
    assert.deepEqual(rows.get(diaryKey + '/2026-12-01')?.payload, days['2026-12-01']);
    assert.deepEqual(rows.get(metaKey)?.payload, meta);

    // A copy of each unreadable row is kept, and the mark is gone once the server copy is back.
    const copies = await quarantined();
    const copy = async (key: string) => disk.getItem(copies.find(k => k.startsWith('account-sync/quarantine/owner/' + key + '/'))!);
    assert.equal(copies.length, 2);
    assert.equal(await copy(metaKey), '{"h1":');
    assert.ok((await copy(diaryKey))?.startsWith('{"2026-12-01"'));
    assert.equal(await disk.getItem('account-sync/unreadable/owner'), null);

    // The same damage again adds nothing. A different text gets its own copy, and no copy is ever removed.
    for (const [i, broken] of ['{"h1":', '{"h2":'].entries()) {
      await disk.setItem(metaKey, broken);
      const later = await loadStorage('device=unreadable-records&later=' + i);
      await later.bindRecords('owner', 'owner');
      await sync(later);
      assert.equal((await quarantined()).length, 2 + i);
    }

    // A real clear is still sent.
    await third.recordStorage.removeItem(diaryKey);
    await sync(third);
    assert.equal(rows.get(diaryKey + '/2026-12-02')?.payload, null);
    assert.equal(rows.get(diaryKey + '/2026-12-03')?.payload, null);
  } finally { hooks.deregister(); }
});

test('saving a different rewrite offline cannot delete an unreadable day after restart', async () => {
  const hooks = memoryDevices();
  try {
    const date = '2026-12-21', key = rewriteKey + '/' + date, today = '2026-12-23';
    const now = '2026-12-23T11:00:00.000Z';
    const good = writeRewrite({}, date, 'cover', 'saved', now)[date];
    const row = { record_key: key, revision: 1, payload: good };
    const start = async (n: number) => {
      const phone = await loadStorage('device=rewrite-damage&run=' + n);
      await phone.bindRecords('owner', 'owner');
      return phone;
    };
    await (await start(1)).exchangeRecords('owner', async () => [row]);
    const disk = (await import('./disk.ts?device=rewrite-damage' as './disk.ts')).recordDisk;
    const broken = JSON.stringify({ [date]: { original: 7, rewrite: 'partial' } });
    await disk.setItem(rewriteKey, broken);
    const next = await start(2);
    const edited = writeRewrite(parseRewriteMap((await next.recordStorage.getItem(rewriteKey))!), today, 'draft', 'new', now);
    await next.recordStorage.setItem(rewriteKey, JSON.stringify(edited));
    const restarted = await start(3);
    await restarted.exchangeRecords('owner', async (known, changes) => {
      assert.deepEqual(changes.filter(c => c.key === key), []);
      assert.equal(known[key], undefined);
      return [row];
    });
    assert.deepEqual(parseRewriteMap((await disk.getItem(rewriteKey))!), { [date]: good, ...edited });
    const copy = (await disk.getAllKeys()).find((k: string) => k.startsWith('account-sync/quarantine/owner/' + rewriteKey));
    assert.ok(copy);
    assert.equal(await disk.getItem(copy), broken);
  } finally { hooks.deregister(); }
});

test('an unreadable weekly memo cannot authorize replacing a week the editor never saw', async () => {
  const hooks = memoryDevices();
  try {
    const date = '2026-12-26', key = weeklyMemoKey + '/' + date;
    const original = { record_key: key, revision: 1, payload: { content: 'saved' } };
    const phone = await loadStorage('device=week-damage');
    await phone.bindRecords('owner', 'owner');
    await phone.exchangeRecords('owner', async () => [original]);
    const disk = (await import('./disk.ts?device=week-damage' as './disk.ts')).recordDisk;
    const broken = '{"2026-12-26":{"content":"partial';
    await disk.setItem(weeklyMemoKey, broken);
    const next = await loadStorage('device=week-damage&restart');
    await next.bindRecords('owner', 'owner');
    await next.recordStorage.setItem(weeklyMemoKey, JSON.stringify({ [date]: { content: 'offline' } }));
    await next.exchangeRecords('owner', async (known, changes) => {
      assert.deepEqual(changes, []);
      assert.equal(known[key], undefined);
      return [original];
    });
    assert.deepEqual(JSON.parse((await disk.getItem(weeklyMemoKey))!), { [date]: { content: 'offline', otherTexts: ['saved'] } });
    const copy = (await disk.getAllKeys()).find((k: string) => k.startsWith('account-sync/quarantine/owner/' + weeklyMemoKey));
    assert.ok(copy);
    assert.equal(await disk.getItem(copy), broken);
  } finally { hooks.deregister(); }
});

test('an unreadable day beside a valid memo cannot authorize an unseen overwrite', async t => {
  const hooks = memoryDevices();
  t.after(() => hooks.deregister());
  for (const domain of [weeklyMemoKey, feedbackDomain]) await t.test(domain, async () => {
    const id = 'device=damaged-' + domain;
    const date = '2026-12-26', other = '2026-12-19', key = domain + '/' + date;
    const row = { record_key: key, revision: 1, payload: { content: 'saved' } };
    const diskKey = domain === feedbackDomain ? 'account-sync/local/owner/' + domain : domain;
    const phone = await loadStorage(id);
    await phone.bindRecords('owner', 'owner');
    await phone.exchangeRecords('owner', async () => [row]);
    const disk = (await import('./disk.ts?' + id) as typeof import('./disk.ts')).recordDisk;
    const broken = { content: 7, otherTexts: ['partial'] };
    const sibling = { content: 'another' };
    await disk.setItem(diskKey, JSON.stringify({ [date]: broken, [other]: sibling }));
    const next = await loadStorage(id + '&restart');
    await next.bindRecords('owner', 'owner');
    await next.recordStorage.setItem(domain, JSON.stringify({ [date]: { content: 'offline' }, [other]: sibling }));
    await next.exchangeRecords('owner', async (known, changes) => {
      // Revision zero can only create a missing day. It cannot replace the existing revision one.
      assert.deepEqual(changes.filter(c => c.key === key), [{ key, revision: 0, value: { content: 'offline' } }]);
      assert.equal(known[key], undefined);
      return [row];
    });
    assert.deepEqual(JSON.parse((await disk.getItem(diskKey))!), {
      [date]: { content: 'offline', otherTexts: ['saved'] }, [other]: sibling,
    });
    const copy = (await disk.getAllKeys()).find(k => k.startsWith('account-sync/quarantine/owner/' + domain));
    assert.ok(copy);
    assert.deepEqual(JSON.parse((await disk.getItem(copy))!), { [date]: broken });
  });
});

test('a successful quarantine for another record cannot stand in for a failed one after restart', async () => {
  const hooks = memoryDevices();
  try {
    const id = 'device=separate-recovery';
    const disk = (await import('./disk.ts?' + id) as typeof import('./disk.ts')).recordDisk;
    const broken = '{"2026-12-01":{"content":"partial';
    await disk.multiSet([[diaryKey, broken], [weeklyMemoKey, '{"week":'], ['simulate-disk-fault', diaryKey]]);
    const phone = await loadStorage(id);
    await phone.bindRecords('owner', 'owner');
    await Promise.all([
      assert.rejects(phone.recordStorage.setItem(diaryKey, '{}'), /disk refused/),
      phone.recordStorage.setItem(weeklyMemoKey, '{}'),
    ]);
    await disk.removeItem('simulate-disk-fault');
    const restarted = await loadStorage(id + '&restart');
    await restarted.bindRecords('owner', 'owner');
    await restarted.recordStorage.setItem(diaryKey, JSON.stringify({ '2026-12-02': { content: 'new' } }));
    const copy = (await disk.getAllKeys()).find(k => k.startsWith('account-sync/quarantine/owner/' + diaryKey));
    assert.ok(copy);
    assert.equal(await disk.getItem(copy), broken);
  } finally { hooks.deregister(); }
});

test('a failed quarantine cannot turn an offline edit of a damaged diary into deletions after restart', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'owner', id = 'device=quarantine-write', old = '2026-12-01', today = '2026-12-02';
    const key = diaryKey + '/' + old, day = { content: 'before' }, added = { content: 'new' };
    const row = { record_key: key, revision: 1, payload: day };
    const start = async (n: number) => {
      const phone = await loadStorage(id + '&run=' + n);
      await phone.bindRecords(owner, owner);
      return phone;
    };
    const disk = (await import('./disk.ts?' + id) as typeof import('./disk.ts')).recordDisk;
    await (await start(1)).exchangeRecords(owner, async () => [row]);
    const broken = '{"2026-12-01":{"content":"unfinished';
    await disk.setItem(diaryKey, broken);
    const phone = await start(2);
    await disk.setItem('simulate-disk-fault', 'copy');
    const changed = JSON.stringify({ [today]: added });
    await phone.recordStorage.setItem(diaryKey, changed).catch(() => {});
    await phone.retryFailedSaves(owner);
    const during = await disk.getItem(diaryKey);
    await disk.removeItem('simulate-disk-fault');
    await phone.retryFailedSaves(owner);
    const restarted = await start(3);
    const sent: Json[] = [];
    await restarted.exchangeRecords(owner, async (known, changes) => {
      for (const change of changes) if (change.key === key) sent.push(change.value);
      return known[key] ? [] : [row];
    });
    assert.deepEqual(sent, []);
    assert.equal(during, broken);
    assert.deepEqual(JSON.parse((await disk.getItem(diaryKey))!), { [old]: day, [today]: added });
    const copy = (await disk.getAllKeys()).find(k => k.startsWith('account-sync/quarantine/owner/' + diaryKey));
    assert.ok(copy);
    assert.equal(await disk.getItem(copy), broken);
  } finally { hooks.deregister(); }
});

test('workout · MCP recovery row is only mirrored, never applied, quarantined or uploaded', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'owner';
    const device = async (suffix: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=recovery' + suffix);
      await api.bindRecords(owner, owner);
      return api;
    };
    const phone = await device('');
    const a: Entry = { id: 'a', name: 'A', start: 0, end: 0, blocks: [[['X', [['', '1', 0, false]]]]] };
    const b = { ...a, id: 'b', name: 'B' };
    const previous = { version: 1, rows: [a, b] };
    await phone.exchangeRecords(owner, async () => [{ record_key: routinesKey, revision: 1, payload: previous }]);
    const edit = { ...a, name: 'Phone' };
    await phone.accessWorkouts(owner, book => saveEntry(book, edit, a));

    const key = 'dayframe-workout-previous-v1';
    const backup = { record_key: key, revision: 1, payload: { version: 1, revision: 1, previous } };
    const deleted = { id: b.id, deleted: true };
    const added = { ...a, id: 'c', name: 'C' };
    const remote = { version: 1, rows: [a, deleted, added] };
    const tab = 'dayframe-last-tab-v1';
    const pending = await phone.exchangeRecords(owner, async () => [
      backup, { record_key: routinesKey, revision: 2, payload: remote }, { record_key: tab, revision: 1, payload: 'workout' },
    ]);
    assert.equal(pending, true);
    const book = await phone.accessWorkouts(owner);
    assert.deepEqual([...book.keys()], [routinesKey]);
    assert.deepEqual(routines(book), [edit, added]);
    assert.equal((await phone.accessGrowth(owner)).size, 0);
    assert.equal((await phone.accessSkin(owner)).size, 0);
    assert.equal(await phone.recordStorage.getItem(tab), 'workout');
    assert.equal(await phone.recordStorage.getItem(key), null);
    assert.equal(await phone.recordStorage.getItem(workoutPrefix(owner) + key), null);
    assert.deepEqual(JSON.parse(await phone.recordStorage.getItem('account-sync/base/owner/' + key) ?? 'null'), backup);

    // A cold start reloads the opaque mirror, including its revision. Only
    // the merged routine page should be in the outgoing changes.
    await phone.detachRecords(owner);
    const restart = await device('&restart=1');
    const merged = { version: 1, rows: [edit, deleted, added] };
    assert.equal(await restart.exchangeRecords(owner, async (known, changes) => {
      assert.equal(known[key], backup.revision);
      assert.deepEqual(changes, [{ key: routinesKey, revision: 2, value: merged }]);
      return [{ record_key: routinesKey, revision: 3, payload: merged }];
    }), false);
    await restart.exchangeRecords(owner, async (known, changes) => {
      assert.equal(known[key], backup.revision);
      assert.deepEqual(changes, []);
      return [];
    });
  } finally { hooks.deregister(); }
});

test('workout · restart between keystroke and debounce, private history and tip recovery, offline conflicts and erase', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'paper', name = '해무리 접기', start = Date.UTC(2026, 8, 6);
    const month = monthKey(start);
    const slot = { name, block: 0, exercise: 0 };
    const plan: Entry = { id: 'sun', name: '빛의 고리', start: 0, end: 0, blocks: [[[name, [['3', '6', 30, false]]]]] };
    const d = openDraft(plan, true, [], start);
    const device = async (id: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=' + id);
      await api.bindRecords(owner, owner);
      await api.accessWorkouts(owner);
      return api;
    };
    const phone = await device('paper');
    const server = new Map();
    async function sync(api: typeof phone) {
      for (let n = 0; n < 8; n++) {
        const more = await api.exchangeRecords(owner, async (known, changes) => {
          assert.ok(!(liveKey in known));
          for (const c of changes) {
            assert.ok([routinesKey, month].includes(c.key));
            const revision = server.get(c.key)?.revision ?? 0;
            if (revision === c.revision) server.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
          }
          return [...server.values()].filter(v => v.revision !== known[v.record_key]);
        });
        if (!more) return;
      }
      assert.fail('workout exchange did not settle');
    }
    const journal = phone.workoutJournal(owner);
    await phone.accessWorkouts(owner, b => saveLive(b, d, undefined));
    let changes = 0;
    const stop = phone.onRecordChange(workoutPrefix(owner), () => changes++);
    await Promise.all(['해', '해가', '해가 떴다'].map(text =>
      journal.live({ session: d.id, lines: [[d.blocks[0][0].id, text]] })));
    await journal.tip(name, '가장자리만');
    stop();
    assert.equal(changes, 0);
    assert.deepEqual(liveOf(await phone.accessWorkouts(owner)), d);
    assert.deepEqual(exportWorkouts(await phone.accessWorkouts(owner)), {});
    await sync(phone);
    assert.equal(server.size, 0);
    // A new module shares only the persisted device contents. No blur,
    // lifecycle callback, timer or orderly sign-out ran before the restart.
    const restart = await device('paper&restart=1'), recovered = restart.workoutJournal(owner);
    const live = liveOf(await restart.accessWorkouts(owner))!;
    assert.equal(live.blocks[0][0].memo, '해가 떴다');
    assert.equal(await recovered.readTip(name), '가장자리만');
    assert.equal(await restart.recordStorage.getItem(writingPrefix(owner) + 'live'), null);
    const textKey = writingPrefix(owner) + 'live';
    const pending = (text: string) => recovered.live({ session: d.id, lines: [[d.blocks[0][0].id, text]] });
    await pending('노을');
    const firstSave = restart.accessWorkouts(owner, b => saveProgress(b, d)).then(() => {});
    const cleanup = recovered.checkpoint(firstSave);
    await pending('해가 떴다');
    await cleanup;
    assert.match((await restart.recordStorage.getItem(textKey))!, /해가 떴다/);
    await recovered.checkpoint(restart.accessWorkouts(owner, b => saveProgress(b, live)).then(() => {}));
    assert.equal(await restart.recordStorage.getItem(textKey), null);
    await restart.accessWorkouts(owner, b => finish(saveTip(b, name, '살짝만'), live, false, start + 1));
    await recovered.tip(name, null);
    await assert.rejects(recovered.live({ session: d.id, lines: [] }));
    await sync(restart);
    const other = await device('paper-tablet');
    await sync(other);
    const [log] = history(await other.accessWorkouts(owner));
    assert.equal(exerciseInfo(log.blocks[0][0][0]).memo, '해가 떴다');
    const draft = openDraft(log, false, []);
    const jot = (text: string) => recovered.history(draft, { session: log.id, lines: [[draft.blocks[0][0].id, text]] });
    await jot('동');
    await jot('동그란 해');
    await recovered.tip(name, '양 끝을 맞추기');
    const newer = await device('paper&restart=2'), again = newer.workoutJournal(owner);
    const edited = (await again.readHistory(log))!;
    assert.equal(edited.blocks[0][0].memo, '동그란 해');
    assert.equal(await again.readTip('해무리접기'), '양 끝을 맞추기');
    assert.equal(exerciseInfo(history(await newer.accessWorkouts(owner))[0].blocks[0][0][0]).memo, '해가 떴다');
    await newer.accessWorkouts(owner, b => saveTip(saveEntry(b, archive(edited, false, log.end), edited.source!),
      name, '양 끝을 맞추기', tipsOf(b).get('해무리접기')));
    await again.clearHistory(log.id);
    await again.tip(name, null);
    await other.accessWorkouts(owner, b => saveTip(saveEntry(b, setSessionMemo(log, slot, '은빛 고리'), log),
      name, '작은 빛부터', tipsOf(b).get('해무리접기')));
    await sync(other);
    await sync(newer);
    await sync(other);
    for (const device of [newer, other]) {
      const book = await device.accessWorkouts(owner);
      assert.deepEqual(history(book).map(item => exerciseInfo(item.blocks[0][0][0]).memo).sort(), ['동그란 해', '은빛 고리'].sort());
      assert.deepEqual(tipsOf(book).get('해무리접기')?.map(v => v.text).sort(), ['양 끝을 맞추기', '작은 빛부터'].sort());
      assert.equal(await device.workoutJournal(owner).readHistory(log), undefined);
      assert.equal(await device.workoutJournal(owner).readTip(name), undefined);
    }
    await again.tip(name, '사라질 초안');
    await again.history(edited, { session: log.id, lines: [[edited.blocks[0][0].id, '초안']] });
    await newer.detachRecords(owner);
    await newer.bindRecords('lantern', null);
    await newer.accessWorkouts('lantern');
    await assert.rejects(again.readTip(name));
    assert.equal(await newer.workoutJournal('lantern').readTip(name), undefined);
    await newer.eraseWorkouts(owner);
    for (const key of ['tip/해무리접기', 'row/' + log.id, 'lines/' + log.id]) {
      assert.equal(await newer.recordStorage.getItem(writingPrefix(owner) + key), null);
    }
  } finally { hooks.deregister(); }
});

test('workout · private drafts survive restart, independent devices, legacy round trip, erase and quarantine', async () => {
  const hooks = memoryDevices();
  try {
    const device = async (name: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=' + name);
      await api.bindRecords('owner', 'owner');
      return api;
    };
    const a = await device('gym'), b = await device('gym-tablet');
    const rows = new Map();
    async function drain(d: typeof a) {
      while (await d.exchangeRecords('owner', async (known, changes) => {
        assert.ok(!(liveKey in known));
        for (const c of changes) {
          assert.notEqual(c.key, liveKey);
          const revision = rows.get(c.key)?.revision ?? 0;
          if (revision === c.revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
        }
        return [...rows.values()].filter(v => v.revision !== known[v.record_key]).slice(0, 48);
      })) { /* drain */ }
    }
    const plan: Entry = { id: 'plan', name: '바다', start: 0, end: 0, blocks: [[['스쿼트', [['5', '4', 30, false]]]]] };
    const live = openDraft(plan, true, []);
    const draft = mark(live, live.blocks[0][0].sets[0].id, Date.now());
    await a.accessWorkouts('owner', book => saveLive(saveEntry(book, plan), draft, undefined));
    await drain(a);
    await drain(b);
    assert.equal(liveOf(await b.accessWorkouts('owner')), null);
    const other = openDraft(plan, true, []);
    await b.accessWorkouts('owner', book => saveLive(saveEntry(book, { ...plan, name: '산' }, plan), other, undefined));
    await a.detachRecords('owner');
    const restart = await device('gym&restart=1');
    assert.deepEqual(liveOf(await restart.accessWorkouts('owner')), draft);
    await restart.accessWorkouts('owner', book => finish(book, draft, true, Date.now()));
    await drain(b);
    await drain(restart);
    await drain(b);
    const synced = await b.accessWorkouts('owner');
    assert.deepEqual(liveOf(synced), other);
    assert.equal(history(synced).length, 1);
    assert.deepEqual(routines(synced).map(x => x.name), ['산']);
    const old = await device('old-gym&legacy=1');
    const before = structuredClone(rows);
    await drain(old);
    await old.recordStorage.setItem(diaryKey, JSON.stringify({ '2026-12-13': { content: '소풍' } }));
    await drain(old);
    for (const [key, value] of before) assert.deepEqual(rows.get(key), value);
    await old.detachRecords('owner');
    const upgrade = await device('old-gym');
    await drain(upgrade);
    assert.deepEqual(history(await upgrade.accessWorkouts('owner')), history(synced));
    await b.detachRecords('owner');
    await b.bindRecords('second', null);
    assert.equal(liveOf(await b.accessWorkouts('second')), null);
    await assert.rejects(b.accessWorkouts('owner'));
    await b.eraseWorkouts('owner');
    assert.equal(await b.recordStorage.getItem(workoutPrefix('owner') + liveKey), null);
    rows.set(routinesKey, { record_key: routinesKey, revision: 99, payload: { version: 2 } });
    await drain(upgrade);
    await assert.rejects(upgrade.accessWorkouts('owner'));
    await upgrade.detachRecords('owner');
    await upgrade.bindRecords('owner', null);
    await assert.rejects(upgrade.accessWorkouts('owner'));
    const broken = await device('broken-gym');
    const key = workoutPrefix('owner') + liveKey;
    await broken.recordStorage.setItem(key, '{');
    await assert.rejects(broken.accessWorkouts('owner', book => saveLive(book, live, undefined)));
    assert.equal(await broken.recordStorage.getItem(key), '{');
  } finally { hooks.deregister(); }
});

test('program · regular sessions and their metadata are durable in one batch through a failed write or lost reply', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'synth', start = Date.UTC(2026, 0, 1);
    const device = 'duet';
    const phone = await loadStorage('device=' + device);
    const { recordDisk }: typeof import('./disk.ts') = await import('./disk.ts?device=' + device);
    await phone.bindRecords(owner, owner);
    const draft = openDraft(null, true, [], start);
    const set = { ...lift(), done: true, reps: '7', kg: '2' };
    draft.blocks = [[{ name: '별 잇기', id: 'ex', sets: [set], memo: '도착' }]];
    const live: ProgramDraft = { draft, version: 1, date: '2026-01-01', exercises: [{
      id: 'ex', groups: [{ id: 'x', kind: 'backoff', reps: 7, sets: 1, targetRpe: 6.5 }],
      sets: [{ id: set.id, groupId: 'x', actualRpe: 7.5 }],
    }] };
    const active = await phone.accessWorkoutPair(owner, pair => saveRegularDraft(pair, live));
    assert.deepEqual(regularDraft(active), live);
    const backup = exportPrograms(active.programs);
    assert.deepEqual(regularDraft(restoreProgramBackup({ programs: new Map(), workouts: new Map() }, backup)), live);
    const changed = structuredClone(draft);
    changed.blocks[0][0].sets[0].kg = '3';
    assert.throws(() => regularDraft({ ...active, workouts: saveLive(active.workouts, changed, draft.id) }), /changed/);
    assert.equal(programDraft(active.programs)?.exercises[0].sets[0].actualRpe, 7.5);
    const multiSet = recordDisk.multiSet;
    for (const commit of [false, true]) {
      let calls = 0;
      recordDisk.multiSet = async (pairs: [string, string][]) => {
        calls++;
        assert.deepEqual(pairs.map(([key]) => key).sort(), [
          workoutPrefix(owner) + liveKey, workoutPrefix(owner) + monthKey(start),
          programDiskPrefix(owner) + liveKey, programDiskPrefix(owner) + logKey(start, 0, true),
        ].sort());
        if (commit) await multiSet(pairs);
        throw new Error('interruption');
      };
      await assert.rejects(phone.accessWorkoutPair(owner, pair => finishRegular(pair, draft.id, false, start + 100)), /interruption/);
      recordDisk.multiSet = multiSet;
      assert.equal(calls, 1);
      const recovered = await phone.accessWorkoutPair(owner);
      if (!commit) {
        assert.deepEqual(regularDraft(recovered), live);
        assert.equal(history(recovered.workouts).length, 0);
        assert.equal(recovered.programs.size, 1);
      }
    }
    await phone.detachRecords(owner);
    const restart = await loadStorage('device=duet&restart=1');
    await restart.bindRecords(owner, owner);
    const after = await restart.accessWorkoutPair(owner);
    assert.equal(regularDraft(after), null);
    assert.equal(liveOf(after.workouts), null);
    const [log] = history(after.workouts);
    assert.deepEqual(log.blocks[0][0][1], [['2', '7', 90, true]]);
    assert.equal(extraFor(after.programs, log)!.blocks[0][0].sets[0].actualRpe, 7.5);
    assert.equal(regularDraft(restoreProgramBackup(after, backup)), null);
  } finally { hooks.deregister(); }
});

test('program · private restart, concurrent offline finishes, CAS, opaque downgrade, account switch and erase', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'constellation', date = '2026-02-01', start = Date.parse(date);
    const device = async (name: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=' + name);
      await api.bindRecords(owner, owner);
      return api;
    };
    const a = await device('north'), b = await device('south');
    const rows = new Map(), batches: string[][] = [];
    const exchange: Parameters<typeof a.exchangeRecords>[1] = async (known, changes) => {
      assert.ok(!(liveKey in known));
      if (changes.length) batches.push(changes.map(c => c.key));
      for (const c of changes) {
        assert.notEqual(c.key, liveKey);
        if (c.key.startsWith('dayframe-wp-')) assert.equal(typeof c.value, 'string');
        const revision = rows.get(c.key)?.revision ?? 0;
        if (c.revision === revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
      }
      return [...rows.values()].filter(v => v.revision !== known[v.record_key]).slice(0, 48);
    };
    async function drain(d: typeof a) {
      for (let n = 0; n < 12; n++) if (!await d.exchangeRecords(owner, exchange)) return;
      assert.fail('program exchange did not settle');
    }
    const template: ProgramTemplate = { id: 'o', name: '달빛', version: 1, importedAt: start,
      days: Array.from({ length: 48 }, (_, i) => ({
        ...{ block: Math.floor(i / 16) + 1, week: Math.floor(i / 4) % 4 + 1, day: i % 4 + 1 } as DayRef, optional: false,
        items: [{ type: 'note', id: 'n' + i, text: '별'.repeat(1200) + i }],
      })),
    };
    const begin = (): ProgramDraft => {
      const draft = openDraft(null, true, [], start);
      const set = { ...lift(), done: true };
      draft.blocks = [[{ id: 'ex', name: '별 꿰기', memo: '동그랗게', sets: [set] }]];
      return { version: 1, draft, date, program: { id: 'o', day: { block: 1, week: 1, day: 1 }, expectedCursorId: 'cursor' },
        exercises: [{ id: 'ex', groups: [{ id: 'g', kind: 'work', sets: 1, reps: 2, targetRpe: 4 }],
          sets: [{ id: set.id, groupId: 'g', actualRpe: 3.5 }] }],
      };
    };
    const left = begin(), right = begin(), reading = { id: 'ready', date, sleep: 6 as const };
    await a.accessPrograms(owner, book => saveProgramDraft(addProgram(book, {
      template, readiness: [reading], maxima: [],
    }, 'cursor'), left));
    await drain(a);
    assert.ok(batches.findIndex(keys => keys.includes(templateKey('o'))) < batches.findIndex(keys => keys.includes(indexKey)));
    await drain(b);
    assert.equal(programDraft(await b.accessPrograms(owner)), null);
    await a.detachRecords(owner);
    const restart = await device('north&restart=1');
    assert.deepEqual(programDraft(await restart.accessPrograms(owner)), left);
    await b.accessPrograms(owner, book => saveProgramDraft(book, right));
    await restart.accessPrograms(owner, book => finishProgram(saveReadiness(book, { ...reading, sleep: 7 }, reading),
      left.draft.id, start + 100));
    await b.accessPrograms(owner, book => finishProgram(saveReadiness(book, { ...reading, stress: 2 }, reading),
      right.draft.id, start + 200));
    await drain(restart);
    await drain(b);
    await drain(restart);
    const synced = await restart.accessPrograms(owner);
    const select = createProgramHistorySelector();
    assert.equal(select(synced).length, 2);
    assert.equal(select(synced)[0].blocks[0][0].sets[0].actualRpe, 3.5);
    assert.equal(programIndex(synced).progress[0].next?.day, 2);
    assert.equal(programIndex(synced).otherProgress, undefined);
    assert.deepEqual(readinessOf(synced, date), [{ ...reading, sleep: 7, stress: 2 }]);
    assert.deepEqual(exportPrograms(synced), exportPrograms(await b.accessPrograms(owner)));
    assert.ok(rows.has(logKey(start)));
    const legacy = await device('returning&noPrograms=1');
    const before = structuredClone(rows);
    await drain(legacy);
    assert.equal((await legacy.accessPrograms(owner)).size, 0);
    await legacy.recordStorage.setItem(diaryKey, JSON.stringify({ [date]: { content: '별' } }));
    await drain(legacy);
    for (const [key, row] of before) assert.deepEqual(rows.get(key), row);
    await legacy.detachRecords(owner);
    const upgrade = await device('returning');
    await drain(upgrade);
    assert.deepEqual(exportPrograms(await upgrade.accessPrograms(owner)), exportPrograms(synced));
    await upgrade.detachRecords(owner);
    await upgrade.bindRecords('second', null);
    await assert.rejects(upgrade.accessPrograms(owner, book => saveProgramDraft(book, left)));
    assert.equal((await upgrade.accessPrograms('second')).size, 0);
    await upgrade.eraseWorkouts(owner);
    assert.equal(await upgrade.recordStorage.getItem(programDiskPrefix(owner) + templateKey('o')), null);
    assert.equal(await upgrade.recordStorage.getItem('account-sync/base/' + owner + '/' + indexKey), null);
  } finally { hooks.deregister(); }
});

test('a second interrupted upload after an offline restart keeps one routine and the latest program value', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'owner';
    const boot = async (n: number) => {
      const device = await loadStorage('device=repeated-loss&run=' + n);
      await device.bindRecords(owner, owner);
      return device;
    };
    const rows = new Map<string, { record_key: string; revision: number; payload: Json }>();
    const sync = async (phone: Awaited<ReturnType<typeof boot>>, lose = false) => {
      for (let i = 0; i < 6; i++) if (!await phone.exchangeRecords(owner, async (known, changes) => {
        for (const { key, revision, value } of changes) {
          if ((rows.get(key)?.revision ?? 0) === revision) rows.set(key, { record_key: key, revision: revision + 1, payload: value });
        }
        if (lose && changes.length) throw Error('lost');
        return [...rows.values()].filter(row => known[row.record_key] !== row.revision);
      })) return;
      assert.fail('did not settle');
    };
    const plan = (name: string): Entry => ({ id: 'plan', name, start: 0, end: 0, blocks: [[['squat', [['5', '4', 30, false]]]]] });
    const max = (benchKg: number) => ({ id: 'max', date: '2026-12-01', benchKg });
    const first = await boot(1);
    await first.accessWorkouts(owner, book => saveEntry(book, plan('first')));
    await first.accessPrograms(owner, book => saveMax(book, max(30)));
    const next = await boot(2);
    await next.accessWorkouts(owner, book => saveEntry(book, plan('sent'), plan('first')));
    await next.accessPrograms(owner, book => saveMax(book, max(60), max(30)));
    await assert.rejects(sync(next, true), /lost/);
    const correct = await boot(3);
    await correct.accessWorkouts(owner, book => saveEntry(book, plan('latest'), plan('sent')));
    await correct.accessPrograms(owner, book => saveMax(book, max(55), max(60)));
    await sync(correct);
    assert.deepEqual([routines(await correct.accessWorkouts(owner)), maximaOf(await correct.accessPrograms(owner))],
      [[plan('latest')], [max(55)]]);
  } finally { hooks.deregister(); }
});

test('a later revision with the same values is a peer edit, even after an offline undo', async t => {
  const hooks = memoryDevices();
  t.after(() => hooks.deregister());
  for (const restart of [false, true]) await t.test(restart ? 'after restart' : 'while sending', async () => {
    const boot = async (name: string) => {
      const phone = await loadStorage('device=revision-' + restart + name);
      await phone.bindRecords('owner', 'owner');
      return phone;
    };
    type Phone = Awaited<ReturnType<typeof boot>>;
    const rows = new Map<string, { record_key: string; revision: number; payload: Json }>();
    const exchange: Parameters<Phone['exchangeRecords']>[1] = async (known, changes) => {
      for (const { key, revision, value } of changes) if ((rows.get(key)?.revision ?? 0) === revision) {
        rows.set(key, { record_key: key, revision: revision + 1, payload: value });
      }
      return [...rows.values()].filter(row => known[row.record_key] !== row.revision);
    };
    const plan = (n: number): Entry => ({ id: 'plan', name: String(n), start: 0, end: 0, blocks: [[['squat', [['5', '4', 30, false]]]]] });
    const max = (benchKg: number) => ({ id: 'max', date: '2026-12-01', benchKg });
    const write = async (phone: Phone, value: number, before?: number) => {
      await phone.accessWorkouts('owner', book => saveEntry(book, plan(value), before ? plan(before) : undefined));
      await phone.accessPrograms('owner', book => saveMax(book, max(value), before ? max(before) : undefined));
      await phone.accessPlanning('owner', book => changePlanning(book, { cutoffMinutes: value * 10 }));
    };
    let first = await boot('a');
    const peer = await boot('b');
    await write(first, 60);
    await first.exchangeRecords('owner', exchange);
    await peer.exchangeRecords('owner', exchange);
    await write(first, 50, 60);
    await write(peer, 40, 60);
    await peer.exchangeRecords('owner', exchange);
    await write(peer, 50, 40);
    await peer.exchangeRecords('owner', exchange);
    assert.deepEqual([...rows.values()].map(row => row.revision), [3, 3, 3]);
    if (restart) {
      first = await boot('a&restart');
      await write(first, 60, 50);
      await first.exchangeRecords('owner', exchange);
    } else await first.exchangeRecords('owner', async (known, changes) => {
      await write(first, 60, 50);
      return exchange(known, changes);
    });
    assert.deepEqual([
      routines(await first.accessWorkouts('owner')), maximaOf(await first.accessPrograms('owner')),
      planningSettings(await first.accessPlanning('owner')).cutoffMinutes,
    ], [[plan(50)], [max(50)], 500]);
  });
});

test('program · lost ACK, edit during exchange, future page isolation and resuming protected revisions', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'eclipse', date = '2026-01-04';
    const phone = await loadStorage('device=spark');
    await phone.bindRecords(owner, owner);
    const a = { id: 'a', date, benchKg: 1 }, b = { ...a, benchKg: 2 }, c = { ...a, benchKg: 3 };
    await phone.accessPrograms(owner, book => saveMax(book, a));
    let accepted: Json = null;
    await assert.rejects(phone.exchangeRecords(owner, async (_, changes) => {
      accepted = changes.find(change => change.key === maxKey)!.value;
      await phone.accessPrograms(owner, book => saveMax(book, b, a));
      throw new Error('lost');
    }));
    await phone.detachRecords(owner);
    const restart = await loadStorage('device=spark&restart=1');
    await restart.bindRecords(owner, owner);
    await restart.exchangeRecords(owner, async () => [{ record_key: maxKey, revision: 1, payload: accepted }]);
    assert.deepEqual(maximaOf(await restart.accessPrograms(owner)), [b]);
    const reading = { id: 'r', date, sleep: 4 as const };
    await restart.accessPrograms(owner, book => saveReadiness(book, reading));
    await restart.exchangeRecords(owner, async (_, changes) => {
      await restart.accessPrograms(owner, book => saveMax(book, c, b));
      return [
        { record_key: maxKey, revision: 2, payload: changes.find(row => row.key === maxKey)!.value },
        { record_key: readinessKey(date), revision: 2, payload: '{"version":9}' },
      ];
    });
    assert.deepEqual(maximaOf(await restart.accessPrograms(owner)), [c]);
    await assert.rejects(restart.accessPrograms(owner, book => saveReadiness(book, null, reading)));
    await restart.exchangeRecords(owner, async (known, changes) => {
      assert.equal(known[readinessKey(date)], 2);
      assert.ok(!changes.some(row => row.key === readinessKey(date)));
      return [
        { record_key: maxKey, revision: 3, payload: changes.find(row => row.key === maxKey)!.value },
        { record_key: readinessKey(date), revision: 3, payload: JSON.stringify({ version: 1, rows: [reading] }) },
      ];
    });
    const durable = await restart.accessPrograms(owner);
    assert.deepEqual(readinessOf(durable, date), [reading]);
    assert.equal(durable.get(readinessKey(date))?.pending, undefined);
    assert.equal(durable.get(maxKey)?.pending, undefined);
  } finally { hooks.deregister(); }
});

test('day recovery remains an opaque mirror with v1 calendar, habit and weekly memo data', async () => {
  const hooks = memoryDevices();
  try {
    const phone = await loadStorage('device=dayRecovery');
    await phone.bindRecords('owner', 'owner');
    const initial = [undefined, { revision: 1, payload: { h: { days: 'work' } } }, undefined];
    const { updates } = dayTransaction(initial, [], [{ source: 'work', target: 'rest' }]);
    const date = '2026-12-12';
    const memo = memoChange(date, { content: 'A' }, 'B');
    const rows = updates.map(u => ({ record_key: u.key, revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));
    await phone.exchangeRecords('owner', async () => [
      ...rows, { record_key: memo.key, revision: 2, payload: memo.value },
    ]);
    const [calendar, meta, history] = dayKeys;
    const get = async (key: string) => await phone.recordStorage.getItem(key) ?? 'null';
    assert.deepEqual(parseDayTypeState(await get(calendar)), rows[0].payload);
    assert.deepEqual(JSON.parse(await get(meta)), { h: { days: 'rest' } });
    assert.deepEqual(parseWeeklyMemos(await get(weeklyMemoKey))[date], { content: 'B', otherTexts: ['A'] });
    assert.equal(await phone.recordStorage.getItem(history), null);
    assert.equal(phone.recoveryRow('other', history), undefined);
    const undo = dayTransaction(phone.syncedRows('owner', dayKeys), [], 'undo');
    assert.deepEqual(undo.updates[1].value, initial[1]?.payload);
    await phone.exchangeRecords('owner', async (known, changes) => {
      assert.equal(known[history], 1);
      assert.deepEqual(changes, []);
      return [];
    });
    await phone.recordStorage.setItem(meta, '{}');
    assert.throws(() => phone.syncedRows('owner', dayKeys), /Unsynced/);
  } finally { hooks.deregister(); }
});

test('offline phone edits survive an assistant save, merge and restart without stale restoration', async () => {
  const hooks = memoryDevices();
  try {
    const device = async (suffix: string) => {
      const api: typeof import('./storage.ts') = await import('./storage.ts?device=offlineDays' + suffix);
      await api.bindRecords('owner', 'owner');
      return api;
    };
    const phone = await device('');
    const [calendar, meta] = dayKeys;
    const date = '2026-12-12';
    const memo = memoChange(date, { content: 'A' }, 'B');
    const row = { revision: 1, payload: { h: { days: 'work', priority: 1 } } };
    await phone.exchangeRecords('owner', async () => [
      { record_key: meta, ...row }, { record_key: memo.key, revision: 1, payload: { content: 'A' } },
    ]);
    const tx = dayTransaction([undefined, row, undefined], [], [{ source: 'work', target: 'rest' }]);
    await phone.recordStorage.setItem(weeklyMemoKey, JSON.stringify({ [date]: { content: 'C' } }));
    await phone.recordStorage.setItem(meta, JSON.stringify({ h: { days: 'work', priority: 2 } }));
    assert.throws(() => phone.syncedRows('owner', [memo.key]), /Unsynced/);
    assert.throws(() => phone.syncedRows('owner', dayKeys), /Unsynced/);
    await phone.exchangeRecords('owner', async () => [
      ...tx.updates.map(u => ({ record_key: u.key, revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) })),
      { record_key: memo.key, revision: 2, payload: memo.value },
    ]);
    // Simulate process death with no detach or outstanding UI state.
    const restart = await device('&restart=1');
    await restart.exchangeRecords('owner', async (known, changes) => {
      assert.equal(known[calendar], 1);
      assert.equal(known[dayKeys[2]], 1);
      assert.deepEqual(changes.find(c => c.key === meta)?.value, { h: { days: 'rest', priority: 2 } });
      const value = changes.find(c => c.key === memo.key)?.value as { content: string; otherTexts: string[] };
      assert.equal(value.content, 'C');
      assert.ok(value.otherTexts.includes('B'));
      assert.equal(changes.length, 2);
      return changes.map(c => ({ record_key: c.key, revision: c.revision + 1, payload: c.value }));
    });
    assert.deepEqual(dayTransaction(restart.syncedRows('owner', dayKeys), [], 'undo').updates[1].value,
      { h: { days: 'work', priority: 2 } });
  } finally { hooks.deregister(); }
});

test('MCP restore uses separate opaque slots and ignores malformed or consumed snapshots', async () => {
  const hooks = memoryDevices();
  try {
    const phone = await loadStorage('device=mcpRecovery');
    await phone.bindRecords('owner', 'owner');
    const tasks = 'dayframe-overdue-previous-v1';
    const log = 'dayframe-cleared-previous-v1';
    const id = '11111111-1111-4111-8111-111111111111';
    const item = { id, stamp: '2026-01-02', original: '2026-01-01' };
    const cleared = { version: 1, name: 'A', log_date: '2026-01-01', habit_id: id, future: true };
    await phone.exchangeRecords('owner', async () => [
      { record_key: tasks, revision: 3, payload: { version: 1, tasks: [item] } },
      { record_key: log, revision: 1, payload: cleared },
    ]);
    assert.equal(recoveryAction('overdue', phone.recoveryRow('owner', tasks))?.expected, 3);
    assert.equal(recoveryAction('cleared', phone.recoveryRow('owner', log))?.habit, id);
    for (const key of [tasks, log]) {
      assert.equal(await phone.recordStorage.getItem(key), null);
      assert.equal(phone.recoveryRow('other', key), undefined);
    }
    await phone.exchangeRecords('owner', async (known, changes) => {
      assert.deepEqual(changes, []);
      assert.equal(known[tasks], 3);
      return [{ record_key: tasks, revision: 4, payload: null }];
    });
    assert.equal(recoveryAction('overdue', phone.recoveryRow('owner', tasks)), undefined);
    for (const payload of [null, {}, 'A', { version: 1, tasks: [null] }, { ...cleared, version: 2 },
      { ...cleared, name: {} }, { version: 1, tasks: Array(5000).fill(item) }]) {
      for (const kind of ['overdue', 'cleared'] as const) assert.equal(recoveryAction(kind, { revision: 1, payload }), undefined);
    }
  } finally { hooks.deregister(); }
});

test('steps survive a lost reply, in-flight correction, two devices, opaque legacy cache, restart and erase', async () => {
  const hooks = memoryDevices();
  try {
    const owner = 'steps-owner';
    const device = async (name: string) => {
      const api = await loadStorage('device=' + name);
      await api.bindRecords(owner, owner);
      return api;
    };
    const a = await device('steps-a'), b = await device('steps-b');
    const server = new Map();
    const exchange: Parameters<typeof a.exchangeRecords>[1] = async (known, changes) => {
      assert.ok(changes.length <= 24);
      for (const { key, revision, value } of changes) {
        if (revision === (server.get(key)?.revision ?? 0)) server.set(key, { record_key: key, revision: revision + 1, payload: value });
      }
      return [...server.values()].filter(r => known[r.record_key] !== r.revision).slice(0, 48);
    };
    const sync = async (client: typeof a) => {
      for (let i = 0; i < 12; ++i) if (!await client.exchangeRecords(owner, exchange)) return;
      assert.fail('did not drain');
    };
    const habit = crypto.randomUUID(), step = crypto.randomUUID(), date = '2025-01-01';
    const edit = (client: typeof a, action: StepAction, when = date) =>
      client.accessSteps(owner, book => editStep(book, habit, when, action, crypto.randomUUID()).next);
    await sync(a);
    assert.equal([...server.keys()].filter(k => k === catalogKey).length, 0);
    await edit(a, { kind: 'add', step, title: 'A', name: 'Routine' });
    await sync(a);
    await sync(b);
    await edit(a, { kind: 'set', step, checked: true });
    await assert.rejects(a.exchangeRecords(owner, async (known, changes) => {
      await exchange(known, changes);
      await edit(a, { kind: 'set', step, checked: false });
      throw new Error('lost reply');
    }));
    await a.detachRecords(owner);
    const restart = await device('steps-a&restart=1');
    await edit(b, { kind: 'rename', step, title: 'B' });
    for (let i = 1; i <= 52; ++i) await edit(b, { kind: 'set', step, checked: true },
      new Date(Date.parse(date) + i * 86400000).toISOString().slice(0, 10));
    await sync(b);
    await sync(restart);
    await sync(b);
    const merged = await restart.accessSteps(owner);
    assert.equal(merged.size, 54);
    assert.deepEqual(viewSteps(merged, habit, date), [{ id: step, title: 'B', checked: false }]);
    assert.deepEqual(exportSteps(await b.accessSteps(owner)), exportSteps(merged));
    const legacy = await device('steps-old&legacy=1');
    const prior = structuredClone(server.get(catalogKey));
    await sync(legacy);
    assert.ok(await legacy.recordStorage.getItem('account-sync/base/' + owner + '/' + catalogKey));
    await legacy.recordStorage.setItem(diaryKey, JSON.stringify({ [date]: { content: 'legacy' } }));
    await sync(legacy);
    await legacy.detachRecords(owner);
    const upgraded = await device('steps-old');
    assert.equal((await upgraded.accessSteps(owner)).size, 0);
    await sync(upgraded);
    assert.deepEqual(exportSteps(await upgraded.accessSteps(owner)), exportSteps(merged));
    assert.deepEqual(server.get(catalogKey), prior);
    server.set(stepChecks(date), { record_key: stepChecks(date), revision: 99, payload: { v: 2 } });
    await sync(upgraded);
    await assert.rejects(edit(upgraded, { kind: 'set', step, checked: true }));
    await edit(upgraded, { kind: 'set', step, checked: false }, '2025-01-02');
    await upgraded.detachRecords(owner);
    await upgraded.bindRecords('other', null);
    assert.equal((await upgraded.accessSteps('other')).size, 0);
    await assert.rejects(upgraded.accessSteps(owner));
    await upgraded.eraseSteps(owner);
    assert.equal(await upgraded.recordStorage.getItem(stepPrefix(owner) + catalogKey), null);
    assert.equal(await upgraded.recordStorage.getItem('account-sync/base/' + owner + '/' + catalogKey), null);
  } finally { hooks.deregister(); }
});

test('step write failure publishes no phantom rows and re-reads an ambiguous commit before another edit', async () => {
  const hooks = memoryDevices();
  try {
    const store = await loadStorage('device=steps-fault');
    const owner = 'owner', habit = crypto.randomUUID(), step = crypto.randomUUID(), op = crypto.randomUUID();
    const date = '2026-12-21';
    await store.bindRecords(owner, owner);
    const save = () => store.accessSteps(owner, book => editStep(book, habit, date,
      { kind: 'add', step, name: 'routine', title: 'one' }, op).next);
    for (const fault of ['before', 'after']) {
      await store.recordStorage.setItem('simulate-step-write', fault);
      await assert.rejects(save());
      assert.equal(store.stepSnapshot(owner)?.size, 0);
      await store.recordStorage.removeItem('simulate-step-write');
      assert.equal((await store.accessSteps(owner)).size, fault === 'before' ? 0 : 1);
    }
    assert.deepEqual(viewSteps(await save(), habit, date), [{ id: step, title: 'one', checked: false }]);
    let calls = 0;
    const unsub = store.onRecordChange(stepPrefix(owner), () => calls++);
    unsub();
    const row = viewSteps(store.stepSnapshot(owner)!, habit, date)[0];
    const tap = checkboxIntent(undefined, row, date, () => crypto.randomUUID());
    const check = () => store.accessSteps(owner, book =>
      editStep(book, habit, date, { kind: 'set', step, checked: tap.checked }, tap.op).next);
    await store.recordStorage.setItem('simulate-step-write', 'after');
    await assert.rejects(check());
    assert.equal(checkboxIntent(tap, row, date, () => crypto.randomUUID()), tap);
    await store.recordStorage.removeItem('simulate-step-write');
    assert.ok(confirmedTap(await store.accessSteps(owner), habit, tap));
    const retried = await check();
    assert.ok(viewSteps(retried, habit, date)[0].checked);
    assert.deepEqual(Object.keys(retried.get(stepChecks(date))!.pending!.ops), [tap.op]);
    assert.equal(calls, 0);
  } finally { hooks.deregister(); }
});

test('invalid pending catalog stays quarantined across exchanges while independent pages still send', async () => {
  const hooks = memoryDevices();
  try {
    const store = await loadStorage('device=bad-step-text');
    const owner = 'owner', habit = crypto.randomUUID(), step = crypto.randomUUID(), date = '2026-12-21';
    const key = stepPrefix(owner) + catalogKey;
    const bad = JSON.stringify({ version: 1, revision: 0, pending: { v: 1, ops: {
      [crypto.randomUUID()]: { kind: 'add', step, habit, title: 'x\ud800', name: 'A', counter: 1, date },
    } } });
    await store.recordStorage.setItem(key, bad);
    await store.bindRecords(owner, owner);
    await store.accessSteps(owner);
    assert.ok(store.stepProtection(owner)?.has(catalogKey));
    const other = stepChecks(date);
    const pending = { v: 1 as const, ops: { [crypto.randomUUID()]: {
      kind: 'set' as const, step, checked: true, habit, date, counter: 1,
    } } };
    await store.accessSteps(owner, book => new Map(book).set(other, { revision: 0, pending }));
    for (let i = 0; i < 2; i++) {
      await store.exchangeRecords(owner, async (_, changes) => {
        assert.ok(changes.some(c => c.key === other));
        assert.ok(!changes.some(c => c.key === catalogKey));
        return [{ record_key: catalogKey, revision: 2, payload: { v: 1, ops: {} } }];
      });
    }
    assert.equal(await store.recordStorage.getItem(key), bad);
  } finally { hooks.deregister(); }
});

test('broken diary day · it is never sent, overwritten or taken for a deletion, and the server\'s text comes back', async () => {
  const hooks = memoryDevices();
  try {
    type Phone = typeof import('./storage.ts');
    type Row = { record_key: string; revision: number; payload: Json };
    const date = '2026-12-21', key = diaryKey + '/' + date, other = '2026-12-23';
    const good = { date, content: '서버에 있는 글' }, typed = { date, content: '새로 친 글' }, added = { date: other, content: '오늘 글' };
    const damaged = { content: 7 }, newer = { version: 9, blocks: ['다른 형식의 글'] };
    let device = 0;
    async function setup(server: Json, local: Json) {
      const id = 'broken-day-' + ++device;
      const rows = new Map<string, Row>([[key, { record_key: key, revision: 1, payload: server }]]);
      const sent: { key: string; value: Json }[] = [];
      let during: (() => void) | undefined;
      const sync = async (phone: Phone, once = false) => {
        for (let i = 0; i < 8; i++) {
          if (!await phone.exchangeRecords('owner', async (known, changes) => {
            for (const { key, revision, value } of changes) {
              sent.push({ key, value });
              if ((rows.get(key)?.revision ?? 0) === revision) rows.set(key, { record_key: key, revision: revision + 1, payload: value });
            }
            const page = [...rows.values()].filter(row => known[row.record_key] !== row.revision);
            during?.();
            during = undefined;
            return structuredClone(page);
          }) || once) return;
        }
        assert.fail('record exchange did not settle');
      };
      const { recordDisk: disk } = await import(`./disk.ts?device=${id}&probe=1`) as typeof import('./disk.ts');
      const start = async (n: number) => {
        const phone: Phone = await loadStorage(`device=${id}&start=${n}`);
        await phone.bindRecords('owner', 'owner');
        return phone;
      };
      await sync(await start(0));
      // The acknowledged row is as the server's, only this device's copy of the day broke.
      const name = (await disk.getAllKeys()).find(k => k.endsWith(diaryKey))!;
      await disk.setItem(name, JSON.stringify({ [date]: local }));
      sent.length = 0;
      const read = async (phone: Phone) => JSON.parse(await phone.recordStorage.getItem(diaryKey) ?? '{}') as Record<string, Json>;
      // As the diary store does: it can't show the broken day, so it leaves it out.
      const write = (phone: Phone, days: Record<string, Json>) => phone.recordStorage.setItem(diaryKey, JSON.stringify(days));
      const copies = async () => disk.multiGet((await disk.getAllKeys()).filter(k => k.startsWith('account-sync/quarantine/owner/' + diaryKey)));
      const kept = async () => (await copies()).map(([, raw]) => JSON.parse(raw!)[date] as Json);
      const fault = (what: 'all' | 'remove' | 'copy' | null) => what
        ? disk.setItem('simulate-disk-fault', what) : disk.removeItem('simulate-disk-fault');
      return { rows, sent, sync, start, read, write, copies, kept, fault, inFlight: (fn: () => void) => { during = fn; } };
    }

    for (const local of [damaged, newer, '글']) {
      const d = await setup(good, local);
      const phone = await d.start(1);
      await d.sync(phone);
      assert.deepEqual(d.sent, []);
      assert.deepEqual((await d.read(phone))[date], good);
      assert.deepEqual((await d.copies()).map(([, raw]) => JSON.parse(raw!)), [{ [date]: local }]);
    }
    // She writes on another day first, with or without a restart before the sync.
    for (const restart of [false, true]) {
      for (const [server, local] of [[good, damaged], [newer, newer]] as const) {
        const d = await setup(server, local);
        let phone = await d.start(1);
        await d.write(phone, { [other]: added });
        await d.write(phone, { [other]: added });
        assert.deepEqual((await d.read(phone))[date], local);
        if (restart) phone = await d.start(2);
        await d.sync(phone);
        assert.deepEqual(d.sent, [{ key: diaryKey + '/' + other, value: added }]);
        assert.deepEqual(d.rows.get(key), { record_key: key, revision: 1, payload: server });
        assert.deepEqual(await d.read(phone), { [date]: server, [other]: added });
        assert.equal((await d.copies()).length, server === local ? 0 : 1);
      }
    }
    // She writes on the broken day itself: both texts stay, and what was broken keeps a copy.
    for (const how of ['open', 'offline', 'restart', 'in flight', 'in flight, restart'] as const) {
      const d = await setup(good, damaged);
      let phone = await d.start(1);
      const type = () => d.write(phone, { [date]: typed });
      if (how === 'offline') await assert.rejects(phone.exchangeRecords('owner', async () => { throw new Error('offline'); }), /offline/);
      if (how.startsWith('in flight')) d.inFlight(() => void type());
      else await type();
      if (how === 'in flight, restart') await d.sync(phone, true);
      if (how.endsWith('restart')) phone = await d.start(2);
      await d.sync(phone);
      const both = { ...typed, otherTexts: [good.content] };
      assert.deepEqual(d.rows.get(key)?.payload, both, how);
      assert.deepEqual(await d.read(phone), { [date]: both }, how);
      assert.deepEqual((await d.copies()).map(([, raw]) => JSON.parse(raw!)), [{ [date]: damaged }], how);
      // From here it is an ordinary day again.
      await d.write(phone, { [date]: { ...both, content: '더 쓴 글' } });
      await d.sync(phone);
      assert.deepEqual(d.rows.get(key)?.payload, { ...both, content: '더 쓴 글' }, how);
    }
    // Typed and cleared again before the sync: not a deletion of the text she never saw.
    const cleared = await setup(good, damaged);
    const phone = await cleared.start(1);
    await cleared.write(phone, { [date]: typed });
    await cleared.write(phone, {});
    await cleared.sync(phone);
    assert.deepEqual(cleared.sent, []);
    assert.deepEqual(await cleared.read(phone), { [date]: good });
    // Broken on the server too: her words are saved, and nothing of the other shape is dropped.
    for (const [server, merged] of [[newer, { ...newer, ...typed }], [damaged, typed]] as const) {
      const d = await setup(server, server);
      const phone = await d.start(1);
      await d.write(phone, { [date]: typed });
      await d.sync(phone);
      assert.deepEqual(d.rows.get(key)?.payload, merged);
      assert.deepEqual((await d.read(phone))[date], merged);
    }
    // The disk refuses while she writes over the broken day. Nothing is sent as if she had seen the server's text.
    for (const what of ['all', 'remove', 'copy'] as const) {
      for (const how of ['restart', 'other account'] as const) {
        const d = await setup(good, damaged);
        let phone = await d.start(1);
        await d.fault(what);
        await assert.rejects(d.write(phone, { [date]: typed }), /disk refused/);
        await d.fault(null);
        await assert.rejects(phone.exchangeRecords('owner', async () => { throw new Error('offline'); }), /offline/);
        if (how === 'other account') {
          await phone.detachRecords('owner');
          await phone.bindRecords('other', null);
          await phone.detachRecords('other');
          await phone.bindRecords('owner', null);
        } else phone = await d.start(2);
        await d.sync(phone);
        assert.deepEqual(d.rows.get(key)?.payload, { ...typed, otherTexts: [good.content] }, what + ', ' + how);
        assert.deepEqual(await d.kept(), [damaged], what + ', ' + how);
      }
    }
    // The copy fails while the server's text replaces a broken day: it is still made before that text is saved.
    const refused = await setup(good, newer);
    const later = await refused.start(1);
    await refused.fault('copy');
    await assert.rejects(refused.sync(later), /disk refused/);
    await refused.fault(null);
    await refused.sync(later);
    assert.deepEqual((await refused.read(later))[date], good);
    assert.deepEqual(await refused.kept(), [newer]);
    // The server's row is the broken one: a copy of both sides stays, whatever the merge or the diary's next save drops.
    for (const server of [damaged, newer, '글', { content: ['글'] }]) {
      for (const edited of [false, true]) {
        const d = await setup(good, good);
        const phone = await d.start(1);
        if (edited) await d.write(phone, { [date]: typed });
        d.rows.set(key, { record_key: key, revision: 2, payload: server });
        await d.sync(phone);
        const kept = await d.kept();
        for (const side of [server, edited ? typed : good]) assert.ok(kept.some(copy => isDeepStrictEqual(copy, side)), JSON.stringify([server, edited]));
        // A row she can't see arrived in this session: writing on another day leaves it alone.
        if (!edited) {
          await d.write(phone, { [other]: added });
          await d.sync(phone);
          assert.deepEqual(d.rows.get(key)?.payload, server);
          assert.deepEqual((await d.read(phone))[date], server);
        }
      }
    }
    // A backup restored over a day that stays broken: the store hears of it, and the backup's part is kept.
    const backup = await setup(newer, newer);
    const restored = await backup.start(1);
    const day = { ...newer, otherTexts: ['백업에 있던 글'] };
    let told: string | null = null;
    const stop = restored.onRecordChange(diaryKey, raw => { told = raw; });
    await restored.restoreRecord('owner', diaryKey, await restored.recordStorage.getItem(diaryKey), JSON.stringify({ [other]: added, [date]: day }));
    stop();
    assert.deepEqual(JSON.parse(told!), { [date]: day, [other]: added });
    await backup.write(restored, { [other]: added });
    assert.deepEqual((await backup.read(restored))[date], day);
    // A day she really deletes is still deleted.
    const plain = await setup(good, good);
    const last = await plain.start(1);
    await plain.write(last, {});
    await plain.sync(last);
    assert.equal(plain.rows.get(key)?.payload, null);
  } finally { hooks.deregister(); }
});

test('a refused read after the account was bound answers with the bound row, so an edit cannot delete the rest', async () => {
  const hooks = memoryDevices();
  try {
    const days = JSON.stringify({ '2026-12-01': { lines: ['a'] }, '2026-12-02': { lines: ['b'] } });
    const first = await loadStorage('device=unread');
    await first.bindRecords('owner', 'owner');
    await first.recordStorage.setItem(diaryKey, days);
    const again = await loadStorage('device=unread&restart');
    await again.recordStorage.setItem('simulate-unreadable', diaryKey);
    await assert.rejects(again.recordStorage.getItem(diaryKey), /read refused/);
    await again.recordStorage.setItem('simulate-unreadable', '');
    await again.bindRecords('owner', 'owner');
    await again.recordStorage.setItem('simulate-unreadable', diaryKey);
    assert.equal(await again.recordStorage.getItem(diaryKey), days);
  } finally { hooks.deregister(); }
});

test('a save the disk refused is tried again without an exchange, so a restart offline keeps it', async () => {
  const hooks = memoryDevices();
  try {
    const days = JSON.stringify({ '2026-12-01': { lines: ['a'] } });
    const first = await loadStorage('device=refused');
    await first.bindRecords('owner', 'owner');
    await first.recordStorage.setItem('simulate-disk-fault', 'set');
    await assert.rejects(first.recordStorage.setItem(diaryKey, days), /disk refused/);
    await first.retryFailedSaves('owner');
    await first.recordStorage.setItem('simulate-disk-fault', '');
    await first.retryFailedSaves('other');
    const restart = async (name: string) => {
      const again = await loadStorage('device=refused&restart=' + name);
      await again.bindRecords('owner', 'owner');
      return again.recordStorage.getItem(diaryKey);
    };
    assert.notEqual(await restart('before'), days);
    await first.retryFailedSaves('owner');
    assert.equal(await restart('after'), days);
  } finally { hooks.deregister(); }
});

test('retrying a refused download keeps the revision with the writing across a stop', async t => {
  const hooks = memoryDevices();
  t.after(() => hooks.deregister());
  for (const edit of [false, true]) await t.test(edit ? 'save another date' : 'retry in background', async () => {
    const name = 'device=receive-failed-' + edit;
    const phone = await loadStorage(name);
    const date = '2026-12-23', other = '2026-12-24', key = diaryKey + '/' + date;
    const row = (revision: number) => ({ record_key: key, revision, payload: { date, content: 'version ' + revision } });
    await phone.bindRecords('owner', 'owner');
    await phone.exchangeRecords('owner', async () => [row(1)]);
    await phone.recordStorage.setItem('simulate-disk-fault', 'set');
    await assert.rejects(phone.exchangeRecords('owner', async () => [row(2)]), /disk refused/);
    await phone.recordStorage.removeItem('simulate-disk-fault');
    const extra = edit ? { [other]: { date: other, content: 'local' } } : {};
    if (edit) {
      const visible = JSON.parse((await phone.recordStorage.getItem(diaryKey))!);
      await phone.recordStorage.setItem(diaryKey, JSON.stringify({ ...visible, ...extra }));
    } else await phone.retryFailedSaves('owner');
    const next = await loadStorage(name + '&restart');
    await next.bindRecords('owner', 'owner');
    const submitted: string[] = [];
    await next.exchangeRecords('owner', async (_, changes) => {
      submitted.push(...changes.map(c => c.key));
      return [row(3)];
    });
    assert.deepEqual(JSON.parse((await next.recordStorage.getItem(diaryKey))!), { [date]: row(3).payload, ...extra });
    assert.deepEqual(submitted, edit ? [diaryKey + '/' + other] : []);
  });
});

test('a first task mark after opening the account adds to the existing priorities', async t => {
  const name = 'device=late-marks';
  const hooks = memoryDevices();
  const alias = registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@/features/sync/storage') return next(new URL('./storage.ts?' + name, import.meta.url).href, context);
    if (specifier === '@/lib/localStore') return next(new URL('../../lib/localStore.ts?marks', import.meta.url).href, context);
    if (specifier === './mit') return next('./mit.ts', context);
    return next(specifier, context);
  } });
  t.after(() => { alias.deregister(); hooks.deregister(); });
  const phone = await loadStorage(name);
  const date = '2026-12-23', key = 'dayframe-daily-focus-v1';
  const saved = { date, mitIds: ['one'], eveningIds: ['two'] };
  await phone.bindRecords('owner', 'owner');
  await phone.exchangeRecords('owner', async () => [{ record_key: key, revision: 1, payload: saved }]);
  const { toggleMitTask } = await import('../tasks/mitStore.ts');
  toggleMitTask(date, 'three');
  await phone.settleRecords();
  assert.deepEqual(JSON.parse((await phone.recordStorage.getItem(key))!), { ...saved, mitIds: ['one', 'three'] });
});

test('reloading stores after an import cannot roll back writing that is still waiting for disk', async t => {
  const name = 'device=reload-pending';
  const hooks = memoryDevices();
  const alias = registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@/features/sync/storage') return next(new URL('./storage.ts?' + name, import.meta.url).href, context);
    return next(specifier, context);
  } });
  t.after(() => { alias.deregister(); hooks.deregister(); });
  const phone = await loadStorage(name);
  const { createLocalStore, reloadAccountLocalStores } = await import('../../lib/localStore.ts');
  const store = createLocalStore<Record<string, { content: string }>>({
    key: diaryKey, initial: {}, parse: JSON.parse, accountScoped: true,
  });
  await phone.bindRecords('owner', 'owner');
  const day = '2026-12-23', next = '2026-12-24';
  await store.commit({ [day]: { content: 'old' } });
  await phone.recordStorage.setItem('simulate-disk-fault', 'set');
  store.set({ [day]: { content: 'edited' } });
  await phone.settleRecords();
  await reloadAccountLocalStores();
  await phone.recordStorage.setItem('simulate-disk-fault', '');
  store.set(map => ({ ...map, [next]: { content: 'next' } }));
  await phone.settleRecords();
  const restart = await loadStorage(name + '&restart');
  await restart.bindRecords('owner', 'owner');
  assert.deepEqual(JSON.parse((await restart.recordStorage.getItem(diaryKey))!),
    { [day]: { content: 'edited' }, [next]: { content: 'next' } });
});

test('an earlier successful save of the same text cannot acknowledge a failed undo behind it', async () => {
  const hooks = memoryDevices();
  try {
    const phone = await loadStorage('device=failed-undo');
    await phone.bindRecords('owner', 'owner');
    const before = JSON.stringify({ '2026-12-24': { content: 'keep' } });
    const write = (raw: string) => phone.recordStorage.setItem(diaryKey, raw);
    const fault = (mode: string) => phone.recordStorage.setItem('simulate-disk-fault', mode);
    // All three edits are made before the first write returns. The last alone fails.
    await Promise.all([write(before), write('{}'), fault('set'), assert.rejects(write(before), /disk refused/)]);
    assert.equal(phone.recordsAtRisk(), true);
    assert.deepEqual(await phone.saveRecordEdits('owner'), [[diaryKey, before]]);
    await fault('');
    await phone.retryFailedSaves('owner');
    const next = await loadStorage('device=failed-undo&restart');
    await next.bindRecords('owner', 'owner');
    assert.equal(await next.recordStorage.getItem(diaryKey), before);
    assert.equal(phone.recordsAtRisk(), false);
  } finally { hooks.deregister(); }
});

test('a reply that never came · what was written, undone or deleted since stands, and the text sent before is no other version', async () => {
  const hooks = memoryDevices();
  try {
    const phone = await loadStorage('device=lost-reply');
    await phone.bindRecords('owner', null);
    const rows = new Map<string, { record_key: string; revision: number; payload: Json }>();
    const sync = async (reply = true) => {
      for (let i = 0; i < 6; i++) if (!await phone.exchangeRecords('owner', async (known, changes) => {
        for (const { key, revision, value } of changes) {
          if ((rows.get(key)?.revision ?? 0) === revision) rows.set(key, { record_key: key, revision: revision + 1, payload: value });
        }
        if (!reply) throw new Error('lost');
        return [...rows.values()].filter(row => known[row.record_key] !== row.revision);
      })) return;
      assert.fail('did not settle');
    };
    const date = '2026-12-22', saturday = '2026-12-26', insightsKey = 'dayframe-insights-v1';
    const item = { id: 'a', kind: 'insight', text: 'x', createdAt: '2026-12-22T00:00:00.000Z' };
    const write = (day: string, week: string, items: object[]) => Promise.all([
      phone.recordStorage.setItem(diaryKey, JSON.stringify({ [date]: { date, content: day } })),
      phone.recordStorage.setItem(weeklyMemoKey, JSON.stringify({ [saturday]: { content: week } })),
      phone.recordStorage.setItem(insightsKey, JSON.stringify(items)),
    ]);
    const stored = () => [diaryKey + '/' + date, weeklyMemoKey + '/' + saturday, insightsKey].map(key => rows.get(key)?.payload);
    await write('A', 'A', []);
    await sync();
    await write('A B', 'A B', [item]);
    await assert.rejects(sync(false), /lost/);
    // Written on in the diary, the memo back as it was, the insight deleted.
    await write('A B C', 'A', []);
    await assert.rejects(sync(false), /lost/);
    await sync();
    assert.deepEqual(stored(), [{ date, content: 'A B C' }, { content: 'A' }, []]);
    assert.deepEqual(JSON.parse((await phone.recordStorage.getItem(diaryKey))!), { [date]: { date, content: 'A B C' } });
  } finally { hooks.deregister(); }
});

test('a restart after a lost reply keeps a diary correction, an undone week and a removed new day', async () => {
  const hooks = memoryDevices();
  try {
    const date = '2026-12-22', other = '2026-12-23', week = '2026-12-26';
    const rewrite = (text: string) => ({ date, id: 'entry', original: 'original', rewrite: text, createdAt: date, updatedAt: date });
    const rows = new Map<string, { record_key: string; revision: number; payload: Json }>();
    let phone = await loadStorage('device=lost-restart');
    await phone.bindRecords('owner', null);
    const sync = async (lose = false) => {
      for (let i = 0; i < 6; i++) if (!await phone.exchangeRecords('owner', async (known, changes) => {
        for (const { key, revision, value } of changes) {
          if ((rows.get(key)?.revision ?? 0) === revision) rows.set(key, { record_key: key, revision: revision + 1, payload: value });
        }
        if (lose) throw Error('lost');
        return [...rows.values()].filter(row => known[row.record_key] !== row.revision);
      })) return;
      assert.fail('did not settle');
    };
    const settings = (changed: boolean): Record<string, Json> => {
      const ids = changed ? ['two', 'one'] : ['one', 'two'];
      return {
        'dayframe-daily-focus-v1': { date, mitIds: changed ? [] : ['one'], eveningIds: [] },
        'dayframe-today-folded': { date, keys: changed ? ['list'] : [] },
        'dayframe-today-order-v1': ids,
        'dayframe-habit-order-v1': ids,
        'dayframe-task-links-v1': changed ? {} : { two: { kind: 'task', id: 'one' } },
        'dayframe-day-type-v1': { kinds: { [date]: changed ? 'rest' : 'work' }, auto: [], week: {}, custom: [] },
        [taskAppsKey]: changed ? {} : { one: { app: 'book' } },
        'dayframe-dismissed-completions-v1': changed ? ['one|' + date + 'T12:00:00Z'] : [],
        'dayframe-saved-filters-v1': [{ id: 'filter', name: 'tasks', icon: 'flag', query: '', quickFilters: ['p1'], includeCompleted: false, pinned: changed }],
        'dayframe-project-meta-v1': { list: { color: '#3b82f6', icon: 'list', pinned: changed } },
      };
    };
    const write = (content: string, memo: string, extra = false) => Promise.all([
      phone.recordStorage.setItem(diaryKey, JSON.stringify({ [date]: { date, content }, ...(extra && { [other]: { date: other, content } }) })),
      phone.recordStorage.setItem(rewriteKey, JSON.stringify({ [date]: rewrite(content) })),
      phone.recordStorage.setItem(weeklyMemoKey, JSON.stringify({ [week]: { content: memo } })),
      ...Object.entries(settings(extra)).map(([key, value]) => phone.recordStorage.setItem(key, JSON.stringify(value))),
    ]);
    await write('first', 'start');
    await sync();
    await write('draft', 'changed', true);
    await assert.rejects(sync(true), /lost/);
    const receivedSettings = () => Object.fromEntries(Object.keys(settings(false)).map(key => [key, rows.get(key)?.payload]));
    assert.deepEqual(receivedSettings(), settings(true));
    await write('finished', 'start');
    phone = await loadStorage('device=lost-restart&restart');
    await phone.bindRecords('owner', 'owner');
    await sync();
    assert.deepEqual([diaryKey + '/' + date, weeklyMemoKey + '/' + week, diaryKey + '/' + other, rewriteKey + '/' + date].map(k => rows.get(k)?.payload),
      [{ date, content: 'finished' }, { content: 'start' }, null, rewrite('finished')]);
    assert.deepEqual(JSON.parse((await phone.recordStorage.getItem(diaryKey))!), { [date]: { date, content: 'finished' } });
    assert.deepEqual(receivedSettings(), settings(false));

    // The lost answer can also be the acknowledgement of a deletion. Undo restores the exact old entry.
    await phone.recordStorage.setItem(diaryKey, '{}');
    await assert.rejects(sync(true), /lost/);
    phone = await loadStorage('device=lost-restart&again');
    await phone.bindRecords('owner', 'owner');
    await write('finished', 'start');
    await sync();
    assert.deepEqual(rows.get(diaryKey + '/' + date)?.payload, { date, content: 'finished' });
  } finally { hooks.deregister(); }
});

test('a change that never arrived and was undone here does not undo the same change made later on another device', async () => {
  const hooks = memoryDevices();
  try {
    const phone = await loadStorage('device=never-arrived');
    await phone.bindRecords('owner', null);
    const saturday = '2026-12-26', key = weeklyMemoKey + '/' + saturday;
    const rows = new Map<string, { record_key: string; revision: number; payload: Json }>();
    const sync = async (arrives = true) => {
      for (let i = 0; i < 6; i++) if (!await phone.exchangeRecords('owner', async (known, changes) => {
        if (!arrives) throw new Error('offline');
        for (const c of changes) if ((rows.get(c.key)?.revision ?? 0) === c.revision) {
          rows.set(c.key, { record_key: c.key, revision: c.revision + 1, payload: c.value });
        }
        return [...rows.values()].filter(row => known[row.record_key] !== row.revision);
      })) return;
      assert.fail('did not settle');
    };
    const write = (content: string) => phone.recordStorage.setItem(weeklyMemoKey, JSON.stringify({ [saturday]: { content } }));
    const elsewhere = (content: string) => rows.set(key, { record_key: key, revision: rows.get(key)!.revision + 1, payload: { content } });
    await write('A');
    await sync();
    await write('B');
    await assert.rejects(sync(false), /offline/);
    await write('A');
    await sync();
    elsewhere('B');
    await sync();
    assert.deepEqual(rows.get(key)!.payload, { content: 'B' });
    // Two revisions on, the same value is another device's too.
    await write('C');
    await assert.rejects(sync(false), /offline/);
    await write('B');
    elsewhere('D');
    elsewhere('C');
    await sync();
    assert.deepEqual(rows.get(key)!.payload, { content: 'C' });
  } finally { hooks.deregister(); }
});

// Every line is a word of its own, so what was written and what is stored can be compared line by line.
const written = (value: unknown) => JSON.stringify(value).match(/L\d+/g) ?? [];
type Notes = { insights: Insight[]; mistakes: MistakeStoreState; habits: Record<string, { quote?: string }>; templates: { id: string; title: string; items: string[]; notes?: string }[] };
const noteKeys = { insights: 'dayframe-insights-v1', mistakes: 'dayframe-mistake-notes-v1', habits: 'dayframe-habit-meta-v1', templates: 'dayframe-checklist-templates' } as const;

/**
 * Phones that edit the same few entries, offline or with an editor open, while replies get lost, edits land during an
 * exchange and the app restarts. `peer` is one more phone on a released version.
 */
async function writeTogether(name: string, seed: number, steps: number, wide: number, peer: boolean, kind: 'calm' | 'boxes' | '' = '') {
  const calm = kind === 'calm', open = kind === 'boxes';
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const at = '2026-12-22T00:00:00.000Z', week = '2026-12-26';
  const rows = new Map<string, { record_key: string; revision: number; payload: Json }>();
  const phones = await Promise.all(['a', 'b'].map(id => loadStorage('device=' + name + id)));
  if (peer) phones.push(await loadStorage('device=' + name + 'old&legacyInsights'));
  for (const phone of phones) await phone.bindRecords('owner', null);
  type Phone = (typeof phones)[number];
  let count = 0, ids = 0;
  const must = new Set<string>();
  const line = () => 'L' + count++ + '.'.repeat(wide);
  const load = async (phone: Phone): Promise<Notes> => {
    const read = async (key: string, none: unknown) => JSON.parse(await phone.recordStorage.getItem(key) ?? JSON.stringify(none));
    return { insights: await read(noteKeys.insights, []), mistakes: parseMistakeStoreState(JSON.stringify(await read(noteKeys.mistakes, {}))),
      habits: await read(noteKeys.habits, {}), templates: await read(noteKeys.templates, []) };
  };
  const save = async (phone: Phone, before: Notes, after: Notes) => {
    for (const name of Object.keys(noteKeys) as (keyof Notes)[]) {
      if (!isDeepStrictEqual(before[name], after[name])) await phone.recordStorage.setItem(noteKeys[name], JSON.stringify(after[name]));
    }
  };
  /** A line changed, added or taken out. */
  const typed = (text: string, join: string, needed: boolean) => {
    const parts = text ? text.split(join) : [], where = random(parts.length + 1), what = random(5);
    if (what === 0 && parts.length > (needed ? 1 : 0)) parts.splice(where % parts.length, 1);
    else if (what === 1 && !needed) parts.length = 0;
    else parts.splice(where, what === 2 ? 1 : 0, line());
    // No box takes more.
    while (parts.join(join).length > 2000) parts.shift();
    return parts.join(join);
  };
  const waiting: { phone: Phone; finish: (state: Notes) => Notes; adds: string[]; drops: string[] }[] = [];
  async function finish(edit: (typeof waiting)[number]) {
    const before = await load(edit.phone), after = edit.finish(before);
    await save(edit.phone, before, after);
    for (const word of edit.adds) if (written(after).includes(word)) must.add(word);
    for (const word of edit.drops) must.delete(word);
  }
  /** Boxes that save themselves, open while the exchanges go on (AutoSaveField). */
  const boxes: { phone: Phone; field: MistakeField; from: string; own?: string }[] = [];
  const seen = { apart: 0, cleared: 0, deleted: 0, changed: 0 };
  /** What a box remembers and shows after each exchange. `typing`: it holds something not saved yet. */
  async function arrived(phone: Phone, typing: boolean) {
    const { mistakes } = await load(phone);
    for (const box of boxes) if (box.phone === phone) {
      if (box.own === undefined && (box.own = mistakeFieldEntry(mistakes, box.field, box.from))) seen.apart++;
      if (!typing && box.own === undefined) box.from = mistakeFieldText(mistakes, box.field) ?? box.from;
    }
  }
  async function type(phone: Phone) {
    const now = await load(phone);
    let box = boxes.find(open => open.phone === phone);
    if (!box || random(open ? 40 : 12) === 0) {
      if (box) boxes.splice(boxes.indexOf(box), 1);
      // Mostly in the one place all phones share.
      const item = random(open ? 4 : 2) === 0 ? now.mistakes.entries[random(now.mistakes.entries.length)] : undefined, field = item ? { id: item.id } : { week };
      boxes.push(box = { phone, field, from: mistakeFieldText(now.mistakes, field) ?? '' });
    }
    const { field, from, own } = box, entry = now.mistakes.entries.find(row => row.id === own);
    // The box goes with its entry.
    if (mistakeFieldText(now.mistakes, field) === undefined) return void boxes.splice(boxes.indexOf(box), 1);
    const text = random(10) ? typed(from, '\n', true) : '', had = written(from), has = written(text);
    const saved = saveMistakeField(now.mistakes, field, text, from, at, own), words = written(saved.state);
    if (own === undefined && saved.own !== undefined) seen.apart++;
    if (own !== undefined && !text) {
      seen.cleared++;
      assert.deepEqual(saved.state, now.mistakes, 'emptying a box changes no entry');
    } else for (const word of had) if (!has.includes(word)) must.delete(word);
    if (own !== undefined && text) {
      if (!entry) seen.deleted++;
      else if (!isDeepStrictEqual(written('id' in field ? entry.fixPlan : entry.rawText), had)) seen.changed++;
    }
    for (const word of has) if (!had.includes(word) || (own !== undefined && !entry)) {
      assert.ok(words.includes(word), word + ' was typed and is nowhere');
      must.add(word);
    }
    assert.ok(saved.state.entries.length <= now.mistakes.entries.length + 1);
    await save(phone, now, { ...now, mistakes: saved.state });
    box.from = text;
    box.own = saved.own;
    if (saved.own === undefined) box.from = mistakeFieldText(saved.state, field) ?? text;
  }
  async function edit(phone: Phone) {
    const state = await load(phone), kind = open ? [1, 2, 3, 7][random(4)] : random(calm ? 6 : 8);
    const later = !calm && random(3) === 0 && phone !== phones[2];
    // Often the entry that a box open on another phone types in.
    const held = random(2) ? state.mistakes.entries.filter(row => boxes.some(box => box.own === row.id && box.phone !== phone)) : [];
    const change = (from: string, join: string, needed: boolean, put: (state: Notes, text: string) => Notes) => {
      const text = typed(from, join, needed), had = written(from), has = written(text);
      return { phone, finish: (now: Notes) => put(now, text), adds: has.filter(word => !had.includes(word)), drops: had.filter(word => !has.includes(word)) };
    };
    let next: (typeof waiting)[number] | undefined;
    const newId = 'n' + ids++;
    if (kind === 0) {
      const item = state.insights[random(state.insights.length + 1)];
      next = item ? change(item.text, '\n', true, (now, text) => ({ ...now, insights: saveInsightDraft(now.insights, item, text, () => newId, at).list }))
        : change('', '\n', true, (now, text) => ({ ...now, insights: [...now.insights, { id: newId, kind: 'insight', text, createdAt: at }] }));
    } else if (kind <= 2) {
      const item = held[0] ?? state.mistakes.entries[random(state.mistakes.entries.length + 1)];
      if (!item) next = change('', '\n', true, (now, rawText) => ({ ...now, mistakes: addMistakeEntry(now.mistakes, { id: newId, date: '2026-12-22', rawText, nowIso: at }) }));
      else if (kind === 1) next = change(item.rawText, '\n', true, (now, text) => ({ ...now, mistakes: saveMistakeEdit(now.mistakes, item, text, newId, at) }));
      else next = change(item.fixPlan, '\n', false, (now, text) => ({ ...now, mistakes: saveMistakeField(now.mistakes, { id: item.id }, text, item.fixPlan, at).state }));
    } else if (kind === 3) {
      const from = state.mistakes.reviews[week]?.weeklyCommitment ?? '';
      next = change(from, '\n', false, (now, text) => ({ ...now, mistakes: saveMistakeField(now.mistakes, { week }, text, from, at).state }));
    } else if (kind === 4) {
      const id = 'h' + random(2), from = state.habits[id]?.quote ?? '';
      next = change(from, ' / ', false, (now, text) => {
        const quote = mergeQuotes(from, text, now.habits[id]?.quote ?? '');
        return { ...now, habits: { ...now.habits, [id]: quote ? { quote } : {} } };
      });
    } else if (kind === 5) {
      const from = state.templates.find(row => row.id === 't')?.notes ?? '';
      // No screen edits a saved template, so nothing is open here for long.
      next = change(from, '\n', false, (now, notes) => ({ ...now, templates: [{ id: 't', title: '출장', items: [], ...(notes ? { notes } : {}) }, ...now.templates.filter(row => row.id !== 't')] }));
      return finish(next);
    } else if (kind === 6 && state.insights.length) {
      const item = state.insights[random(state.insights.length)];
      next = { phone, adds: [], drops: written(item), finish: now => ({ ...now, insights: now.insights.filter(row => row.id !== item.id) }) };
      return finish(next);
    } else if (kind === 7 && state.mistakes.entries.length) {
      const item = held[0] ?? state.mistakes.entries[random(state.mistakes.entries.length)];
      next = { phone, adds: [], drops: written(item), finish: now => ({ ...now, mistakes: { ...now.mistakes, entries: now.mistakes.entries.filter(row => row.id !== item.id) } }) };
      return finish(next);
    }
    if (next && later) waiting.push(next);
    else if (next) await finish(next);
  }
  let sent = 0;
  const exchange = (phone: Phone, trouble: number) => phone.exchangeRecords('owner', async (known, changes) => {
    if (trouble === 1) throw new Error('offline');
    for (const { key, revision, value } of changes) if ((rows.get(key)?.revision ?? 0) === revision) {
      rows.set(key, { record_key: key, revision: revision + 1, payload: structuredClone(value) });
      sent++;
    }
    if (trouble === 2) throw new Error('lost');
    const answer = structuredClone([...rows.values()].filter(row => known[row.record_key] !== row.revision));
    if (trouble === 3) await (calm || random(2) ? edit(phone) : type(phone));
    return answer;
  }).finally(() => arrived(phone, !!random(2)));
  const settle = async () => {
    for (let round = 0; round < 4; round++) for (const phone of phones) {
      let left = 8;
      while (await exchange(phone, 0)) assert.ok(left--, 'the exchanges never end');
    }
    const states = await Promise.all(phones.map(load)), before = sent;
    for (const state of states) assert.deepEqual(state, states[0]);
    assert.deepEqual(JSON.parse(JSON.stringify(rows.get(noteKeys.insights)?.payload ?? [])), states[0].insights);
    for (const phone of phones) await exchange(phone, 0);
    assert.equal(sent, before, 'nothing is left to send');
    return states[0];
  };
  for (let step = 1; step <= steps; step++) {
    const phone = phones[random(phones.length)], what = random(10);
    if (what < (open ? 4 : 6)) await (calm || phone === phones[2] || random(open ? 3 : 2) === 0 ? edit(phone) : type(phone));
    else if (what === 6 && waiting.length) await finish(waiting.splice(random(waiting.length), 1)[0]);
    else if (what === 7 && !calm && random(4) === 0) {
      for (const box of boxes.filter(open => open.phone === phone)) boxes.splice(boxes.indexOf(box), 1);
      await phone.detachRecords('owner');
      await phone.bindRecords('owner', null);
    } else await exchange(phone, calm ? 0 : random(5)).catch(error => assert.match(error.message, /offline|lost/));
    if (step % 60 === 0) {
      while (waiting.length) await finish(waiting.pop()!);
      boxes.length = 0;
      const state = await settle(), words = written(state);
      if (!peer) for (const word of must) assert.ok(words.includes(word), word + ' is gone after step ' + step);
      if (calm) assert.equal(new Set(words).size, words.length, 'a line stands twice after step ' + step);
      assert.ok(state.mistakes.entries.every(row => row.rawText.trim() && row.rawText.length <= 2000 && row.fixPlan.length <= 2000));
      assert.ok(state.insights.every(row => row.text.trim() && row.text.length <= 2000));
      // Not a book that only grows: most of it goes, on both phones.
      if (random(2)) {
        const [first] = phones, now = await load(first);
        await save(first, now, { insights: now.insights.slice(0, 2), mistakes: { entries: now.mistakes.entries.slice(0, 2), reviews: {} }, habits: {}, templates: [] });
        const kept = new Set(written(await load(first)));
        for (const word of [...must]) if (!kept.has(word)) must.delete(word);
        await settle();
      }
    }
  }
  if (open) assert.ok(seen.cleared > 10 && seen.deleted > 5 && seen.changed > 5, JSON.stringify(seen));
  return count;
}

test('two phones and the server · thousands of edits in one place lose no line and always settle', async () => {
  const hooks = memoryDevices();
  try {
    // Saved and exchanged only: every line is there exactly once.
    assert.ok(await writeTogether('calm', 3, 6000, 1, false, 'calm') > 2000);
    // Editors left open, deletions, lost replies, restarts.
    assert.ok(await writeTogether('rough', 5, 6000, 1, false) > 2000);
    // Lines so long that a few of them do not fit in one text.
    assert.ok(await writeTogether('long', 7, 3000, 600, false) > 1000);
    // Boxes left open and typed in, while the entries their texts got are changed and deleted elsewhere.
    assert.ok(await writeTogether('boxes', 11, 8000, 600, false, 'boxes') > 1000);
  } finally { hooks.deregister(); }
});

test('a phone on a released version beside them neither loops nor breaks what was put together', async () => {
  const hooks = memoryDevices();
  try { await writeTogether('mixed', 9, 3000, 300, true); } finally { hooks.deregister(); }
});
