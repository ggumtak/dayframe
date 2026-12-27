import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';

import type { ExerciseGroups, ProgramDraft } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification/index.ts';
import {
  archive, changeBlocks, completeRemaining, current, type Draft, type Entry, mark, openDraft, packed, point, pointer, setCounts, skip, undoRemaining,
} from './model.ts';
import { warmupIds } from './program/live.ts';
import { regularDraft, saveRegularDraft, type WorkoutPair } from './program/regular.ts';
import { programDraft, saveProgramDraft } from './program/state.ts';
import { finish, history, liveKey, liveOf, saveLive, type WorkoutBook, workoutPages } from './state.ts';
import { restAlert, workoutPill } from './workoutPill.ts';
import { applyPress as apply, createPresses, pressSaved, sessionName, workoutSteps } from './workoutPresses.ts';

const start = Date.UTC(2026, 2, 1);
const HOUR = 3600_000, IDLE = 6 * HOUR;
type Row = [string, string, number, boolean];
const set = (seconds = 90, kg = '20', reps = '8'): Row => [kg, reps, seconds, false];
/** Exercises by group; sets are called by exercise and place: a1, a2, b1. */
function begin(...blocks: Record<string, Row[]>[]): Draft {
  const plan: Entry = { id: 'plan', start: 0, end: 0, name: '구름', blocks: blocks.map(group => Object.entries(group)) };
  const d = openDraft(plan, true, [], start);
  return { ...d, blocks: d.blocks.map(g => g.map(ex => ({ ...ex, sets: ex.sets.map((s, i) => ({ ...s, id: ex.name + (i + 1) })) }))) };
}
/** Notes for every exercise; the first `warm[name]` sets are its warm-up, those in `timed` count seconds. */
const notes = (d: Draft, warm: Record<string, number> = {}, timed: string[] = []): ExerciseGroups[] => d.blocks.flat().map(ex => {
  const n = warm[ex.name] ?? 0;
  const work = { id: 'w', kind: 'work' as const, sets: ex.sets.length - n, reps: timed.includes(ex.name) ? { seconds: 30 } : 8, targetRpe: null };
  return { id: ex.id, groups: n ? [{ id: 'u', kind: 'warmup' as const, sets: n, reps: 8, targetRpe: null }, work] : [work],
    sets: ex.sets.map((s, i) => ({ id: s.id, groupId: i < n ? 'u' : 'w', actualRpe: null })) };
});
const at = (d: Draft, warm?: ReadonlySet<string>) => current(d, warm)?.set.id;
const isDone = (d: Draft, id: string) => d.blocks.flat().flatMap(ex => ex.sets).find(s => s.id === id)?.done;
const press = (n: number, kind: WorkoutPress['kind'], key: string, when = start + n * 60_000, session = 's'): Omit<WorkoutPress, 'print'> =>
  ({ n, kind, session, key, at: when });
/** The lines Android is told, one for each open set. */
const steps = (d: Draft, meta: ExerciseGroups[] = []) => workoutSteps(d, meta, IDLE)!.split('\n').slice(1).map(row => row.split('\t'));
/** On the button that stands there now. */
const on = (d: Draft, row: ReturnType<typeof press>, meta: ExerciseGroups[] = []): WorkoutPress =>
  ({ ...row, print: steps(d, meta).find(([id]) => id === packed(row.key))?.[3] ?? '' });
const applyPress = (d: Draft, row: ReturnType<typeof press>, meta: ExerciseGroups[] = []) => apply(d, on(d, row, meta), meta);
const applyPresses = (d: Draft, rows: ReturnType<typeof press>[]) => rows.reduce((next, row) => applyPress(next, row), d);
/** The draft without what the presses note in it. */
const bare = (d: Draft) => ({ ...d, selected: pointer(d.selected).at });

