import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { act, createElement, Fragment } from 'react';

import type { Insight } from './model.ts';

const { createRoot } = createRequire(import.meta.url)('react-dom/client');
const DRAFTS = 'dayframe-writing-drafts-v1', OLD = 'dayframe-box-drafts-v1', INSIGHTS = 'dayframe-insights-v1';

/** The real hooks and stores over a small disk. `refuse` names the keys it cannot write, `closed` those it cannot read. */
async function phone(t: { after: (run: () => void) => void }, name: string, rows: Record<string, unknown> = {}) {
  const mocks = new Map([
    ['react-native', 'export const listeners = new Set(); export const AppState = { addEventListener: (_, run) => { listeners.add(run); return { remove: () => listeners.delete(run) }; } };'],
    ['expo-router', 'export const screen = {}; export const useFocusEffect = focus => { screen.cover = focus(); };'],
    ['@/lib/toast', 'export const said = []; export const warnLocalWrite = () => {}, saveFailed = () => said.push("failed");'],
    ['@/lib/ids', 'export const uuid = () => crypto.randomUUID();'],
    ['@/data/client', 'export const claimedAccountId = () => "A";'],
    ['@/features/sync/storage', `
      export const disk = new Map(), world = { refuse: new Set(), closed: new Set(), gate: null };
      export const recordStorage = {
        getItem: async key => { if (world.closed.has(key)) throw new Error('busy'); return disk.get(key) ?? null; },
        setItem: async (key, value) => {
          const refused = world.refuse.has(key);
          if (key === '${INSIGHTS}' && world.gate) await world.gate;
          if (refused) throw new Error('full');
          disk.set(key, value);
        },
        removeItem: async key => { disk.delete(key); },
      };
      export const onRecordChange = () => {};
    `],
  ]);
  const own = (url: string) => url + (url.includes('?') ? '&' : '?') + name;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock + '//' + name) };
    const mine = context.parentURL?.includes(name);
    if (mine && specifier.startsWith('@/')) return next(own(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href), context);
    if (mine && /^\.\.?\//.test(specifier)) return next(own(specifier.endsWith('.ts') ? specifier : specifier + '.ts'), context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const load = <T>(path: string) => import(own(path)) as Promise<T>;
  const storage = await import('@/features/sync/storage' as string), native = await import('react-native' as string);
  const { screen } = await import('expo-router' as string);
  for (const [key, value] of Object.entries(rows)) storage.disk.set(key, JSON.stringify(value));
  const win = { HTMLIFrameElement: class {} };
  Object.assign(globalThis, { window: win, IS_REACT_ACT_ENVIRONMENT: true });
  const ownerDocument = { nodeType: 9, defaultView: win, addEventListener() {}, documentElement: {} };
  const render = async (element: unknown) => {
    const root = createRoot({ nodeType: 1, ownerDocument, tagName: 'DIV', addEventListener() {} });
    await act(async () => root.render(element));
    return () => act(async () => root.unmount());
  };
  const show = (use: () => void) => render(createElement(() => { use(); return null; }));
  return {
    disk: storage.disk as Map<string, string>, world: storage.world as { refuse: Set<string>; closed: Set<string>; gate: Promise<void> | null },
    json: (key: string) => JSON.parse(storage.disk.get(key) ?? 'null'),
    leave: () => act(async () => { for (const run of [...native.listeners]) run('background'); }),
    cover: () => act(async () => screen.cover()),
    drafts: await load<typeof import('./writingDrafts.ts')>('./writingDrafts.ts'), saving: await load<typeof import('./useSaving.ts')>('./useSaving.ts'),
    store: await load<typeof import('./store.ts')>('./store.ts'), unsaved: await load<typeof import('../../lib/draftStore.ts')>('../../lib/draftStore.ts'),
    show, render,
  };
}
const { BOX, CAPTURE, EMPTY_NOTE, noteKey, readNote } = await import('./writingDraftsModel.ts');
type Boxes = ReturnType<typeof import('./writingDrafts.ts').useDraft<typeof EMPTY_NOTE>>;
const saved = (id: string, text: string, more: Partial<Insight> = {}): Insight => ({ id, kind: 'insight', text, createdAt: '2026-12-01T00:00:00.000Z', ...more });

