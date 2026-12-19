import assert from 'node:assert/strict';
import test from 'node:test';
import { archive, isWorkoutKey, lift, openDraft, readWorkoutPage, liveKey } from '../packages/shared/workout.ts';
import {
  type DayRef, dayKey, encodeProgramDraft, encodeProgramPage, groupsKey, indexKey, isProgramKey, logKey, maxKey,
  type ProgramDay, type ProgramDraft, ProgramError, type ProgramIndex, programLimits, type ProgramRows, type ProgramTemplate,
  type Readiness, readinessKey, readProgramDraft, readProgramPage, type SessionLog, type SetGroup, templateKey, validRpe,
} from '../packages/shared/workoutProgram.ts';
import { mergeProgramPages, resolveRow } from '../packages/shared/workoutProgramMerge.ts';
import { activateProgram, afterFinish, emptyIndex, firstDay, jumpTo, nextDay, registerProgram } from '../packages/shared/workoutProgress.ts';

const start = Date.UTC(2026, 3, 2), date = '2026-04-02';
const group: SetGroup = { id: 'g', kind: 'top', sets: 1, reps: { min: 3, max: 6 }, targetRpe: 7.5 };
function makeTemplate(id = 'x'): ProgramTemplate {
  const days: ProgramDay[] = [];
  for (let block = 1; block <= 3; ++block) for (let week = 1; week <= 4; ++week) for (let day = 1; day <= 6; ++day) {
    const ref = { block, week, day } as DayRef;
    days.push({ ...ref, optional: day > 4, items: [
      { type: 'exercise', id: dayKey(ref), name: 'Moon spool', groups: [group] },
    ] });
  }
  return { version: 1, id, name: 'Orbit', importedAt: start, days: days.reverse() };
}
const template = makeTemplate(), initial = registerProgram(emptyIndex(), template, 'initial');
const log: SessionLog = {
  id: 's', start, end: start + 123, name: 'Orbit', date,
  program: { id: template.id, day: firstDay(), expectedCursorId: 'initial' },
  blocks: [[{ name: 'Moon spool', id: 'm', groups: [group], sets: [
    { id: 'set', groupId: 'g', kg: '1.25', reps: '4', actualRpe: 8.5, restSeconds: 80, done: true },
  ] }]],
};
const rows = <T extends SessionLog|Readiness>(...values: T[]): ProgramRows<T> => ({ version: 1, rows: values });

test('new records have disjoint, RPC-compatible keys and versioned payloads', () => {
  for (const key of [indexKey, templateKey('a-1'), maxKey, readinessKey(date), logKey(start), logKey(start, 1, true), groupsKey]) {
    assert.ok(isProgramKey(key) && !isWorkoutKey(key));
    assert.match(key, /^dayframe-[a-z0-9-]{1,119}$/);
    assert.throws(() => readProgramPage(key, '{"version":2,"rows":[]}'), ProgramError);
    assert.throws(() => readProgramPage(key, '{"version":1,"rows":[],"future":false}'), ProgramError);
    assert.throws(() => readProgramPage(key, 'bad'), ProgramError);
  }
  for (const key of [templateKey('../'), templateKey('a'.repeat(65)), logKey(start, -1), readinessKey('2025-13'), '.active']) {
    assert.ok(!isProgramKey(key));
  }
  assert.deepEqual(readProgramPage(indexKey, encodeProgramPage(indexKey, initial)), initial);
  assert.deepEqual(readProgramPage(templateKey('x'), encodeProgramPage(templateKey('x'), template)), template);
  assert.throws(() => encodeProgramPage(templateKey('y'), template));
  assert.throws(() => encodeProgramPage(indexKey, { ...initial, activeId: 'missing' }));
  assert.throws(() => encodeProgramPage(indexKey, { ...initial, progress: [] }));
});

test('a template requires all 48 core days, unique references and bounded UTF-8 text', () => {
  const key = templateKey('x');
  const invalid = (days: ProgramDay[]) => assert.throws(() => encodeProgramPage(key, { ...template, days }));
  const days = template.days.filter(d => !d.optional);
  encodeProgramPage(key, { ...template, days });
  invalid(days.slice(1));
  invalid([...days, days[0]]);
  invalid([{ ...days[0], optional: true }, ...days.slice(1)]);
  invalid([{ ...days[0], items: [] }, ...days.slice(1)]);
  invalid([{ ...days[0], items: days[1].items }, ...days.slice(1)]);
  invalid(days.map(d => ({ ...d, items: [{ type: 'note', id: dayKey(d), text: '글'.repeat(programLimits.text) }] })));
  assert.throws(() => readProgramPage(key, ' '.repeat(programLimits.templateBytes + 1)), /limit/);
});