test('완료하기 is the check on the screen: rounds, drop sets, warm-ups, timed sets, missing numbers', () => {
  const cases: [Draft, ExerciseGroups[]][] = [
    [begin({ a: [set(60), set(0)] }, { b: [set()] }), []],
    [begin({ a: [set(10), set(20), set(30)], b: [set(40), set(50)] }, { c: [set(0, '', '')] }), []],
    [begin({ a: [set(0, '60'), set(0, '50'), set(90, '40')] }), []],
  ];
  const warm = begin({ a: [set(5), set(10), set(20)], b: [set(30), set(40)] });
  cases.push([warm, notes(warm, { a: 1 })]);
  const plank = begin({ a: [set(30, '', '45'), set(30, '', '')] });
  cases.push([plank, notes(plank, {}, ['a'])]);
  for (const [first, meta] of cases) {
    const ignore = warmupIds(meta);
    let app = first, status = first;
    for (let n = 1; at(app, ignore); n++) {
      const id = at(app, ignore)!, when = start + n * 60_000;
      app = mark(app, id, when, ignore);
      status = applyPress(status, press(n, 'done', id, when), meta);
      assert.deepEqual({ ...bare(status), undo: null }, { ...app, undo: null });
      assert.equal(pointer(status.selected).through, n);
    }
    assert.equal(at(status, ignore), undefined);
  }
  // Nothing is made up for a set without its numbers.
  const empty = applyPress(begin({ a: [set(90, '', '')] }), press(1, 'done', 'a1'));
  assert.deepEqual([empty.blocks[0][0].sets[0].reps, empty.blocks[0][0].sets[0].kg, isDone(empty, 'a1')], ['', '', true]);
});

test('건너뛰기 goes on, counts nothing, and the set comes round again after the others', () => {
  let d = begin({ a: [set(), set()] }, { b: [set()] });
  d = applyPress(d, press(1, 'skip', 'a1'));
  assert.equal(at(d), 'a2');
  assert.equal(d.rest, null);
  assert.equal(d.lastAction, start);
  assert.deepEqual(setCounts(d.blocks), { done: 0, count: 3 });
  d = applyPresses(d, [press(2, 'done', 'a2'), press(3, 'skip', 'b1')]);
  // Only skipped ones are left: the one skipped first comes first.
  assert.equal(at(d), 'a1');
  assert.deepEqual(archive(d, false, start + HOUR).blocks.map(g => g.map(([, sets]) => sets.map(s => s[3]))), [[[false, true]], [[false]]]);
  assert.ok(!JSON.stringify(archive(d, false, start + HOUR)).includes('#p'));
  d = applyPress(d, press(4, 'done', 'a1'));
  assert.equal(at(d), 'b1');
  assert.deepEqual(pointer(d.selected).skipped, ['b1']);
  // Not the set to do now: nothing to skip.
  assert.equal(at(applyPress(d, press(5, 'skip', 'a2'))), 'b1');
});

test('a skipped partner is not waited for, and picked in the app it is no longer skipped', () => {
  const first = begin({ a: [set(10), set(20)], b: [set(30), set(40)] });
  let d = applyPress(first, press(1, 'skip', 'a1'));
  assert.equal(at(d), 'b1');
  d = applyPress(d, press(2, 'done', 'b1', start + 5));
  assert.deepEqual(d.rest, { from: 'b1', start: start + 5, end: start + 5 + 30_000 });
  assert.equal(at(d), 'a2');
  // Between partners there is no rest to begin with.
  const half = applyPresses(first, [press(1, 'done', 'a1'), press(2, 'skip', 'b1')]);
  assert.equal(at(half), 'a2');
  assert.equal(half.rest, null);

  const picked = { ...d, selected: point(d.selected, 'a1') };
  assert.equal(at(picked), 'a1');
  assert.deepEqual(pointer(picked.selected), { at: 'a1', through: 2, skipped: [] });
  const done = mark(picked, 'a1', start + 9);
  assert.equal(at(done), 'a2');
  assert.equal(at(mark(done, 'a1', start + 10)), 'a1');
  // A set taken out of the workout is taken out of the list as well.
  const fewer = changeBlocks(d, [[{ ...first.blocks[0][1] }]]);
  assert.deepEqual(pointer(fewer.selected), { at: null, through: 2, skipped: [] });
});

test('taking a check back, one or all, never goes back behind a press', () => {
  let d = applyPresses(begin({ a: [set(), set()] }, { b: [set()] }), [press(1, 'skip', 'a1'), press(2, 'done', 'a2')]);
  d = mark(d, 'a2', start + HOUR);
  assert.equal(isDone(d, 'a2'), false);
  assert.deepEqual(pointer(d.selected), { at: null, through: 2, skipped: ['a1'] });
  assert.equal(applyPress(d, press(2, 'done', 'a2')), d);
  const all = completeRemaining(applyPress(d, press(3, 'skip', 'a2')))!;
  const later = applyPress(all.next, press(4, 'rest', 'x'));
  assert.equal(pointer(undoRemaining(later, all.before).selected).through, 4);
});

