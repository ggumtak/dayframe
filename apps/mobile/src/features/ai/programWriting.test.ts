import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';
import { type Entry, monthKey, readWorkout } from '../../../../../packages/shared/workout.ts';
import { type DayRef, indexKey, logKey, type ProgramTemplate, templateKey } from '../../../../../packages/shared/workoutProgram.ts';
import { setSessionMemo } from '../../../../../packages/shared/workoutWriting.ts';
import { history, saveEntry } from '../workout/state.ts';
import { programAi } from '../workout/program/copy.ts';
import { type WorkoutPair } from '../workout/program/regular.ts';
import { programPages } from '../workout/program/replica.ts';
import { addProgram, createProgramHistorySelector, extraFor, maximaOf, programIndex, readinessOf, saveMax } from '../workout/program/state.ts';
import { programAttachment } from './programWriting.ts';
import { parseCommandReply } from './schemas.ts';
import { attachmentExcerpt, type Workspace, workspacePrompt } from './workspaceCommands.ts';
import { DEFAULT_TAB_BAR } from '../settings/tabBar.ts';

const owner = 'paper', date = '2026-01-14', now = Date.parse(date + 'T08:00Z');
const sessions = createProgramHistorySelector();
function fixture(): WorkoutPair {
  const template: ProgramTemplate = { id: 'orb', name: 'Silver paper', importedAt: now, version: 1,
    home: { goals: 'unattached-goal' },
    days: Array.from({ length: 48 }, (_, i) => ({
      ...{ block: Math.floor(i / 16) + 1, week: Math.floor(i / 4) % 4 + 1, day: i % 4 + 1 } as DayRef,
      optional: false, items: [
        { type: 'exercise', id: 'e' + i, name: 'Orbit fold', groups: [
          { id: 'a', sets: 1, reps: 4, targetRpe: 7.5, kind: 'top' },
          { id: 'b', sets: 2, reps: { seconds: 30 }, targetRpe: null, kind: 'backoff' },
        ] },
        { type: 'note', id: 'n' + i, text: 'note-' + i },
      ],
    })),
  };
  return { programs: addProgram(new Map(), { template, readiness: [], maxima: [] }, 'first'), workouts: new Map() };
}
const attach = (p: WorkoutPair) => programAttachment(p, owner, date, 'UTC', 0, 'monday', undefined, now);
function workspace(attachment?: Workspace['attachment']): Workspace {
  return { origin: { screen: 'workout' }, attachment, tabs: DEFAULT_TAB_BAR, guide: [], tasks: [], habits: [],
    lists: [], filters: [], diaries: [], mistakes: [], insights: [], shareWriting: false,
    focus: { paused: false, rest: false, mode: 'timer', minutes: 20, name: '', totalMinutes: 0, count: 0 } };
}
function command(target_id: string, workout_action: string, params: Record<string, string> = {}) {
  return { kind: 'set_workout_program', target_id,
    params: Object.entries({ workout_action, ...params }).map(([key, value]) => ({ key, value })) };
}
function parse(attachment: Workspace['attachment'], ...actions: object[]) {
  const result = parseCommandReply({ intent: 'apply', reply: 'review', actions }, {
    today: Temporal.PlainDate.from(date), workspace: workspace(attachment), habitIds: [], listNames: [], taskIds: [],
  })!;
  assert.equal(result.autoAdd, undefined);
  return result.actions[0]?.operation;
}
function preview(p: WorkoutPair, ...args: Parameters<typeof command>) {
  const op = parse(attach(p), command(...args));
  assert.ok(op?.kind === 'set_workout_program' && op.title && op.detail);
  return op;
}
const set = { date, set: '1', reps: '5', kg: '24.5', rpe: '8.5' };

