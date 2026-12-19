import assert from 'node:assert/strict';
import { test } from 'node:test';

import { changeDefault, parseAlternatives, perform, promote, promoteChoice, sourceSlot, writeAlternatives } from './alternatives.ts';
import { completeRemaining, current, type Entry, exerciseInfo, exerciseLabel, lift, mark, openDraft, previous, regroup, sequence, setCounts, undoRemaining } from './model.ts';
import { nextField } from './keypad.ts';
import { previousByExercise, previousSet, recentSessions } from './previous.ts';
import {
  createWorkoutSelector, exportWorkouts, finish, history, liveKey, liveOf, monthKey, readWorkout, routines, routinesKey,
  saveDefault, saveEntry, saveLive, saveProgress, undoDefault, workoutPages,
} from './state.ts';

test('last directive wins and all metadata stays out of visible notes', () => {
  const note = '  첫 줄  \r\n대체: 예전\r\n그대로 대체: 두기\r\n  대체 ： , 가 짜 a， 가짜 B、가 짜 b, , 가짜 C､\r\n끝 ';
  const text = '  첫 줄  \r\n그대로 대체: 두기\r\n끝 ';
  const names = ['가짜 B', '가짜 C'];
  assert.deepEqual(parseAlternatives('가짜 A', note), { text, names });
  const written = writeAlternatives('가짜 A', note, names);
  assert.equal(written, text + '\r\n대체: 가짜 B, 가짜 C');
  assert.deepEqual(parseAlternatives('가짜 A', written), { text, names });
  assert.equal(writeAlternatives('가짜 A', written, []), text);
  assert.deepEqual(parseAlternatives('가짜 A', note + '\n대체: ,, '), { text, names: [] });
  assert.equal(writeAlternatives('가짜 A', '대체: 가짜 B', []), '');
  assert.deepEqual(parseAlternatives('가짜 A'), { text: '', names: [] });
});

test('bounded Unicode names, blank lines, duplicates, malformed values and single-option round trips', () => {
  const long = '🌙'.repeat(60);
  const names = Array.from({ length: 15 }, (_, i) => '별' + i);
  const text = '\n가짜 비고\n\n';
  const note = writeAlternatives('달', text, [' 달 ', '  ', '가\n나', '가,나', '\ud800', long, long + '!', ...names]);
  assert.deepEqual(parseAlternatives('달', note), { text, names: [long, ...names.slice(0, 11)] });
  assert.deepEqual(parseAlternatives('달', '대체: ' + 'x'.repeat(100000) + ', 별'), { text: '', names: ['별'] });
  const original = { name: '달', note: ' 한 줄 \n대체: 별' };
  assert.deepEqual(promote(promote(original, '별'), '달'), original);
  assert.throws(() => promote(original, '구름'));
});

const start = Date.UTC(2026, 4, 8);
const label = exerciseLabel('달빛 A', ' 첫 줄 \n대체: 달빛 B');
const plan: Entry = { id: 'night', name: '별빛', start: 0, end: 0, blocks: [
  [[label, [['12', '8', 45, false], ['13', '7', 60, false]]], ['은하', [['', '5', 60, false]]]],
  [['가짜 별', [['', '10', 90, false]]]],
] };
const past: Entry = { ...plan, id: 'past/routine/night', start: start - 10, end: start - 1, blocks: [[
  ['달빛 A', [['7', '3', 45, true]]], ['달빛 B', [['21', '6', 60, true], ['22', '5', 60, false]]],
]] };
const index = previousByExercise([past]);
const begin = () => openDraft(plan, true, [past], start);

