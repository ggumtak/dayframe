import assert from 'node:assert/strict';
import { test } from 'node:test';

import { changeDefault, parseAlternatives, perform, promote, promoteChoice, sourceSlot, writeAlternatives } from './alternatives.ts';
import { type Entry, exerciseInfo, exerciseLabel, mark, openDraft, previous, regroup } from './model.ts';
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

test('performed name survives strict v1 pages, restart and history, including a superset and swap back', () => {
  const d = begin();
  const ex = d.blocks[0][0];
  ex.sets[0].kg = '17.5';
  const checked = mark(d, ex.sets[0].id, start + 1);
  const next = perform(checked, checked.blocks[0][0], '달빛 B', index);
  const changed = next.blocks[0][0];
  assert.equal(next.blocks[1], checked.blocks[1]);
  assert.equal(next.blocks[0][1], checked.blocks[0][1]);
  assert.equal(next.selected, d.blocks[0][1].sets[0].id);
  assert.equal(next.undo, checked.undo);
  assert.deepEqual(changed.sets[0], { ...checked.blocks[0][0].sets[0], last: { kg: '21', reps: '6' } });
  assert.equal(changed.sets[1].last, null);
  assert.deepEqual(perform(next, changed, '달빛 A', index), checked);
  const book = saveLive(saveEntry(new Map(), plan), next, undefined);
  const disk = JSON.parse(JSON.stringify(book.get(liveKey)));
  workoutPages.readPage(liveKey, disk.pending);
  assert.deepEqual(Object.keys(disk.pending.live.blocks[0][0]).sort(), ['id', 'name', 'sets']);
  const resumed = liveOf(new Map([[liveKey, disk]]))!;
  assert.deepEqual(resumed, next);
  assert.equal(sourceSlot(resumed.source, changed.id)?.[0], label);
  for (const update of [false, true]) {
    const saved = finish(book, resumed, update, start + 2);
    const pages = exportWorkouts(saved);
    const month = monthKey(start);
    const file = readWorkout(month, JSON.parse(pages[month]));
    readWorkout(routinesKey, JSON.parse(pages[routinesKey]));
    const log = history(saved)[0];
    assert.deepEqual(file.rows, [log]);
    assert.equal(exerciseInfo(log.blocks[0][0][0]).name, '달빛 B');
    const lookup = previousByExercise(recentSessions([log, past], start + 10, plan.id));
    assert.equal(previousSet(lookup(' 달 빛 b '), 0)?.[0], '17.5');
    assert.equal(previousSet(lookup('달빛 A'), 0)?.[0], '7');
    assert.deepEqual(previous([log], '달빛 A'), []);
    assert.equal(previous([log], '달빛 B')[0][0], '17.5');
    const [routine] = routines(saved);
    assert.equal(routine.blocks[0][0][0], label);
    assert.equal(openDraft(routine, true, [log]).blocks[0][0].name, '달빛 A');
    if (!update) assert.deepEqual(routine, plan);
  }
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
