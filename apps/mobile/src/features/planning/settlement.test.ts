import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type { Habit, HabitLog } from '@/lib/shared';

import { bindingProblem, pinnedPlanningIds } from './bindings.ts';
import { openingFor, openingStep, setPlanningEvidence, planningEvidence } from './coordination.ts';
import { unboundPlanning, type PlanningBindings } from './extras.ts';
import {
  claimSettlement, externalOutcome, finishPlanningRole, type FinishDeps, morningEvidence, releaseSettlement,
  resolveMorningSettlement, resolvePlanningRole,
} from './settlement.ts';
import { defaultPlanning, type PlanningDay } from './state.ts';

// Generic fixtures only. Never a real account's habit ids or names.
const date = '2026-12-20';
const M = '00000000-0000-4000-8000-0000000000a1';
const E = '00000000-0000-4000-8000-0000000000b2';
const habit = (id: string, patch: Partial<Habit> = {}): Habit => ({
  id, user_id: 'u', created_at: '2026-01-01T00:00:00Z', name: 'Habit ' + id.slice(-2), cadence: 'daily', target_count: 1,
  timezone: 'Asia/Seoul', start_date: '2026-01-01', archived_at: null, ...patch,
});
const log = (habitId: string, status: HabitLog['status'], count = status === 'completed' ? 1 : 0): HabitLog =>
  ({ user_id: 'u', habit_id: habitId, log_date: date, status, count, created_at: '' });
const bound: PlanningBindings = { version: 1, morningHabitId: M, eveningHabitId: E };
const enabled = { ...defaultPlanning, enabled: true, quietUntilDone: true };
const day = (status: PlanningDay['status']): PlanningDay => ({ version: 1, date, status, at: '2026-12-20T00:00:00.000Z' });

let logs: Map<string, HabitLog[]>;
let writes: unknown[];
let settles: string[];
let failSettle: boolean;
function deps(over: Partial<FinishDeps> = {}): FinishDeps {
  return {
    owner: () => 'owner', today: () => date, bindings: () => bound,
    history: id => logs.get(id),
    setLog: vars => {
      writes.push(vars);
      logs.set(vars.habitId, [log(vars.habitId, vars.status, vars.count)]);
      return true;
    },
    settle: async (_owner, _date, outcome) => {
      settles.push(outcome);
      if (failSettle) throw new Error('native');
      return { status: 'RELEASED' };
    },
    ...over,
  };
}
beforeEach(() => {
  logs = new Map([[M, []], [E, []]]);
  writes = [];
  settles = [];
  failSettle = false;
  releaseSettlement('owner', date);
});

test('external log settles once', () => {
  const habits = [habit(M), habit(E)];
  const role = () => resolvePlanningRole(bound, 'morning', habits, id => logs.get(id), date);
  assert.equal(externalOutcome(enabled, undefined, role()), undefined);
  logs.set(M, [log(M, 'completed')]);
  assert.equal(role().status, 'done');
  assert.equal(externalOutcome(enabled, undefined, role()), 'done');
  // Only one settlement per account and day, however many renders observe the log.
  assert.equal(claimSettlement('owner', date), true);
  assert.equal(claimSettlement('owner', date), false);
  // Once the planning day exists nothing else is settled; a frozen or skipped log settles as a skip.
  assert.equal(externalOutcome(enabled, day('done'), role()), undefined);
  logs.set(M, [log(M, 'frozen')]);
  assert.equal(externalOutcome(enabled, undefined, role()), 'skipped');
  // Disabled planning has no interruption to settle.
  assert.equal(externalOutcome(defaultPlanning, undefined, role()), undefined);
  // A rename keeps the binding: only the id is stored.
  const renamed = resolvePlanningRole(bound, 'morning', [habit(M, { name: 'Renamed' })], id => logs.get(id), date);
  assert.equal(renamed.name, 'Renamed');
  assert.equal(renamed.availability, 'live');
});