test('a draft the disk refused is written when the app leaves the screen or the box closes, without another key', async t => {
  for (const [name, way] of [['background', 'leave'], ['close', 'close'], ['covered', 'cover']]) {
    const p = await phone(t, 'refused-' + name);
    let boxes!: Boxes;
    const close = await p.show(() => { p.drafts.useDraftsReady(); boxes = p.drafts.useDraft(CAPTURE, EMPTY_NOTE, null); });
    p.world.refuse.add(DRAFTS);
    await act(async () => boxes.type({ text: '적던 글' }));
    await p.leave();
    assert.equal(p.disk.has(DRAFTS), false);
    p.world.refuse.clear();
    await (way === 'leave' ? p.leave() : way === 'cover' ? p.cover() : close());
    assert.equal(p.json(DRAFTS)[CAPTURE].text, '적던 글', way);
  }
});

test('after a save the page in front closes; one under another page is emptied, and has nothing left to save twice', async t => {
  for (const way of ['front', 'covered', 'closed']) {
    const p = await phone(t, 'after-' + way);
    let boxes!: Boxes, open = () => {};
    const close = await p.show(() => { p.drafts.useDraftsReady(); boxes = p.drafts.useDraft(CAPTURE, EMPTY_NOTE, null); }), done: string[] = [];
    await act(async () => boxes.type({ text: '적은 글' }));
    p.world.gate = new Promise(resolve => { open = resolve; });
    const press = async () => {
      if (!await boxes.save((it, id) => p.store.keepInsight('insight', it.text, it, id))) return;
      boxes.finish(() => done.push('back'), () => { done.push('retired'); boxes.amend(() => EMPTY_NOTE); });
    };
    let saving!: Promise<void>;
    await act(async () => { saving = press(); });
    if (way === 'covered') await p.cover();
    if (way === 'closed') await close();
    await act(async () => { open(); await saving; });
    assert.deepEqual(done, { front: ['back'], covered: ['retired'], closed: [] }[way]);
    assert.deepEqual([p.json(INSIGHTS).length, p.json(DRAFTS)], [1, {}]);
    if (way === 'covered') assert.equal(boxes.value.text, '');
  }
});

test('an evening whose mode alone was switched leaves nothing behind', async t => {
  const p = await phone(t, 'mode'), base = { day: '2026-12-28', before: null, resolutionId: 'A', situation: '', action: '', kept: true };
  let boxes!: ReturnType<typeof p.drafts.useDraft<typeof base>>;
  const close = await p.show(() => { p.drafts.useDraftsReady(); boxes = p.drafts.useDraft('evening:2026-12-28:new:A', base, null); });
  await act(async () => boxes.type({ kept: false }));
  assert.equal(boxes.value.kept, false);
  await close();
  assert.deepEqual(p.json(DRAFTS) ?? {}, {});
});

test('a share that arrives late goes to the disk with the boxes that are open by then', async t => {
  const p = await phone(t, 'late-share');
  let old!: Boxes, now!: Boxes;
  await (await p.show(() => { old = p.drafts.useDraft(CAPTURE, EMPTY_NOTE, null); }))();
  await p.show(() => { now = p.drafts.useDraft(CAPTURE, EMPTY_NOTE, null); });
  await act(async () => {
    old.amend(note => ({ ...note, text: '공유한 글', shares: ['1'] }));
    await old.settle();
    // This is the moment the share is taken for received.
    assert.deepEqual([p.json(DRAFTS)[CAPTURE].text, p.json(DRAFTS)[CAPTURE].shares], ['공유한 글', ['1']]);
  });
  assert.equal(now.value.text, '공유한 글');
  // Refused: the promise fails, so nothing is acknowledged.
  p.world.refuse.add(DRAFTS);
  await act(async () => {
    old.amend(note => ({ ...note, text: '또 다른 글' }));
    await assert.rejects(old.settle());
  });
});

