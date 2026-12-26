import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  archive, type Entry, exerciseInfo, exerciseLabel, memoLimit, openDraft, readWorkoutPage, tipLimit, validWriting,
} from '../../../../../packages/shared/workout.ts';
import { setSessionMemo, setTip, splitOrders } from '../../../../../packages/shared/workoutWriting.ts';
import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { changeDefault, parseAlternatives, perform } from './alternatives.ts';
import { memoBuffer, resumeMemos, withMemos, writingInput, type MemoDraft } from './memoDraft.ts';
import { memoIndex, previousByExercise } from './previous.ts';
import {
  createHistorySelector, createWorkoutSelector, exportWorkouts, finish, history, importWorkout, liveKey, liveOf, monthKey,
  orderRoutines, otherOrders, readWorkout, routines, routinesKey, saveDefault, saveEntry, saveLive, saveProgress, saveTip,
  tipsOf, undoDefault, type WorkoutBook, workoutPages,
} from './state.ts';

const start = Date.UTC(2026, 7, 9), name = '달빛 접기', swap = '은하 펴기';
const note = '점선 두 개\n대체: 은하 펴기', line = '접은 빛이 조금씩 늘었다', tip = '오른쪽 모서리 맞추기';
const plan: Entry = { id: 'paper', name: '은색 도화지', start: 0, end: 0,
  blocks: [[[exerciseLabel(name, note), [['4', '9', 45, false]]]], [['은하 펴기', [['2', '3', 15, false]]]]] };
const past = (id = 'log', when = start, memo = line): Entry => ({
  ...plan, id, start: when, end: when + 1, blocks: [[[exerciseLabel(name, note, memo), [['5', '8', 45, true]]]]],
});
const slot = { name, block: 0, exercise: 0 };

test('a session line is distinct from the note, alternative, name and multiline tip, including marker text', () => {
  const original = '종이\n메모\u2063 · 여기는 비고\n비고\u2063 · 안쪽\n대체: 은하 펴기';
  const memo = '대체: 작은 별 ✨';
  const label = exerciseLabel(name, original, ' ' + memo + ' ');
  assert.deepEqual(exerciseInfo(label), { name, note: original, memo });
  assert.deepEqual(exerciseInfo(exerciseLabel(name, original)), { name, note: original });
  assert.deepEqual(parseAlternatives(name, exerciseInfo(label).note).names, [swap]);
  assert.equal(exerciseLabel(name, note, ' '), exerciseLabel(name, note));
  assert.equal(writingInput('두\r\n별\u2028한\u2029줄', 'memo'), '두 별 한 줄');
  assert.equal(writingInput('두\n별', 'tip'), '두\n별');
  for (const kind of ['memo', 'tip'] as const) {
    const cap = kind === 'memo' ? memoLimit : tipLimit;
    const exact = '🌙'.repeat(cap / 2);
    assert.ok(validWriting(exact, kind));
    assert.equal(writingInput(exact + '끝', kind), exact);
    assert.equal(writingInput('가' + exact, kind).length, cap - 1);
    for (const bad of [null, '\ud800', '\udfff', '\0', exact + '끝']) assert.ok(!validWriting(bad, kind));
  }
  for (const bad of ['두\n줄', '\r', '별'.repeat(201), '\ud800', '\0']) {
    assert.throws(() => setSessionMemo(past(), slot, bad));
    assert.throws(() => exerciseLabel(name, note, bad));
  }
  assert.throws(() => setTip({ version: 1, rows: [] }, name, tip.repeat(100)));
  assert.throws(() => setSessionMemo(plan, slot, line));
  assert.throws(() => setSessionMemo(past(), { ...slot, name: swap }, line));
});

test('swaps, default promotion and undo keep the line in its performed slot, never the rotation', () => {
  let book = saveTip(saveTip(saveEntry(new Map(), plan), name, tip), swap, '두 손을 펴기');
  const d = openDraft(plan, true, [], start), ex = d.blocks[0][0];
  book = saveLive(book, d, undefined);
  const swapped = withMemos(perform(d, ex, swap, previousByExercise([])), new Map([[ex.id, line]]));
  const edit = saveDefault(book, swapped, changeDefault(plan, ex.id, swap));
  assert.equal(liveOf(edit.book)?.blocks[0][0].memo, line);
  assert.equal(exerciseInfo(routines(edit.book)[0].blocks[0][0][0]).memo, undefined);
  book = undoDefault(edit.book, edit.undo!);
  const resumed = liveOf(book)!;
  assert.deepEqual(resumed, swapped);
  const page = book.get(liveKey)!.pending!;
  assert.deepEqual(readWorkoutPage(liveKey, JSON.parse(JSON.stringify(page))), page);
  assert.ok('live' in page && !('memo' in page.live!.blocks[0][0]) && !('note' in page.live!.blocks[0][0]));
  const done = finish(book, resumed, true, start + 1);
  assert.deepEqual(routines(done), [plan]);
  const [log] = history(done);
  assert.deepEqual(exerciseInfo(log.blocks[0][0][0]), { name: swap, note, memo: line });
  assert.equal(exerciseInfo(log.blocks[1][0][0]).memo, undefined);
  assert.equal(tipsOf(done).get('은하펴기')?.[0].text, '두 손을 펴기');
  assert.equal(memoIndex([log], start + 2).has('달빛접기'), false);
  const old = openDraft(log, false, []);
  old.blocks[1][0].memo = '두 번째 별';
  const corrected = archive(old, false, log.end);
  const cleared = setSessionMemo(corrected, { ...slot, name: swap }, '');
  assert.equal(exerciseInfo(cleared.blocks[0][0][0]).memo, undefined);
  assert.equal(exerciseInfo(cleared.blocks[1][0][0]).memo, '두 번째 별');
  assert.equal(openDraft(corrected, true, []).blocks[1][0].memo, undefined);
  assert.equal(exerciseInfo(archive(old, true, 0).blocks[0][0][0]).memo, undefined);
});