test('taking a check back leaves alone what was skipped since', () => {
  let d = applyPresses(begin({ a: [set(), set(), set()] }), [press(1, 'done', 'a1'), press(2, 'rest', String(start + 60_000)), press(3, 'skip', 'a2')]);
  d = mark(d, 'a1', start + HOUR);
  assert.deepEqual([at(d), pointer(d.selected).skipped], ['a1', ['a2']]);
  assert.equal(at(mark(d, 'a1', start + HOUR)), 'a3');
  // A skipped set done and taken back is a skipped one again. The set to go back to is not one skipped since.
  const again = mark(mark({ ...d, selected: point(d.selected, null) }, 'a2', start + 1), 'a2', start + 2);
  assert.deepEqual(pointer(again.selected).skipped, ['a2']);
  const named = applyPress(mark({ ...begin({ a: [set(), set(), set()] }), selected: 'a2' }, 'a1', start + 1), press(1, 'done', 'a2'));
  const back = mark(applyPress(mark(named, 'a2', start + 2), press(2, 'skip', 'a2')), 'a1', start + 3);
  assert.equal(at(back), 'a1');
});

test('a warm-up that is done is no place to go on from: the screen and Android go to the same set', () => {
  const first = begin({ a: [set(5), set(10)], b: [set(20), set(30)] }, { c: [set()] });
  const meta = notes(first, { a: 1 }), warm = warmupIds(meta);
  // Picked by hand, then C is done, then the warm-up, then C is taken back.
  let d = mark({ ...first, selected: 'a1' }, 'c1', start + 1, warm);
  d = { ...mark({ ...d, selected: 'a1' }, 'a1', start + 2, warm), selected: 'a1' };
  assert.equal(at(d, warm), 'a2');
  assert.equal(steps(d, meta)[0][0], 'a2');
  assert.equal(at(applyPress(d, press(1, 'skip', 'a2'), meta), warm), 'b1');
});

test('a button records only the exercise and the numbers it showed', () => {
  const first = begin({ a: [set(90, '20', '8'), set()] });
  const change = (change: object) => ({ ...first, blocks: [[{ ...first.blocks[0][0], ...change }]] });
  const [one, two] = first.blocks[0][0].sets;
  const others: [Draft, ExerciseGroups[]][] = [[change({ name: 'Row' }), []], [change({ sets: [{ ...one, kg: '22.5' }, two] }), []],
    [change({ sets: [{ ...one, reps: '9' }, two] }), []], [first, notes(first, {}, ['a'])]];
  for (const kind of ['done', 'skip'] as const) {
    const old = on(first, press(1, kind, 'a1'));
    assert.notEqual(at(apply(first, old)), 'a1');
    for (const [d, meta] of others) {
      const after = apply(d, old, meta);
      // It is used up, and nothing else came of it.
      assert.deepEqual({ ...after, selected: null }, { ...d, selected: null });
      assert.deepEqual(pointer(after.selected), { at: null, through: 1, skipped: [] });
    }
  }
  // Its rest is no matter of what the button said, nor is another set.
  assert.equal(isDone(apply(change({ sets: [{ ...one, seconds: 5 }, { ...two, kg: '1' }] }), on(first, press(1, 'done', 'a1'))), 'a1'), true);
});

test('a long name is cut, never the numbers', () => {
  const d = begin({ ['가'.repeat(74)]: [set(90, '60', '12')], ['나'.repeat(20)]: [set(90, '60', '12')] });
  const [long, short] = steps(d).map(row => row[4]);
  assert.match(long, /^1세트 · 60 kg × 12회 · 가+…$/);
  assert.equal(long.length, 90);
  assert.equal(short, '1세트 · 60 kg × 12회 · ' + '나'.repeat(20));
});

test('any id a file brings back is told and noted whole', () => {
  const odd = 'a\tb\nc,d%2ce#p3:x', d = begin({ a: [set(), set(), set()] });
  d.blocks[0][0].sets[0].id = odd;
  assert.deepEqual(steps(d).map(row => row.length), [5, 5, 5]);
  const skipped = applyPress(d, press(1, 'skip', odd));
  assert.deepEqual([pointer(skipped.selected), at(skipped)], [{ at: null, through: 1, skipped: [odd] }, 'a2']);
  assert.equal(workoutSteps(skipped, [], IDLE)!.split('\n')[0].split('\t').length, 5);
  assert.equal(at({ ...d, selected: point(null, odd) }), odd);
  assert.equal(isDone(applyPress({ ...d, selected: point(null, odd) }, press(1, 'done', odd)), odd), true);
});