test('a mid-session swap keeps completed values, hints and memo on their performed name through restart and finish', () => {
  const d = begin();
  const ex = d.blocks[0][0];
  ex.sets[0].kg = '17.5';
  ex.memo = '종이별 하나';
  const checked = mark(d, ex.sets[0].id, start + 1);
  const next = perform(checked, checked.blocks[0][0], '달빛 B', index);
  const [old, changed, partner] = next.blocks[0];
  assert.equal(next.blocks[1], checked.blocks[1]);
  assert.equal(partner, checked.blocks[0][1]);
  assert.equal(next.selected, d.blocks[0][1].sets[0].id);
  assert.equal(next.undo, checked.undo);
  assert.equal(old.name, ex.name);
  assert.equal(old.sets[0], checked.blocks[0][0].sets[0]);
  assert.equal(old.memo, ex.memo);
  assert.equal(old.sets[0].last?.kg, '7');
  assert.equal(changed.memo, undefined);
  assert.deepEqual(changed.sets, [{ ...ex.sets[1], kg: '', reps: '', last: { kg: '21', reps: '6' } }]);
  assert.equal(perform(next, old, '달빛 B', index), next);
  const back = perform(next, changed, '달빛 A', index, true);
  assert.equal(back.blocks[0][1].sets[0].kg, '7');
  assert.equal(back.blocks[0][0], old);
  changed.sets[0].kg = '23';
  changed.sets[0].reps = '4';
  const finished = mark(mark(next, next.selected!, start + 2), changed.sets[0].id, start + 3);
  assert.equal(finished.rest?.from, changed.sets[0].id);
  const book = saveLive(saveEntry(new Map(), plan), finished, undefined);
  const disk = JSON.parse(JSON.stringify(book.get(liveKey)));
  workoutPages.readPage(liveKey, disk.pending);
  assert.deepEqual(Object.keys(disk.pending.live.blocks[0][0]).sort(), ['id', 'name', 'sets']);
  const resumed = liveOf(new Map([[liveKey, disk]]))!;
  assert.deepEqual(resumed, finished);
  assert.equal(sourceSlot(resumed.source, changed.id)?.[0], label);
  for (const update of [false, true]) {
    const saved = finish(book, resumed, update, start + 4);
    const pages = exportWorkouts(saved);
    const month = monthKey(start);
    const file = readWorkout(month, JSON.parse(pages[month]));
    readWorkout(routinesKey, JSON.parse(pages[routinesKey]));
    const log = history(saved)[0];
    assert.deepEqual(file.rows, [log]);
    assert.deepEqual(log.blocks.map(g => g.map(([label]) => exerciseInfo(label).name)), [['달빛 A'], ['달빛 B', '은하'], ['가짜 별']]);
    assert.equal(exerciseInfo(log.blocks[0][0][0]).memo, ex.memo);
    assert.equal(exerciseInfo(log.blocks[1][0][0]).memo, undefined);
    const lookup = previousByExercise(recentSessions([log, past], start + 10, plan.id));
    assert.equal(previousSet(lookup(' 달 빛 b '), 0)?.[0], '23');
    assert.equal(previousSet(lookup('달빛 A'), 0)?.[0], '17.5');
    assert.equal(previousSet(lookup('달빛 A'), 1), undefined);
    assert.equal(previous([log], '달빛 A')[0][0], '17.5');
    assert.equal(previous([log], '달빛 B')[0][0], '23');
    const [routine] = routines(saved);
    assert.equal(routine.blocks[0][0][0], label);
    assert.equal(openDraft(routine, true, [log]).blocks[0][0].sets[0].kg, '17.5');
    assert.equal(routine.blocks[0].length, 2);
    assert.equal(routine.blocks[0][0][1][1][0], '13');
    if (!update) assert.deepEqual(routine, plan);
  }
});

