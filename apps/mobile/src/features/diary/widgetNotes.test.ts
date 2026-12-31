import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { countDiaryNote, type DiaryMap, MAX_DIARY_CHARS, withDiaryNote } from './model.ts';

// The real taking, with Android's side, the signed-in account and the diary's disk replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export const claimedAccountId = () => state.account;
  export const flushRecordEditors = () => {};
  export default {
    async diaryNotes(account) {
      for (const note of state.kept) note.owner ??= account;
      const notes = state.kept.filter(note => note.owner === account).map(note => ({ ...note }));
      await state.slow;
      return notes;
    },
    async tryDiaryNote(id, seen) { state.kept.find(note => note.id === id).seen = seen; },
    async dropDiaryNotes(ids) { if (state.full) throw new Error('ENOSPC'); state.kept = state.kept.filter(note => !ids.includes(note.id)); },
  };
  export const seenDiaryNote = async (date, text) => state.count(state.map, date, text);
  export async function addDiaryNote(date, text, seen) {
    if (state.refuses) throw new Error('ENOSPC');
    state.map = state.add(state.map, date, text, seen, '2026-12-31T01:00:00.000Z');
    if (state.cut-- > 0) throw new Error('Store reset');
  }
`);
const { state } = await import(mock);
let takeDiaryNotes: typeof import('./widgetNotes.ts').takeDiaryNotes;
before(async () => {
  const hooks = registerHooks({ resolve: (name, context, next) => (name === '@/data/client' || name === '@/features/sync/storage' || name.endsWith('/widget-quick-add')
    || (name === './store' && context.parentURL?.includes('widgetNotes')) ? { shortCircuit: true, url: mock } : next(name, context)) });
  try { ({ takeDiaryNotes } = await import('./widgetNotes.ts')); } finally { hooks.deregister(); }
});

let run = 0;
const note = (name: string, text: string, owner?: string, at = '2026-12-31T10:00:00+09:00') =>
  ({ id: name + run, text, at: Date.parse(at), zone: 'Asia/Seoul', seen: null, owner });
beforeEach(() => {
  run++;
  Object.assign(state, { account: 'A', full: false, refuses: false, cut: 0, slow: null, add: withDiaryNote, count: countDiaryNote, map: {}, kept: [] });
});
const day = (iso: string) => (state.map as DiaryMap)[iso]?.content;

test('what the widget wrote goes to the end of its day, in order, and never over what is there', async () => {
  state.map = withDiaryNote({}, '2026-12-31', '아침에 쓴 글', null, 'x');
  state.kept = [note('a', '10:00\n첫 번째\n', 'A'), note('b', '두 번째'), note('c', '남의 글', 'B')];
  await takeDiaryNotes('A', 0);
  assert.equal(day('2026-12-31'), '아침에 쓴 글\n\n10:00\n첫 번째\n\n두 번째');
  assert.deepEqual(state.kept.map((left: { id: string }) => left.id), ['c' + run]);
});

test('its day is the one it was written on, with the hour the owner’s day starts', async () => {
  state.kept = [note('a', '새벽', 'A', '2026-12-31T02:30:00+09:00'), note('b', '낮', 'A')];
  await takeDiaryNotes('A', 4);
  assert.deepEqual([day('2026-12-30'), day('2026-12-31')], ['새벽', '낮']);
});

test('a diary that could not be saved leaves the note, and it is added the next time', async () => {
  state.kept = [note('a', '글', 'A')];
  state.refuses = true;
  await takeDiaryNotes('A', 0);
  assert.equal(state.kept.length, 1);
  state.refuses = false;
  await takeDiaryNotes('A', 0);
  assert.equal(day('2026-12-31'), '글');
  assert.equal(state.kept.length, 0);
});

test('a run cut off after the diary was saved does not add the note twice', async () => {
  state.kept = [note('a', '글', 'A')];
  state.cut = 2;
  await takeDiaryNotes('A', 0);
  assert.equal(state.kept.length, 1);
  await takeDiaryNotes('A', 0);
  assert.equal(day('2026-12-31'), '글');
  assert.equal(state.kept.length, 0);
});

test('a note cut off before the diary was saved is not taken for words that were there', async () => {
  for (const [there, text, after] of [['감기약 먹음', '약 먹음', '감기약 먹음\n\n약 먹음'], ['물', '물', '물\n\n물'], ['물\n\n물', '물', '물\n\n물\n\n물']]) {
    state.map = withDiaryNote({}, '2026-12-31', there, null, 'x');
    state.kept = [note('a' + there.length, text, 'A')];
    state.refuses = true;
    await takeDiaryNotes('A', 0);
    assert.equal(state.kept[0].seen, countDiaryNote(state.map, '2026-12-31', text));
    state.refuses = false;
    await takeDiaryNotes('A', 0);
    assert.equal(day('2026-12-31'), after);
    assert.equal(state.kept.length, 0);
  }
});

test('a sync that lands while a note is added neither doubles it nor holds up the next', async () => {
  state.kept = [note('a', '하나', 'A'), note('b', '둘', 'A')];
  state.cut = 1;
  await takeDiaryNotes('A', 0);
  assert.equal(day('2026-12-31'), '하나\n\n둘');
  assert.equal(state.kept.length, 0);
});

test('one the phone could not let go of is not added again after the owner changed the text', async () => {
  state.kept = [note('a', '글', 'A')];
  state.full = true;
  await takeDiaryNotes('A', 0);
  state.map = {};
  state.full = false;
  await takeDiaryNotes('A', 0);
  assert.equal(day('2026-12-31'), undefined);
  assert.equal(state.kept.length, 0);
});

test('one saved while the list was being read is taken too, and an account that left gets nothing', async () => {
  let go = () => {};
  state.slow = new Promise<void>((resolve) => { go = resolve; });
  state.kept = [note('a', '하나', 'A')];
  const first = takeDiaryNotes('A', 0);
  state.kept.push(note('b', '둘', 'A'));
  void takeDiaryNotes('A', 0);
  go();
  await first;
  for (let turn = 0; turn < 20 && state.kept.length; turn++) await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(day('2026-12-31'), '하나\n\n둘');

  state.kept = [note('c', '셋', 'A')];
  state.slow = new Promise<void>((resolve) => { go = resolve; });
  const late = takeDiaryNotes('A', 0);
  state.account = 'B';
  go();
  await late;
  assert.equal(day('2026-12-31'), '하나\n\n둘');
  assert.equal(state.kept.length, 1);
});

test('a full day keeps the note beside its text, and one like an earlier note is still added', () => {
  const full = withDiaryNote({}, '2026-12-31', '가'.repeat(MAX_DIARY_CHARS), null, 'x');
  const kept = withDiaryNote(full, '2026-12-31', '넘친 글', null, 'y');
  assert.equal(kept['2026-12-31'].content, full['2026-12-31'].content);
  assert.deepEqual(kept['2026-12-31'].otherTexts, ['넘친 글']);
  assert.equal(withDiaryNote(kept, '2026-12-31', '넘친 글', 0, 'z'), kept);
  const twice = withDiaryNote(withDiaryNote({}, '2026-12-31', '물', null, 'x'), '2026-12-31', '물', null, 'y');
  assert.equal(twice['2026-12-31'].content, '물\n\n물');
  assert.deepEqual(withDiaryNote({}, '2026-12-31', ' \n', null, 'x'), {});
});