test('each press counts once: twice, late, together with a check in the app, or after a restart', () => {
  const first = begin({ a: [set(), set()] });
  const done = press(1, 'done', 'a1');
  const d = applyPress(first, done);
  assert.equal(applyPress(d, done), d);
  // Checked in the app a moment before. A press never takes a check back.
  const checked = applyPress(mark(first, 'a1', start + 1), press(1, 'done', 'a1', start + 2));
  assert.equal(isDone(checked, 'a1'), true);
  assert.equal(isDone(checked, 'a2'), false);
  assert.equal(checked.rest?.start, start + 1);
  // Saved, but the app ended before it could say so: read from the disk, the draft knows.
  const book = saveLive(new Map(), d, undefined);
  const page = workoutPages.readPage(liveKey, JSON.parse(JSON.stringify(book.get(liveKey)!.pending)));
  const again = liveOf(new Map([[liveKey, { revision: 0, pending: page }]]))!;
  assert.deepEqual(applyPress(again, done), again);
  // Older than what the app did since: the set counts, the later rest and set stay.
  const later = mark({ ...first, selected: 'a2' }, 'a2', start + HOUR);
  const both = applyPress(later, press(1, 'done', 'a1', start + 60_000));
  assert.equal(isDone(both, 'a1'), true);
  assert.deepEqual([both.rest, both.lastAction, both.undo], [later.rest, later.lastAction, later.undo]);
});

test('건너뛰기 in a rest ends that rest and no other', () => {
  const d = applyPress(begin({ a: [set(90), set(0), set()] }), press(1, 'done', 'a1', start + 5));
  const over = applyPress(d, press(2, 'rest', String(start + 5)));
  assert.equal(over.rest, null);
  assert.deepEqual({ ...over, rest: d.rest, selected: d.selected }, d);
  assert.deepEqual(applyPress(d, press(2, 'rest', String(start + 4))).rest, d.rest);
  const open = applyPress(over, press(3, 'done', 'a2', start + 99));
  assert.deepEqual(open.rest, { from: 'a2', start: start + 99, end: null });
  assert.equal(applyPress(open, press(4, 'rest', String(start + 99))).rest, null);
});

test('an older app reads a workout with skipped sets, and starts it from its first open set', () => {
  const d = applyPresses(begin({ a: [set(), set()] }), [press(1, 'skip', 'a1')]);
  assert.equal(typeof d.selected, 'string');
  // Its rule for the set to do: the one named so, else the first open one.
  const sets = d.blocks.flat().flatMap(ex => ex.sets);
  assert.equal((sets.find(s => s.id === d.selected) ?? sets.find(s => !s.done))?.id, 'a1');
  const book = saveLive(new Map(), d, undefined);
  const [entry] = history(finish(book, d, false, start + HOUR));
  assert.deepEqual(entry.blocks[0][0][1].map(s => s[3]), [false, false]);
});

test('Android is told the open sets in their order, with what each will record', () => {
  const d = begin({ a: [set(10, '', ''), set(20, '60')], b: [set(30, '2.5', '')] }, { 'c\td': [set(0, '', '30')] });
  const prints = steps(d).map(row => row[3]);
  assert.equal(new Set(prints).size, 4);
  assert.equal(workoutSteps(d, notes(d, {}, ['c d']), IDLE), [
    `1\t0\t${IDLE}\t\t`, 'a1\t0.0\t10\t?\t1세트 · a', 'b1\t0.0\t30\t?\t1세트 · 2.5 kg · b', 'a2\t0.1\t20\t?\t2세트 · 60 kg × 8회 · a',
    'c%09d1\t1.0\t0\t?\t1세트 · 30회 · c d',
  ].join('\n').replace(/\?/g, () => prints.shift()!));
  const plank = begin({ a: [set(30, '', '45')] });
  assert.ok(workoutSteps(plank, notes(plank, {}, ['a']), IDLE)!.endsWith('\t1세트 · 45초 · a'));
  assert.equal(workoutSteps({ ...d, blocks: [] }, [], IDLE), undefined);
  // A warm-up has no turn, and is told of only while it is the set to do.
  const warm = begin({ a: [set(5), set(10)] });
  const meta = notes(warm, { a: 1 });
  assert.deepEqual(workoutSteps(warm, meta, IDLE)!.split('\n').slice(1).map(row => row.split('\t')[0]), ['a2']);
  assert.deepEqual(workoutSteps({ ...warm, selected: 'a1' }, meta, IDLE)!.split('\n').slice(1).map(row => row.split('\t').slice(0, 2)),
    [['a1', '-'], ['a2', '0.0']]);
});