test('out-of-order splits, repeated choices, undo and the keypad preserve uneven superset turns', () => {
  const source = structuredClone(plan);
  source.blocks[0][0][1].push(['14', '6', 75, false], ['16', '5', 90, false]);
  source.blocks[0][1][1].push(['', '8', 50, false], ['', '9', 55, false]);
  let d = openDraft(source, true, [], start);
  const before = sequence(d.blocks).map(row => row.set.id);
  const [a, b, c, e] = d.blocks[0][0].sets, [p, q, r] = d.blocks[0][1].sets;
  d = mark(d, b.id, start + 1);
  d = perform(d, d.blocks[0][0], '달빛 B', index, true);
  assert.equal(current(d)?.set.id, q.id);
  assert.equal(current(d)?.memberCount, 2);
  assert.equal(mark(d, b.id).blocks[0][0].sets[0].done, false);
  assert.equal(mark(d, b.id).blocks[0][0].name, '달빛 A');
  assert.equal(nextField(d.blocks, { id: p.id, field: 'reps' })?.id, q.id);
  assert.equal(nextField(d.blocks, { id: q.id, field: 'reps' })?.id, c.id);
  assert.equal(d.blocks[0][1].sets[0].kg, '21');
  assert.equal(d.blocks[0][1].sets[1].kg, '');
  d = mark(d, q.id, start + 2);
  assert.equal(d.rest?.from, q.id);
  d = mark(d, a.id, start + 3);
  assert.equal(d.rest, null);
  d = perform(d, d.blocks[0][1], '밤별 C', index);
  d = liveOf(saveLive(new Map(), d, undefined))!;
  assert.deepEqual(sequence(d.blocks).map(row => row.set.id), before);
  assert.equal(current(d)?.set.id, p.id);
  d = mark(d, p.id, start + 4);
  assert.equal(current(d)?.round, 2);
  assert.equal(current(d)?.exercise.name, '밤별 C');
  assert.equal(completeRemaining(d)?.next.rest?.from, e.id);
  d = mark(d, c.id, start + 5);
  assert.equal(d.rest, null);
  assert.equal(current(d)?.set.id, r.id);
  d = mark(d, r.id, start + 6);
  assert.equal(d.rest?.from, r.id);
  assert.equal(current(d)?.set.id, e.id);
  d = mark(d, e.id, start + 7);
  assert.equal(d.rest?.from, e.id);
  assert.deepEqual(setCounts(d.blocks), { count: 8, done: 7 });
  assert.equal(perform(d, d.blocks[0][2], '새별 D', index), d);
});

test('saving a new default after a split changes one slot, keeps both performed names and supports undo', () => {
  const d = begin(), ex = d.blocks[0][0];
  const book = saveLive(saveEntry(new Map(), plan), d, undefined);
  const checked = mark(d, ex.sets[0].id);
  const next = perform(checked, checked.blocks[0][0], '달빛 B', index, true);
  const value = changeDefault(plan, next.blocks[0][1].id, '달빛 B');
  const edit = saveDefault(book, next, value);
  assert.deepEqual(routines(edit.book), [value]);
  assert.deepEqual(liveOf(undoDefault(edit.book, edit.undo!)), next);
  const ended = finish(edit.book, liveOf(edit.book)!, true, start + 7);
  const [saved] = routines(ended);
  assert.equal(saved.blocks[0].length, 2);
  assert.equal(saved.blocks[0][0][0], value.blocks[0][0][0]);
  assert.deepEqual(saved.blocks[0][0][1], [['12', '8', 45, false], ['21', '6', 60, false]]);
  assert.equal(previous(history(ended), '달빛 A')[0][0], '7');
  assert.deepEqual(previous(history(ended), '달빛 B'), []);
});

test('changing both partners during rest keeps one timer, each round and only performed results', () => {
  const source = structuredClone(plan);
  source.blocks[0][1][1].push(['', '6', 75, false], ['', '4', 30, false]);
  let d = openDraft(source, true, [], start);
  const [[a, b]] = d.blocks;
  const ids = sequence(d.blocks).map(t => t.set.id);
  d = mark(mark(d, a.sets[0].id, start + 1), b.sets[0].id, start + 2);
  const rest = d.rest;
  assert.equal(rest?.from, b.sets[0].id);
  d = perform(d, d.blocks[0][0], '달빛 B', index, true);
  d = perform(d, d.blocks[0][2], '별무리', index);
  assert.equal(d.rest, rest);
  assert.deepEqual(sequence(d.blocks).map(t => t.set.id), ids);
  assert.equal(current(d)?.memberCount, 2);
  d = mark(d, a.sets[1].id, start + 3);
  assert.equal(d.rest, null);
  assert.equal(current(d)?.set.id, b.sets[1].id);
  d = mark(d, b.sets[1].id, start + 4);
  assert.equal(d.rest?.end, start + 4 + 75000);
  assert.equal(current(d)?.set.id, b.sets[2].id);
  const book = saveLive(saveEntry(new Map(), source), d, undefined);
  const ended = finish(book, liveOf(book)!, true, start + 5);
  const [log] = history(ended);
  assert.deepEqual(log.blocks.map(g => g.map(([label]) => exerciseInfo(label).name)),
    [['달빛 A'], ['은하'], ['달빛 B', '별무리'], ['가짜 별']]);
  assert.deepEqual(previous([log], '은하'), [['', '5', 60, true]]);
  assert.deepEqual(previous([log], '별무리'), [['', '', 75, true], ['', '', 30, false]]);
  assert.deepEqual(routines(ended), [source]);
});