test('newest lines prefer the latest date across routines and only inspect 100 sessions before the editor', () => {
  const logs = Array.from({ length: 5000 }, (_, i) => past('l' + i, start - i * 10, '접기 ' + i));
  logs[4001].end = start + 1;
  logs[4002] = past('blank', logs[4002].start, '');
  logs[4003].blocks[0][0][0] = exerciseLabel('달빛접 기', undefined, '별 셋');
  logs[4004].id += '/routine/paper';
  logs[4004].end = logs[4000].start;
  Object.defineProperty(logs[4101], 'blocks', { get() { throw new Error('unbounded search'); } });
  const lines = memoIndex(logs, logs[4000].start).get('달빛접기')!;
  assert.equal(lines.length, 98);
  assert.equal(lines[0].text, '별 셋');
  assert.equal(lines[1].text, '접기 4004');
  assert.equal(lines.at(-1)?.text, '접기 4100');
});

test('keystrokes journal immediately, debounce full writes, survive row recycling and never invalidate the list', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const d = openDraft(plan, true, [], start), [a, b] = d.blocks.map(g => g[0]);
  let book = saveLive(saveEntry(new Map(), past('other', start - 20)), d, undefined);
  const select = createWorkoutSelector(), list = createHistorySelector();
  const mounted = select(book), historyBefore = list(book);
  const journal: MemoDraft[] = [];
  const buffer = memoBuffer(d.id, snapshot => journal.push(snapshot));
  let writes = 0;
  const flush = () => { writes++; book = saveProgress(book, buffer.apply(d)); };
  for (const c of ['달', '달이', '달이 떴다']) {
    buffer.update(a.id, c, flush);
    t.mock.timers.tick(250);
  }
  assert.equal(writes, 0);
  assert.equal(journal.length, 3);
  assert.equal(resumeMemos(d, JSON.stringify(journal.at(-1))).blocks[0][0].memo, '달이 떴다');
  assert.equal(resumeMemos(d, '{"bad"'), d);
  assert.equal(resumeMemos(d, JSON.stringify({ session: 'other', lines: [[a.id, line]] })), d);
  assert.equal(resumeMemos(d, JSON.stringify({ session: d.id, lines: [[a.id, 'x\nx']] })), d);
  t.mock.timers.tick(50);
  assert.equal(writes, 1);
  assert.equal(select(book), mounted);
  assert.equal(list(book), historyBefore);
  buffer.update(b.id, line, flush);
  assert.equal(buffer.read(a.id), '달이 떴다');
  assert.equal(buffer.apply({ ...d, blocks: [[b], [a]] }).blocks[0][0].memo, line);
  buffer.commit();
  buffer.update(a.id, '', flush);
  buffer.cancel();
  t.mock.timers.tick(1000);
  assert.equal(writes, 2);
  const final = finish(book, buffer.apply(d), false, d.start + 1);
  assert.equal(exerciseInfo(history(final)[0].blocks[0][0][0]).memo, undefined);
  assert.equal(exerciseInfo(history(final)[0].blocks[1][0][0]).memo, line);
});