test('explicit attachment contains one plan, four-week comparison and no local guard, other notes or home', () => {
  const p = fixture();
  const link = attach(p);
  const prompt = workspacePrompt(workspace(link));
  assert.match(prompt, /Orbit fold/);
  assert.match(prompt, /note-0/);
  assert.equal(link.record.fourWeeks.length, 1);
  assert.equal((link.record.fourWeeks[0].rows as unknown[]).length, 4);
  assert.doesNotMatch(prompt, /note-1|unattached-goal|expectedCursorId|cursorId|template-orb/);
  assert.doesNotMatch(workspacePrompt(workspace()), /Orbit fold/);
  const cmd = command('slot-0', 'set', set);
  assert.equal(parse(undefined, cmd), undefined);
  assert.equal(parse({ ...link, record: { padding: 'x'.repeat(16000), ...link.record } }, cmd), undefined);
  assert.equal(parse(link, { ...cmd, params: [...cmd.params, ...cmd.params] }), undefined);
  assert.equal(parse(link, cmd, cmd), undefined);
  assert.equal(parse(link, { kind: 'add_task', target_id: '', params: [{ key: 'title', value: 'not allowed' }] }), undefined);
  assert.equal(attachmentExcerpt(link).truncated, false);
});

test('program commands log a partial day, correct timed sets and memo, then advance once with an exact preview', () => {
  const p = fixture();
  const op = preview(p, 'slot-0', 'set', set);
  assert.match(op.detail, /24.5/);
  assert.match(op.detail, /8.5/);
  assert.equal(sessions(p.programs).length, 0);
  const first = op.apply(p, owner, date);
  assert.equal(first.workouts.size, 0);
  assert.equal(programIndex(first.programs).progress[0].next?.day, 1);
  const second = preview(first, 'slot-0', 'set', { date, set: '2', seconds: '28', rpe: '7' }).apply(first, owner, date);
  const third = preview(second, 'slot-0', 'memo', { date, diary_content: 'paper note' }).apply(second, owner, date);
  const [log] = sessions(third.programs);
  const ex = log.blocks[0][0];
  assert.equal(ex.memo, 'paper note');
  assert.deepEqual(ex.sets.map(s => s.actualRpe), [8.5, 7, null]);
  assert.equal(ex.sets[1].actualSeconds, 28);
  assert.equal(ex.sets[1].reps, '');
  assert.equal(ex.sets[2].done, false);
  const advance = preview(third, 'orb', 'advance');
  const after = advance.apply(third, owner, date);
  assert.equal(programIndex(after.programs).progress[0].next?.day, 2);
  assert.equal(attach(after).record.doneToday, true);
  assert.throws(() => advance.apply(after, owner, date));
  assert.equal(parse(attach(after), command('orb', 'advance')), undefined);
  assert.equal(attach(after).record.today.length, 0);
  const jump = preview(after, 'orb', 'jump', { block: '2', week: '3', day: '4' }).apply(after, owner, date);
  assert.deepEqual(programIndex(jump.programs).progress[0].next, { block: 2, week: 3, day: 4 });
  assert.equal(sessions(jump.programs).length, 1);
});

test('what is said after saving names what was done, and only a set speaks of a workout record', () => {
  const p = fixture(), first = preview(p, 'slot-0', 'set', set), logged = first.apply(p, owner, date);
  const said = {
    readiness: preview(p, date, 'readiness', { overall: '6' }), max: preview(p, date, 'max', { squatKg: '50' }),
    jump: preview(p, 'orb', 'jump', { block: '2', week: '3', day: '4' }), advance: preview(logged, 'orb', 'advance'),
    newLog: first, editLog: preview(logged, 'slot-0', 'set', { ...set, reps: '6' }), memo: preview(logged, 'slot-0', 'memo', { date, diary_content: '가볍게' }),
  };
  for (const [key, op] of Object.entries(said)) {
    assert.equal(op.saved, programAi.saved[key as keyof typeof said], key);
    assert.equal(/운동 기록/.test(op.saved), key === 'newLog' || key === 'editLog', key);
  }
});