test('a fully checked card can save a new default without relabeling any set or replacing its targets', () => {
  const done = completeRemaining(begin(), start + 1)!.next;
  const ex = done.blocks[0][0];
  const next = perform(done, ex, '달빛 B', index, true);
  assert.equal(next, done);
  const value = changeDefault(plan, ex.id, '달빛 B');
  const book = saveLive(saveEntry(new Map(), plan), done, undefined);
  const saved = saveDefault(book, next, value);
  const ended = finish(saved.book, next, true, start + 2);
  assert.deepEqual(routines(ended), [value]);
  assert.deepEqual(previous(history(ended), '달빛 B'), []);
  assert.deepEqual(previous(history(ended), ex.name), [['7', '3', 45, true], ['13', '7', 60, true]]);
});

test('bulk undo still finds the performed card after adding a set and swapping only that set', () => {
  const d = begin();
  const { next, before } = completeRemaining(d, start + 1)!;
  const ex = next.blocks[0][0];
  const extra = lift();
  ex.sets.push(extra);
  const split = perform(next, ex, '달빛 B', index, true);
  const undone = undoRemaining(split, before);
  assert.deepEqual(undone.blocks[0][0].sets, d.blocks[0][0].sets);
  assert.equal(undone.blocks[0][1].sets[0].kg, '21');
  assert.equal(undone.blocks[0][1].sets[0].id, extra.id);
  assert.equal(undone.rest, d.rest);
  assert.equal(current(undone)?.set.id, d.blocks[0][0].sets[0].id);
});

test('free additions keep both names on explicit routine update and regroup as one superset member', () => {
  const d = begin();
  const extra = { ...d.blocks[0][0], id: 'extra', name: '노을 감기',
    sets: d.blocks[0][0].sets.map((s, i) => ({ ...s, id: 'added' + i, last: null })) };
  d.blocks.push([extra]);
  const checked = mark(d, extra.sets[0].id, start + 1);
  const changed = perform(checked, checked.blocks[2][0], '하늘 펴기', index);
  const other = changed.blocks[2][1];
  const paired = { ...changed, blocks: regroup(changed.blocks, other.id, d.blocks[1][0].id) };
  assert.equal(paired.blocks.length, 2);
  assert.equal(paired.blocks[1].length, 3);
  const row = sequence(paired.blocks).find(s => s.set.id === other.sets[0].id)!;
  assert.equal(row.memberCount, 2);
  assert.equal(row.round, 1);
  const book = saveLive(saveEntry(new Map(), plan), paired, undefined);
  const saved = finish(book, liveOf(book)!, true, start + 2);
  const [updated] = routines(saved);
  assert.deepEqual(updated.blocks.slice(1).map(g => g.map(([n]) => exerciseInfo(n).name)), [['노을 감기'], ['가짜 별', '하늘 펴기']]);
  assert.deepEqual(updated.blocks[1][0][1], [['7', '3', 45, false]]);
  assert.deepEqual(updated.blocks[2][1][1], [['', '', 60, false]]);
});