test('set kinds, rep targets, actual effort and rest are independently validated', () => {
  for (let n = 2; n <= 20; ++n) assert.ok(validRpe(n / 2));
  for (const n of [0, 0.5, 10.5, 1.25, '1', NaN, Infinity]) assert.ok(!validRpe(n));
  const key = logKey(start);
  const ex = log.blocks[0][0];
  const withGroup = (next: object, result: object = {}) => rows({ ...log, blocks: [[{
    ...ex, groups: [{ ...group, ...next }], sets: [{ ...ex.sets[0], ...result }],
  }]] });
  for (const kind of ['warmup', 'work', 'top', 'backoff']) {
    for (const reps of [8, { min: 8, max: 12 }, null]) encodeProgramPage(key, withGroup({ kind, reps }));
  }
  const timed = withGroup({ reps: { seconds: 30 } }, { reps: '', actualSeconds: 29, actualRpe: null });
  assert.deepEqual(readProgramPage(key, encodeProgramPage(key, timed)), timed);
  for (const g of [{ reps: 0 }, { reps: { min: 9, max: 7 } }, { reps: { seconds: -1 } }, { kind: 'other' },
    { sets: 101 }, { sets: 0 }, { targetRpe: 7.1 }, { restSeconds: -1 }]) {
    assert.throws(() => encodeProgramPage(key, withGroup(g)));
  }
  for (const s of [{ actualSeconds: 1 }, { actualRpe: 3.6 }, { kg: 'x' }, { reps: '-1' }, { groupId: 'other' }]) {
    assert.throws(() => encodeProgramPage(key, withGroup({}, s)));
  }
  assert.throws(() => encodeProgramPage(logKey(1), rows(log)));
  assert.throws(() => encodeProgramPage(key, rows(log, log)));
  assert.throws(() => encodeProgramPage(key, { version: 1, rows: [], conflicts: [log] }));
});

test('scores, positive measurements and real calendar dates only', () => {
  const key = readinessKey(date);
  const reading = { id: 'a', date, bodyweightKg: 70.3, nutrition: 1, sleep: 10 } as const;
  encodeProgramPage(key, rows(reading));
  for (const bad of [{ sleep: 4.5 }, { date: '2026-04-31' }, { date: '2026-05-01' }, { nutrition: 0 }, { bodyweightKg: 0 }]) {
    assert.throws(() => readProgramPage(key, JSON.stringify({ version: 1, rows: [{ ...reading, ...bad }] })));
  }
  for (const bad of [{}, { squatKg: -2 }, { benchKg: 0 }, { deadliftKg: 3000 }, { sleep: 1 }]) {
    assert.throws(() => readProgramPage(maxKey, JSON.stringify({ version: 1, rows: [{ id: 'a', date, ...bad }] })));
  }
  encodeProgramPage(maxKey, { version: 1, rows: [{ id: 'a', date, benchKg: 5.5 }] });
});

test('the local draft preserves v1 rest, memo and undo while matching new results by exercise and set IDs', () => {
  const draft = openDraft(null, true, [], start);
  const set = lift();
  draft.blocks = [[{ name: 'Moon spool', memo: 'still', note: 'slow', id: 'ex', sets: [set] }]];
  draft.selected = set.id;
  draft.rest = { from: set.id, start, end: start + 100 };
  draft.undo = { id: set.id, lastAction: start, rest: null, selected: null };
  const value: ProgramDraft = { version: 1, draft, program: log.program, date, exercises: [
    { id: 'ex', groups: [group], sets: [{ id: set.id, groupId: 'g', actualRpe: 5.5 }] },
  ] };
  const raw = encodeProgramDraft(value);
  assert.deepEqual(readProgramDraft(raw), value);
  readWorkoutPage(liveKey, { version: 1, live: JSON.parse(raw).draft });
  const invalid = JSON.parse(raw);
  invalid.exercises[0].sets[0].id = 'mismatched';
  assert.throws(() => readProgramDraft(JSON.stringify(invalid)));
  const basis = archive(draft, false, start);
  const extra = { ...log, id: basis.id, name: draft.name, end: start, basis };
  delete extra.program;
  assert.throws(() => encodeProgramPage(logKey(start, 0, true), rows(extra)));
});

test('progress visits four mandatory days per week, supports optional detours, and stops after block three', () => {
  let ref: DayRef | null = firstDay(), count = 0;
  while (ref) {
    assert.equal(ref.block, Math.floor(count / 16) + 1);
    assert.equal(ref.week, Math.floor(count / 4) % 4 + 1);
    assert.equal(ref.day, count++ % 4 + 1);
    ref = nextDay(template, ref);
  }
  assert.equal(count, 48);
  const fourth: DayRef = { block: 1, week: 4, day: 4 };
  const fifth = nextDay(template, fourth, 5)!;
  assert.equal(fifth.day, 5);
  const sixth = nextDay(template, fifth, 6)!;
  assert.deepEqual(nextDay(template, sixth), { block: 2, week: 1, day: 1 });
  assert.throws(() => nextDay(template, firstDay(), 5));
  assert.throws(() => nextDay({ ...template, days: template.days.filter(d => !d.optional) }, fourth, 5));
});