const plain = (draft: Draft, exercises = notes(draft)): ProgramDraft => ({ version: 1, date: '2026-03-01', draft, exercises });
const orb = (draft: Draft, exercises = notes(draft)): ProgramDraft => ({ ...plain({ ...draft, source: null }, exercises),
  program: { id: 'orb', day: { block: 1, week: 1, day: 1 }, expectedCursorId: 'p' } });
const empty = (): WorkoutPair => ({ workouts: new Map(), programs: new Map() });

test('without its screen the saved workout takes the press: plain, with notes, of a program', () => {
  const d = begin({ a: [set(5), set(10), set(20)] });
  const presses = [press(1, 'done', 'a2', start + 5, d.id), press(2, 'rest', String(start + 5), start + 9, d.id)].map(row => on(d, row));
  const noNotes = pressSaved({ ...empty(), workouts: saveLive(new Map(), d, undefined) }, d.id, presses);
  assert.equal(isDone(liveOf(noNotes.workouts)!, 'a2'), true);

  const meta = notes(d, { a: 1 });
  const noted = pressSaved(saveRegularDraft(empty(), plain(d, meta)), d.id, presses);
  // Both books still say the same.
  assert.equal(at(regularDraft(noted)!.draft, warmupIds(meta)), 'a3');
  assert.equal(liveOf(noted.workouts)!.rest, null);
  assert.equal(pointer(liveOf(noted.workouts)!.selected).through, 2);

  const program = pressSaved({ ...empty(), programs: saveProgramDraft(new Map(), orb(d, meta)) }, d.id, presses);
  assert.equal(isDone(programDraft(program.programs)!.draft, 'a2'), true);

  // Another workout runs, or none.
  for (const pair of [noted, program, empty()]) assert.deepEqual(pressSaved(pair, 'other', presses), pair);
});

test('the status bar gets the sets only from an app that has the buttons, and once the warm-ups are known', () => {
  const d = begin({ a: [set(5), set(10)] }), meta = notes(d, { a: 1 });
  const { workouts, programs } = saveRegularDraft(empty(), plain(d, meta));
  const pill = workoutPill({ workouts, programs }, start, true)!;
  assert.deepEqual(pill.steps!.split('\n').slice(1).map(row => row.split('\t')[0]), ['a2']);
  assert.deepEqual([pill.alertTitle, pill.alertBody], [restAlert.title, restAlert.body]);
  assert.equal(workoutPill({ workouts, programs }, start)!.steps, undefined);
  assert.equal(workoutPill({ workouts, programs: undefined }, start, true)!.steps, undefined);
  const running = saveProgramDraft(new Map(), orb(d, meta));
  assert.equal(workoutPill({ workouts: new Map(), programs: running }, start, true)!.steps, pill.steps);
});

/** An app with a saved workout, and Android with its presses. */
function phone(first = begin({ a: [set(), set(), set()] })) {
  let list: WorkoutPress[] = [];
  const it = {
    first, book: saveLive(new Map(), first, undefined) as WorkoutBook, broken: false, wrote: 0, answered: [] as number[],
    during: () => {},
    press(...more: ReturnType<typeof press>[]) {
      list = [...list, ...more.map(row => on(first, { ...row, session: row.session.includes(' ') ? row.session : sessionName('me', row.session === 's' ? first.id : row.session) }))];
    },
    draft: () => liveOf(it.book)!,
    left: () => list.length,
    presses: createPresses({
      workoutPresses: () => list,
      workoutPressesDone(ns) { it.answered.push(...ns); list = list.filter(row => !ns.includes(row.n)); },
    }),
    async save(session: string, rows: WorkoutPress[]) {
      await null;
      if (it.broken) throw new Error('disk');
      it.wrote++;
      it.book = pressSaved({ workouts: it.book, programs: new Map() }, session, rows).workouts;
      it.during();
    },
    apply: (owner = 'me') => it.presses.apply(owner, it.save),
  };
  return it;
}