test('tips follow normalized names, survive deleted routines and merge distinct names, concurrent changes and clears', () => {
  const key = routinesKey, other = { ...plan, id: 'other' };
  const seed = saveTip(saveEntry(saveEntry(new Map(), plan), other), name, tip);
  const remote = (book: WorkoutBook, revision: number) => ({ record_key: key, revision, payload: JSON.parse(exportWorkouts(book)[key]) });
  const prior = workoutPages.receivePages(new Map(), [remote(seed, 1)], new Map());
  const before = tipsOf(prior).get('달빛접기')!;
  const local = saveTip(orderRoutines(prior, [other, plan]), '달 빛접기', '두 개\n접기', before);
  assert.throws(() => saveTip(local, name, '옛 팁', before));
  const there = saveTip(prior, swap, '양쪽 모서리');
  const merged = workoutPages.receivePages(local, [remote(there, 2)], new Map());
  assert.equal(tipsOf(merged).get('은하펴기')?.[0].text, '양쪽 모서리');
  assert.equal(tipsOf(merged).get('달빛접기')?.[0].text, '두 개\n접기');
  assert.deepEqual(routines(merged), [other, plan]);
  assert.deepEqual(otherOrders(merged), []);
  const concurrent = saveTip(prior, name, '끝을 맞추기', before);
  const versions = workoutPages.receivePages(local, [remote(concurrent, 2)], new Map());
  const choices = tipsOf(versions).get('달빛접기')!;
  assert.deepEqual(choices.map(v => v.text), ['두 개\n접기', '끝을 맞추기']);
  const resolved = saveTip(versions, name, '남기는 별', choices);
  assert.deepEqual(tipsOf(saveEntry(saveEntry(resolved, null, plan), null, other)).get('달빛접기'), [{ name, text: '남기는 별' }]);
  const cleared = saveTip(prior, name, '', before);
  assert.equal(tipsOf(workoutPages.receivePages(cleared, [remote(there, 2)], new Map())).has('달빛접기'), false);
  assert.equal(tipsOf(workoutPages.receivePages(cleared, [remote(concurrent, 2)], new Map())).get('달빛접기')?.[0].text, '끝을 맞추기');
  const rotations = [['other', 'paper'], ['/workout/tip/1/not-json'], ['/workout/tip/2/[]']];
  const page = setTip({ version: 1, rows: [plan, other], orders: rotations }, name, tip);
  assert.deepEqual(splitOrders(page.orders).rotations, rotations);
  assert.deepEqual(setTip(page, name, '').orders, rotations);
});

test('a deletion in an offline backup cannot displace a workout that has not downloaded yet', () => {
  const log = past(), key = monthKey(log.start);
  const original = saveEntry(new Map(), log);
  const backup = exportWorkouts(saveEntry(original, null, log));
  const imported = importWorkout(new Map(), key, backup[key]);
  const row = { record_key: key, revision: 1, payload: original.get(key)!.pending };
  const merged = workoutPages.receivePages(imported, [row], new Map());
  assert.deepEqual(history(merged), [log]);
  assert.equal(merged.get(key)?.pending, undefined);
});

test('a file deletion and a local deletion stay distinct across a restart', async () => {
  const a = past('a'.repeat(160)), b = past('b'), key = monthKey(start);
  const here = saveEntry(new Map(), b);
  const remote = saveEntry(here, a);
  const backup = exportWorkouts(saveEntry(remote, null, a));
  const restored = importWorkout(here, key, backup[key]);
  const edited = saveEntry(restored, null, b);
  const pairs = workoutPages.writes('local', new Map(), edited);
  const book = await workoutPages.loadBook('local', {
    getAllKeys: async () => pairs.map(([k]) => k), multiGet: async () => pairs,
  } as unknown as Parameters<typeof workoutPages.loadBook>[1]);
  const merged = workoutPages.receivePages(book, [
    { record_key: key, revision: 1, payload: remote.get(key)!.pending },
  ], new Map());
  assert.deepEqual(history(merged).find(row => row.id === a.id), a);
  assert.equal(history(merged).some(row => row.id === b.id), false);
});

test('v1 JSON backup restores both kinds of writing, keeps conflicts once and honors deletions', () => {
  const log = past(), key = monthKey(log.start);
  const source = saveLive(saveTip(saveEntry(new Map(), log), name, tip), openDraft(plan, true, [], start + 5), undefined);
  const backup = exportWorkouts(source);
  assert.deepEqual(Object.keys(backup).sort(), [routinesKey, key]);
  assert.deepEqual(mergeDevice({}, sanitizeDevice(backup)), backup);
  let restored: WorkoutBook = new Map();
  for (const [k, raw] of Object.entries(backup)) {
    readWorkout(k, JSON.parse(raw));
    restored = importWorkout(restored, k, raw);
  }
  assert.deepEqual(history(restored), [log]);
  assert.deepEqual(tipsOf(restored), tipsOf(source));
  assert.deepEqual(mergeDevice(backup, backup), {});
  const changed = saveEntry(restored, setSessionMemo(log, slot, '다른 달'), log);
  const local = exportWorkouts(changed), both = { ...local, ...mergeDevice(local, backup) };
  const kept = importWorkout(new Map(), key, both[key]);
  assert.deepEqual(history(kept).map(row => exerciseInfo(row.blocks[0][0][0]).memo), ['다른 달', line]);
  assert.deepEqual(mergeDevice(both, backup), {});
  assert.deepEqual(mergeDevice(exportWorkouts(saveEntry(changed, null, history(changed)[0])), backup), {});
});