test('clear never rearms', async () => {
  const habits = [habit(M), habit(E)];
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps()), 'ok');
  assert.deepEqual(writes, [{ habitId: M, date, status: 'completed', count: 1 }]);
  assert.deepEqual(settles, ['done']);
  // Retrying after success neither increments nor duplicates the completion.
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps()), 'ok');
  assert.equal(writes.length, 1);
  // A skip never undoes a completion.
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'skipped', M, deps()), 'ok');
  assert.equal(writes.length, 1);
  // The owner clears the log. Achievement reopens; the planning day keeps the morning settled.
  logs.set(M, []);
  const role = resolvePlanningRole(bound, 'morning', habits, id => logs.get(id), date);
  assert.equal(role.status, 'pending');
  assert.deepEqual(resolveMorningSettlement(day('done'), role), { ready: true, settled: true });
  assert.equal(morningEvidence(date, day('done'), role).settled, true);
  assert.equal(externalOutcome(enabled, day('done'), role), undefined);
  // Partial failure: the log lands, the native release fails, and a retry only settles.
  logs.set(M, []);
  writes = [];
  failSettle = true;
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps()), 'settleFailed');
  failSettle = false;
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps()), 'ok');
  assert.equal(writes.length, 1);
  // Evening writes only its own log and never touches the morning settlement.
  settles = [];
  assert.equal(await finishPlanningRole('owner', date, 'evening', 'skipped', E, deps()), 'ok');
  assert.deepEqual(settles, []);
  assert.deepEqual(logs.get(E), [log(E, 'skipped')]);
});

test('missing history is unknown', async () => {
  const habits = [habit(M), habit(E)];
  logs.delete(M);
  const role = resolvePlanningRole(bound, 'morning', habits, id => logs.get(id), date);
  assert.equal(role.availability, 'live');
  assert.equal(role.historyReady, false);
  assert.deepEqual(resolveMorningSettlement(undefined, role), { ready: false, settled: false });
  assert.deepEqual(morningEvidence(date, undefined, role), { date, settled: false, known: false });
  assert.equal(externalOutcome(enabled, undefined, role), undefined);
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps()), 'history');
  assert.deepEqual([writes, settles], [[], []]);
  // Loading bindings or habits are unknown too, never a default.
  assert.equal(resolvePlanningRole(undefined, 'morning', habits, () => [], date).availability, 'loading');
  assert.equal(resolvePlanningRole(bound, 'morning', undefined, () => [], date).availability, 'loading');
  assert.equal(morningEvidence(date, undefined, resolvePlanningRole(undefined, 'morning', habits, () => [], date)).known, false);
  // Archived, deleted, no longer daily or unbound: no synthetic log, the 3.6.0 planning day decides.
  for (const [bindings, list, availability] of [
    [bound, [habit(M, { archived_at: '2026-12-01T00:00:00Z' })], 'archived'],
    [bound, [habit(E)], 'missing'],
    [bound, [habit(M, { target_count: 2 })], 'incompatible'],
    [unboundPlanning, habits, 'unbound'],
    [null, habits, 'unbound'],
  ] as const) {
    const state = resolvePlanningRole(bindings, 'morning', list, () => [], date);
    assert.equal(state.availability, availability);
    assert.deepEqual(resolveMorningSettlement(undefined, state), { ready: true, settled: false });
    assert.deepEqual(resolveMorningSettlement(day('skipped'), state), { ready: true, settled: true });
  }
  // A stale owner, day or binding is refused before anything is written.
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps({ today: () => '2026-12-21' })), 'stale');
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', E, deps()), 'stale');
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps({ owner: () => 'other' })), 'stale');
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps({ bindings: () => undefined })), 'stale');
  assert.deepEqual(writes, []);
  // The coordinator's evidence is per account and day; another day is unknown, no coordinator is legacy.
  setPlanningEvidence('owner', { date, settled: true, known: true, outcome: 'done' });
  assert.deepEqual(planningEvidence('owner', '2026-12-21'), { date: '2026-12-21', settled: false, known: false });
  assert.equal(planningEvidence('someone', date), undefined);
  setPlanningEvidence('owner', undefined);
  assert.equal(planningEvidence('owner', date), undefined);
});

test('release creates no log', async () => {
  const habits = [habit(M), habit(E)];
  // The safety escape goes straight to finishPlanning(owner, date, 'release'): no habit log, no planning day.
  // Afterwards the morning is exactly as unsettled as before, and nothing settles it on its own.
  const role = resolvePlanningRole(bound, 'morning', habits, id => logs.get(id), date);
  assert.deepEqual(resolveMorningSettlement(undefined, role), { ready: true, settled: false });
  assert.equal(externalOutcome(enabled, undefined, role), undefined);
  assert.deepEqual(writes, []);
  // Unbound morning: done or skip settle through the old path without inventing a log.
  const legacy = deps({ bindings: () => unboundPlanning });
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'skipped', null, legacy), 'ok');
  assert.deepEqual(writes, []);
  assert.deepEqual(settles, ['skipped']);
});