test('what an older version left in the 깨달음 box opens as it was, also with the words of a saved entry', async t => {
  const rows = { [OLD]: { mistake: '우산', resolve: '천천히 걷기' }, [INSIGHTS]: [saved('i', '천천히 걷기', { kind: 'resolve' })],
    [DRAFTS]: { [BOX]: { ...EMPTY_NOTE, moment: '버스에서' } } };
  const p = await phone(t, 'old-box', rows);
  let ready = false;
  const draft = () => readNote(p.json(DRAFTS)[BOX]);
  await p.show(() => { ready = p.drafts.useBoxReady(); });
  assert.ok(ready);
  // One object from here on: words, kind and notes can only be there together.
  assert.deepEqual(draft(), { ...EMPTY_NOTE, text: '천천히 걷기', kind: 'resolve', moment: '버스에서' });
  assert.deepEqual(p.json(OLD), { mistake: '우산' });

  // Not on the disk here yet: it stays where it was, and is there once in the end.
  const full = await phone(t, 'old-box-full', rows);
  full.world.refuse.add(DRAFTS);
  await full.show(() => { ready = full.drafts.useBoxReady(); });
  assert.deepEqual([full.json(OLD), full.json(DRAFTS)], [rows[OLD], rows[DRAFTS]]);
  const again = await phone(t, 'old-box-again', { ...rows, [DRAFTS]: { [BOX]: draft() } });
  await again.show(() => { again.drafts.useBoxReady(); });
  assert.deepEqual([again.json(DRAFTS)[BOX].text, again.json(OLD)], ['천천히 걷기', { mistake: '우산' }]);

  // The words and the notes of one box fail and succeed together.
  let boxes!: Boxes;
  await p.show(() => { boxes = p.drafts.useDraft(BOX, EMPTY_NOTE, draft()); });
  p.world.refuse.add(DRAFTS);
  await act(async () => { boxes.type({ text: '새 글' }); boxes.type({ moment: '집에서' }); });
  await p.leave();
  assert.deepEqual([draft()?.text, draft()?.moment], ['천천히 걷기', '버스에서']);
  p.world.refuse.clear();
  await p.leave();
  assert.deepEqual([draft()?.text, draft()?.moment], ['새 글', '집에서']);
});

test('a target whose save is still running opens only once that is settled, as it is on the disk then', async t => {
  for (const fails of [true, false]) {
    const item = saved('i', '처음 글', { moment: '버스에서' });
    const p = await phone(t, 'reopened-' + fails, { [INSIGHTS]: [item] }), target = noteKey('i');
    let boxes!: Boxes, open = () => {};
    const close = await p.show(() => { p.drafts.useDraftsReady(); boxes = p.drafts.useDraft(target, { ...EMPTY_NOTE, moment: '버스에서' }, null); });
    await act(async () => boxes.type({ moment: '집에서' }));
    p.world.gate = new Promise(resolve => { open = resolve; });
    if (fails) p.world.refuse.add(INSIGHTS);
    let done!: Promise<boolean>;
    await act(async () => { done = boxes.save(it => p.store.saveInsightText(item, { text: '고친 글', moment: it.moment })); });
    await close();
    const opened: string[] = [];
    const Editor = ({ id }: { id: string }) => {
      opened.push(id + ':' + p.store.insights.get()[0].text);
      return null;
    };
    const { Settled } = p.saving, editor = (id: string) => createElement(Settled, { key: id, target: noteKey(id), wait: null }, createElement(Editor, { id }));
    await p.render(createElement(Fragment, null, editor('i'), editor('other')));
    // Shown in memory already, but it may still be taken back. Any other entry opens.
    assert.deepEqual(opened, ['other:고친 글']);
    await act(async () => { open(); await done; });
    assert.equal(opened.at(-1), fails ? 'i:처음 글' : 'i:고친 글');
    assert.deepEqual(p.json(DRAFTS)?.[target]?.moment, fails ? '집에서' : undefined, 'what was typed waits when it was not saved');
  }
});

test('unsaved writing that cannot be read is said, and 다시 시도 opens the boxes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = await phone(t, 'unread', { [DRAFTS]: { [CAPTURE]: { ...EMPTY_NOTE, text: '적던 글' } } });
  p.world.closed.add(DRAFTS);
  let ready = false, unread = false, text: string | undefined;
  await p.show(() => { ready = p.drafts.useDraftsReady(); unread = p.unsaved.useDraftsUnread(); text = readNote(p.drafts.useDrafts()[CAPTURE])?.text; });
  assert.deepEqual([ready, unread], [false, false], 'not after the first');
  for (const wait of [1000, 2000]) await act(async () => t.mock.timers.tick(wait));
  assert.deepEqual([ready, unread], [false, true]);
  p.world.closed.clear();
  await act(async () => p.unsaved.retryDrafts());
  assert.deepEqual([ready, unread, text], [true, false, '적던 글']);
});