test('switching profiles, jumps and replay cannot advance a different cursor', () => {
  const twice = registerProgram(initial, makeTemplate('y'), 'b');
  const moved = afterFinish(twice, template, log);
  assert.equal(moved.activeId, 'y');
  assert.equal(moved.progress[0].next?.day, 2);
  assert.equal(moved.progress[1].next?.day, 1);
  assert.equal(afterFinish(moved, template, log), moved);
  const jump = jumpTo(initial, template, { block: 3, week: 2, day: 6 }, 'initial', 'jump');
  assert.equal(afterFinish(jump, template, log), jump);
  assert.throws(() => jumpTo(jump, template, firstDay(), 'initial', 'stale'));
  assert.equal(activateProgram(moved, null).activeId, null);
  assert.throws(() => registerProgram(initial, template, 'b'));
  assert.throws(() => activateProgram(initial, 'y'));
});

test('concurrent jumps remain recoverable while duplicate advances coalesce', () => {
  const a = afterFinish(initial, template, log);
  const b = afterFinish(initial, template, { ...log, id: 'second' });
  assert.deepEqual(mergeProgramPages(initial, a, b), b);
  const jump = jumpTo(initial, template, { block: 3, week: 2, day: 6 }, 'initial', 'jump');
  const both = mergeProgramPages(initial, a, jump) as ProgramIndex;
  assert.deepEqual(both.progress, jump.progress);
  assert.deepEqual(both.otherProgress, a.progress);
  assert.deepEqual(mergeProgramPages(initial, a, both), both);
  assert.ok(!jumpTo(both, template, firstDay(), 'jump', 'resolved').otherProgress);
  const left = registerProgram(initial, makeTemplate('left'), 'l');
  const right = registerProgram(initial, makeTemplate('right'), 'r');
  const merged = mergeProgramPages(initial, left, right) as ProgramIndex;
  assert.equal(merged.programs.length, 3);
  assert.equal(merged.activeId, 'right');
  assert.deepEqual(merged.otherActiveIds, ['left']);
  assert.throws(() => mergeProgramPages(undefined, template, { ...template, name: 'different' }));
});

test('disjoint set and readiness fields merge, incompatible sessions keep a single recoverable copy', () => {
  const edit = (kg: string, actualRpe: 7|8.5, name = 'Moon spool') => {
    const v = structuredClone(log);
    v.blocks[0][0].name = name;
    Object.assign(v.blocks[0][0].sets[0], { kg, actualRpe });
    return v;
  };
  const a = edit('4', 8.5), b = edit('1.25', 7);
  assert.deepEqual(mergeProgramPages(rows(log), rows(a), rows(b)), rows(edit('4', 7)));
  for (const other of [edit('5', 8.5), edit('1.25', 7, 'Lunar hook')]) {
    const both = mergeProgramPages(rows(log), rows(a), rows(other)) as ProgramRows;
    assert.deepEqual(both, { ...rows(other), conflicts: [a] });
    assert.deepEqual(resolveRow(both, a), rows(a));
    assert.deepEqual(mergeProgramPages(rows(log), rows(a), both), both);
  }
  const reading = { id: 'xyz', date, sleep: 5 } as const;
  assert.deepEqual(mergeProgramPages(rows(reading), rows({ ...reading, sleep: 6 }), rows({ ...reading, stress: 2 })),
    rows({ ...reading, sleep: 6, stress: 2 }));
});

test('deletion beats an offline edit, restore never silently resurrects or replaces history', () => {
  const removed: ProgramRows = { version: 1, rows: [{ id: log.id, deleted: true }] };
  const edited = { ...log, end: start + 1000 };
  const expected = { ...removed, conflicts: [edited] };
  assert.deepEqual(mergeProgramPages(rows(log), removed, rows(edited)), expected);
  assert.deepEqual(mergeProgramPages(rows(log), rows(edited), removed), expected);
  assert.deepEqual(mergeProgramPages(undefined, rows(edited), removed, true), expected);
  assert.deepEqual(mergeProgramPages(undefined, removed, rows(edited), true), rows(edited));
  const backup = rows(edited, { ...log, id: 'old' });
  const restored = mergeProgramPages(undefined, backup, rows(log), true);
  assert.deepEqual(restored, { ...rows(log, { ...log, id: 'old' }), conflicts: [edited] });
  assert.deepEqual(mergeProgramPages(undefined, backup, restored, true), restored);
});