test('only an existing daily, once-a-day, unrestricted habit can be bound', () => {
  assert.equal(bindingProblem(habit(M), undefined, date, null), undefined);
  assert.equal(bindingProblem(habit(M, { archived_at: '2026-12-01T00:00:00Z' }), undefined, date, null), 'archived');
  assert.equal(bindingProblem(habit(M, { cadence: 'weekly' }), undefined, date, null), 'notDaily');
  assert.equal(bindingProblem(habit(M, { target_count: 2 }), undefined, date, null), 'notDaily');
  assert.equal(bindingProblem(habit(M, { start_date: '2026-12-21' }), undefined, date, null), 'notStarted');
  assert.equal(bindingProblem(habit(M), { weekdays: [1, 2, 3] }, date, null), 'restricted');
  assert.equal(bindingProblem(habit(M), { days: 'work' }, date, null), 'restricted');
  assert.equal(bindingProblem(habit(M), undefined, date, M), 'otherRole');
});

test('a release Android could not confirm is reported, never as success', async () => {
  const pending = deps({ settle: async (_o, _d, outcome) => { settles.push(outcome); return { status: 'RELEASE_PENDING' }; } });
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, pending), 'pending');
  assert.deepEqual(settles, ['done']);
  // The log and the planning day are kept: a later tap neither rewrites the log nor settles a second day.
  assert.equal(writes.length, 1);
  assert.equal(claimSettlement('owner', date), false);
  // No native module (web, an old APK) settles locally and is a plain success.
  releaseSettlement('owner', date);
  logs.set(M, []);
  assert.equal(await finishPlanningRole('owner', date, 'morning', 'done', M, deps({ settle: async () => null })), 'ok');
});

test('warm resume across the day boundary keeps the opening for the new day', () => {
  const yesterday = { date: '2026-12-19', settled: true, known: true };
  // The last evidence is yesterday's and known: the opening still waits for today's.
  const opening = openingFor('owner', date, yesterday);
  assert.deepEqual(opening, { owner: 'owner', date });
  assert.equal(openingStep(opening, 'owner', yesterday), 'wait');
  assert.equal(openingStep(opening, 'owner', { date, settled: false, known: false }), 'wait');
  assert.equal(openingStep(opening, 'owner', { date, settled: false, known: true }), 'retry');
  // Known evidence for the same day needs no retry; another account or a later day drops it.
  assert.equal(openingFor('owner', date, { date, settled: false, known: true }), null);
  assert.equal(openingFor('owner', date, undefined)?.date, date);
  assert.equal(openingStep(opening, 'other', { date, settled: false, known: true }), 'drop');
  assert.equal(openingStep(opening, 'owner', { date: '2026-12-21', settled: false, known: true }), 'drop');
  assert.equal(openingStep(null, 'owner', { date, settled: false, known: true }), 'none');
});

test('a pending morning from a persisted cache is unknown until a live read, offline keeps it', () => {
  const habits = [habit(M), habit(E)];
  const stale = resolvePlanningRole(bound, 'morning', habits, id => logs.get(id), date, () => false);
  assert.equal(stale.historyReady, true);
  assert.deepEqual(morningEvidence(date, undefined, stale), { date, settled: false, known: false });
  // Task run still reads the cache: only the DND start waits.
  assert.deepEqual(resolveMorningSettlement(undefined, stale), { ready: true, settled: false });
  const fresh = resolvePlanningRole(bound, 'morning', habits, id => logs.get(id), date, () => true);
  assert.deepEqual(morningEvidence(date, undefined, fresh), { date, settled: false, known: true });
  // A terminal log is never a reason to start, so the cache may settle on its own.
  logs.set(M, [log(M, 'completed')]);
  const done = resolvePlanningRole(bound, 'morning', habits, id => logs.get(id), date, () => false);
  assert.deepEqual(morningEvidence(date, undefined, done), { date, settled: true, known: true, outcome: 'done' });
  // An unbound morning keeps the 3.6.0 rule.
  assert.equal(morningEvidence(date, undefined, resolvePlanningRole(unboundPlanning, 'morning', habits, () => [], date, () => false)).known, true);
});

test('only a live or loading bound habit leaves the ordinary habit lists', () => {
  const habits = [habit(M), habit(E, { target_count: 2 })];
  // Incompatible stays an ordinary habit (with a repair row), so it never vanishes from Today.
  assert.deepEqual(pinnedPlanningIds([M, E], habits), [M]);
  assert.deepEqual(pinnedPlanningIds([M, E], undefined), [M, E]);
  assert.deepEqual(pinnedPlanningIds([null, E], [habit(E, { archived_at: '2026-12-01T00:00:00Z' })]), []);
  assert.deepEqual(pinnedPlanningIds([M, null], []), []);
});