test('a press is answered only once it is saved, and what cannot be saved waits', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1'), press(2, 'skip', 'a2'));
  app.broken = true;
  await app.apply();
  assert.deepEqual([app.answered, app.left(), app.presses.waiting('me')], [[], 2, true]);
  app.broken = false;
  let told = 0;
  app.presses.onDone(() => { told++; assert.equal(app.presses.waiting('me'), false); });
  await Promise.all([app.apply(), app.apply()]);
  assert.deepEqual([app.answered, app.wrote, told, at(app.draft())], [[1, 2], 1, 1, 'a3']);
  // One that comes in the middle is not left lying.
  app.during = () => { app.during = () => {}; app.press(press(4, 'done', 'a2')); void app.apply(); };
  app.press(press(3, 'done', 'a3'));
  await app.apply();
  assert.deepEqual([app.answered.at(-1), app.left(), at(app.draft())], [4, 0, undefined]);
});

test('a press for a workout that is over is dropped, those for the next one are not', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1', start, 'gone'), press(2, 'done', 'a1'), press(3, 'done', 'a2'));
  await app.apply();
  assert.deepEqual([app.answered, isDone(app.draft(), 'a1'), isDone(app.draft(), 'a2'), app.left()], [[1, 2, 3], true, true, 0]);
});

test('a press waits for the account it was made in', async () => {
  const app = phone();
  app.press(press(1, 'done', 'a1', start, 'her ' + app.first.id), press(2, 'done', 'a1'), press(3, 'done', 'a2', start, 'her ' + app.first.id));
  await app.apply();
  assert.deepEqual([app.answered, app.left(), isDone(app.draft(), 'a2')], [[2], 2, false]);
  assert.deepEqual([app.presses.waiting('me'), app.presses.waiting('her')], [false, true]);
  assert.deepEqual(app.presses.take(app.first.id), []);
  app.presses.over(app.first.id);
  assert.equal(app.left(), 2);
  await app.apply('her');
  assert.deepEqual([app.answered, app.left(), isDone(app.draft(), 'a2')], [[2, 1, 3], 0, true]);
});

test('what a screen takes to the end with it is answered once it has ended', async () => {
  const app = phone();
  await app.apply();
  app.press(press(1, 'done', 'a1'), press(2, 'done', 'a2'));
  assert.deepEqual(app.presses.take(app.first.id).map(row => row.n), [1, 2]);
  assert.equal(app.left(), 2);
  let told = 0;
  app.presses.onDone(() => { told++; });
  // One more, after the last look: the workout is over.
  app.press(press(3, 'done', 'a3'));
  app.presses.over(app.first.id);
  assert.deepEqual([app.answered, app.left(), told, app.wrote], [[1, 2, 3], 0, 1, 0]);
});

test('a screen that opened while a press was being saved has to save it as well, before it is answered', async () => {
  const app = phone();
  const write = Promise.withResolvers<void>();
  app.press(press(1, 'done', 'a1'));
  const seen = app.presses.seen();
  app.during = () => { app.presses.open(app.first.id, seen, () => write.promise); };
  const applied = app.apply();
  await new Promise(done => { setImmediate(done); });
  assert.deepEqual([app.wrote, app.answered], [1, []]);
  write.resolve();
  await applied;
  assert.deepEqual(app.answered, [1]);
});

test('an open screen takes the press itself, and while it cannot the press waits', async () => {
  const app = phone();
  const got: number[][] = [];
  let ready = false, saved!: () => void;
  const close = app.presses.open(app.first.id, app.presses.seen(), rows => {
    if (!ready) return;
    got.push(rows.map(row => row.n));
    return new Promise(done => { saved = done; });
  });
  app.press(press(1, 'done', 'a1'));
  await app.apply();
  assert.deepEqual([got, app.left(), app.wrote], [[], 1, 0]);
  ready = true;
  const applied = app.apply();
  await null;
  assert.deepEqual([got, app.answered], [[[1]], []]);
  saved();
  await applied;
  assert.deepEqual([app.answered, app.wrote], [[1], 0]);
  close();
  app.press(press(2, 'done', 'a2'));
  await app.apply();
  assert.equal(app.wrote, 1);
});