test('default targets the original slot after regrouping, undo preserves later live input and rejects a later routine edit', () => {
  const source = structuredClone(plan);
  source.blocks[1][0][0] = label;
  const d = openDraft(source, true, [], start);
  const ex = d.blocks[0][0];
  const next = perform(d, ex, '달빛 B', index);
  next.blocks = regroup(next.blocks, ex.id, next.blocks[1][0].id);
  const value = changeDefault(source, ex.id, '달빛 B');
  const book = saveLive(saveEntry(new Map(), source), d, undefined);
  const saved = saveDefault(book, next, value);
  const [routine] = routines(saved.book);
  assert.equal(routine.blocks[0][0][0], exerciseLabel('달빛 B', ' 첫 줄 \n대체: 달빛 A'));
  assert.equal(routine.blocks[0][0][1], source.blocks[0][0][1]);
  assert.equal(routine.blocks[1][0][0], label);
  assert.equal(openDraft(routine, true, []).blocks[0][0].name, '달빛 B');
  assert.deepEqual(liveOf(saved.book)?.source, value);
  const typed = mark(next, ex.sets[0].id, start + 2);
  const updated = saveProgress(saved.book, typed);
  assert.equal(liveOf(updated)?.source, value);
  const undone = undoDefault(updated, saved.undo!);
  assert.deepEqual(routines(undone), [source]);
  assert.deepEqual(liveOf(undone), typed);
  const newer = saveEntry(updated, { ...routine, name: '다른 날' }, routine);
  assert.throws(() => undoDefault(newer, saved.undo!));
  const finished = finish(updated, typed, false, start + 4);
  assert.equal(liveOf(undoDefault(finished, saved.undo!)), null);
});

test('a stale default follows routine conflict handling and undo removes only the copy', () => {
  const d = begin();
  const newer = { ...plan, name: '다른 별빛' };
  const book = saveLive(saveEntry(new Map(), newer), d, undefined);
  const value = changeDefault(plan, d.blocks[0][0].id, '달빛 B');
  const saved = saveDefault(book, d, value);
  assert.equal(routines(saved.book).length, 2);
  assert.equal(routines(saved.book)[0], newer);
  assert.deepEqual(routines(saved.book)[1].blocks, value.blocks);
  assert.equal(liveOf(saved.book)?.source, plan);
  assert.deepEqual(routines(undoDefault(saved.book, saved.undo!)), [newer]);
});

test('old active pages link unique labels and identical concurrent saves refresh the source without offering undo', () => {
  const d = begin();
  for (const ex of d.blocks.flat()) ex.id = ex.id.split('/')[0];
  const legacy = saveLive(saveEntry(new Map(), plan), d, undefined);
  const resumed = liveOf(legacy)!;
  const ex = resumed.blocks[0][0];
  const value = changeDefault(plan, ex.id, '달빛 B');
  const concurrent = saveEntry(legacy, value, plan);
  const select = createWorkoutSelector();
  select(concurrent);
  const saved = saveDefault(concurrent, perform(resumed, ex, '달빛 B', index), value);
  assert.equal(saved.undo, undefined);
  assert.equal(liveOf(select(saved.book)!)?.source, value);
  assert.deepEqual(routines(saved.book), [value]);
});

test('first alternative can be used for a single session or saved with the old default intact', () => {
  const d = begin(), ex = d.blocks[0][1];
  const name = '물별';
  const note = writeAlternatives(ex.name, ex.note, [name]);
  const next = perform(d, { ...ex, note }, name, index);
  const active = saveLive(saveEntry(new Map(), plan), next, undefined);
  const resumed = liveOf(active)!;
  const saved = finish(active, resumed, true, start + 1);
  assert.equal(routines(saved)[0].blocks[0][1][0], ex.name);
  assert.equal(exerciseInfo(history(saved)[0].blocks[0][1][0]).name, name);
  const changed = changeDefault(plan, ex.id, name);
  assert.equal(changed.blocks[0][1][0], exerciseLabel(name, '대체: ' + ex.name));
  assert.deepEqual(promoteChoice(ex, name), { name, note: '대체: ' + ex.name });
  assert.throws(() => promoteChoice(ex, '두,이름'));
  assert.throws(() => promoteChoice(ex, ex.name));
  assert.throws(() => promoteChoice(d.blocks[0][0], name));
});