test('invalid fields, hidden targets, unsafe changes and writes crossing accounts or days fail closed', () => {
  const p = fixture();
  const link = attach(p);
  for (const invalid of [{ rpe: '7.1' }, { set: '0' }, { set: '2' }, { kg: '-1' }, { date: '2026-02-02' },
    { set_kind: 'bad' }, { seconds: '2' }, { set: '3', seconds: '30' }]) {
    assert.equal(parse(link, command('slot-0', 'set', { ...set, ...invalid })), undefined);
  }
  assert.equal(parse(link, command('slot-4', 'set', set)), undefined);
  assert.equal(parse(link, command('orb', 'jump', { block: '1', week: '1', day: '5' })), undefined);
  assert.equal(parse(link, command('orb', 'advance')), undefined);
  const op = preview(p, 'slot-0', 'set', set);
  assert.throws(() => op.apply(p, 'other', date));
  assert.throws(() => op.apply(p, owner, '2026-01-15'));
  const changed = { ...p, programs: saveMax(p.programs, { date, id: 'a', benchKg: 51 }) };
  assert.throws(() => op.apply(changed, owner, date));
  assert.throws(() => attach({ ...p, programs: new Map(p.programs).set(indexKey, { revision: 2, base: '{}' }) }));
});

test('readiness and max are validated, append only, and survive an offline replay and independent device write', () => {
  const p = fixture();
  assert.equal(parse(attach(p), command(date, 'readiness', { overall: '0' })), undefined);
  assert.equal(parse(attach(p), command(date, 'max', { squatKg: '0' })), undefined);
  const left = preview(p, date, 'readiness', { overall: '6', fatigue: '4', bodyweightKg: '51.5' }).apply(p, owner, date);
  const right = preview(p, date, 'readiness', { motivation: '8' }).apply(p, owner, date);
  const max = preview(left, date, 'max', { deadliftKg: '81' }).apply(left, owner, date);
  const saved = [...right.programs].filter(([k]) => !p.programs.has(k)).map(([record_key, r]) =>
    ({ record_key, payload: r.pending, revision: 1 }));
  const merged = programPages.receivePages(max.programs, saved, new Map());
  assert.equal(readinessOf(merged, date).length, 2);
  assert.equal(maximaOf(merged)[0].deadliftKg, 81);
  assert.equal(attach({ ...max, programs: merged }).record.previous.overall, 6);
});

test('program switch keeps each cursor and regular annotations round-trip v1 memo-only edits', () => {
  let p = fixture();
  const template = JSON.parse(p.programs.get(templateKey('orb'))!.pending!) as ProgramTemplate;
  p.programs = addProgram(p.programs, { template: { ...template, id: 'sun', name: 'Paper sun' }, readiness: [], maxima: [] }, 'sun1', false);
  p = preview(p, 'sun', 'activate').apply(p, owner, date);
  assert.equal(programIndex(p.programs).activeId, 'sun');
  const entry: Entry = { id: 'x', start: now, end: now + 1, name: 'Emerald fold',
    blocks: [[['Comet fold', [['10', '2', 30, true], ['12', '5', 40, true]]]]] };
  p.workouts = saveEntry(p.workouts, entry);
  const index = programIndex(p.programs);
  const id = attach(p).record.routines[0].target_id;
  const op = preview(p, id, 'set', { ...set, set_kind: 'top' });
  const result = op.apply(p, owner, date);
  const [v1] = history(result.workouts);
  assert.deepEqual(v1.blocks[0][0][1][0], ['24.5', '5', 30, true]);
  readWorkout(monthKey(now), { version: 1, rows: [v1] });
  assert.equal(extraFor(result.programs, v1)?.blocks[0][0].sets[0].actualRpe, 8.5);
  assert.equal(result.programs.has(logKey(now)), false);
  const revised = setSessionMemo(v1, { name: 'Comet fold', block: 0, exercise: 0 }, 'legacy note');
  const legacy = { ...result, workouts: saveEntry(result.workouts, revised, v1) };
  const updated = preview(legacy, id, 'set', { date, set: '2', rpe: '9' }).apply(legacy, owner, date);
  const ex = extraFor(updated.programs, revised)!.blocks[0][0];
  assert.equal(ex.memo, 'legacy note');
  assert.deepEqual(ex.sets.map(s => s.actualRpe), [8.5, 9]);
  assert.equal(programIndex(updated.programs), index);
});