test('a screen that read the workout before a press was saved is told of it', async () => {
  const told: number[][] = [];
  const screen = (rows: WorkoutPress[]) => { told.push(rows.map(row => row.n)); return Promise.resolve(); };
  // It opens while the press is being saved.
  const app = phone();
  app.press(press(1, 'done', 'a1'));
  const seen = app.presses.seen();
  app.during = () => { app.presses.open(app.first.id, seen, screen); };
  await app.apply();
  assert.deepEqual(told, [[1]]);
  // It read the workout before, and is there only after.
  const slow = phone();
  slow.press(press(1, 'done', 'a1'), press(2, 'done', 'a2'));
  const before = slow.presses.seen();
  await slow.apply();
  slow.presses.open(slow.first.id, before, screen);
  assert.deepEqual(told, [[1], [1, 2]]);
  // This one has them already.
  slow.presses.open(slow.first.id, slow.presses.seen(), screen);
  assert.equal(told.length, 2);
});

test('an installed app without the buttons is left alone', async () => {
  const never = () => assert.fail('nothing to save');
  for (const native of [null, {}, { workoutPresses: () => [press(1, 'done', 'a1', 1, 's s')] }]) {
    const presses = createPresses(native as Parameters<typeof createPresses>[0]);
    assert.equal(presses.waiting('s'), false);
    await presses.apply('s', never);
    presses.retry();
    presses.over('s');
  }
});

/**
 * Android goes on by itself by the same rules (WorkoutSteps.kt). Both are held to one file: here it is written, by many
 * workouts and presses, there it is read. After a change of the rules: UPDATE_PRESSES=1 node --test (this file).
 */
test('the workouts Android tries its own rules on are those of this app', () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const lines: string[] = [];
  for (let round = 0; round < 70; round++) {
    const names = ['a', 'b', 'c', 'd', 'e'].slice(0, 1 + random(5));
    const groups: Record<string, Row[]>[] = [];
    for (const name of names) {
      const rows = Array.from({ length: 1 + random(3) }, () => set([0, 20, 45][random(3)], '', ''));
      if (groups.length && random(2)) groups.at(-1)![name] = rows;
      else groups.push({ [name]: rows });
    }
    let d = begin(...groups);
    const meta = notes(d, random(3) ? {} : { a: 1 }), warm = warmupIds(meta);
    if (warm.size && random(2)) d = { ...d, selected: 'a1' };
    // Taking a check back can lead to a warm-up that is done meanwhile.
    if (warm.size && !random(3)) d = { ...mark(d, 'a1', start, warm), selected: 'a1' };
    let now = start;
    const state = () => {
      const steps = workoutSteps(d, meta, IDLE)!.split('\n').map(row => row.split('\t'));
      return [at(d, warm) ?? '', d.rest?.start ?? 0, d.rest?.end ?? 0, d.lastAction + IDLE, steps[0].slice(1).join('/'),
        steps.slice(1).map(row => row[0]).join(',')].join('|');
    };
    lines.push('W', ...workoutSteps(d, meta, IDLE)!.split('\n').map(row => 'S' + row), 'E' + state());
    for (let n = 1; n <= 12; n++) {
      now += 1 + random(30_000);
      const ids = d.blocks.flat().flatMap(ex => ex.sets.map(s => s.id)).filter(row => !warm.has(row));
      // Mostly the set to do, sometimes any other, as from an older notification.
      const id = random(6) ? at(d, warm) ?? ids[0] ?? 'none' : ids[random(ids.length)] ?? 'none';
      const kind = (['done', 'done', 'skip', 'skip', 'rest'] as const)[random(5)];
      const row = press(random(9) ? n : Math.max(1, n - 1), kind, kind === 'rest' ? String((d.rest?.start ?? 0) + (random(4) ? 0 : 1)) : id,
        random(8) ? now : now - 40_000);
      const print = random(10) ? on(d, row, meta).print : 'old';
      d = apply(d, { ...row, print }, meta);
      lines.push('P' + [row.n, row.kind, row.session, row.key, print, row.at].join('\t'), 'E' + state());
    }
  }
  const file = new URL('../../../modules/focus-live-notification/android/src/test/resources/workout-presses.txt', import.meta.url);
  const text = lines.join('\n') + '\n';
  if (process.env.UPDATE_PRESSES) writeFileSync(file, text);
  assert.equal(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), text);
  assert.equal(skip(begin({ a: [set()] }), 'a1').selected, '#p0:a1');
});
