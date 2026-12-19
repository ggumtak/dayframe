import type { Habit, HabitLog } from '@/lib/shared';

import { stillCompatible } from './bindings.ts';
import type { PlanningEvidence } from './coordination.ts';
import { boundHabitId, type PlanningBindings, type PlanningRole } from './extras.ts';
import type { PlanningDay, PlanningSettings } from './state.ts';

export type RoleAvailability = 'unbound' | 'loading' | 'live' | 'archived' | 'missing' | 'incompatible';
export type RoleStatus = 'pending' | 'done' | 'skipped' | 'frozen';
export type RoleState = {
  role: PlanningRole;
  id: string | null;
  /** The habit's current name, so a rename keeps working. */
  name?: string;
  availability: RoleAvailability;
  /** True only with proven history coverage for `date`. An empty recent-log query is not proof. */
  historyReady: boolean;
  /**
   * The history is a live server read, or the phone is offline. A persisted cache can miss a completion logged
   * elsewhere since the last fetch, so a pending status only starts quiet once this is true.
   */
  fresh: boolean;
  status: RoleStatus;
};

/**
 * `bindings`: undefined while the companion record is loading, null when it can't be used (quarantined or
 * unreadable), which falls back to the 3.6.0 planning entry exactly like an unbound role.
 */
export function resolvePlanningRole(bindings: PlanningBindings | null | undefined, role: PlanningRole,
  habits: readonly Habit[] | undefined, history: (id: string) => readonly HabitLog[] | undefined, date: string,
  fresh: (id: string) => boolean = () => true): RoleState {
  const id = bindings === undefined ? null : boundHabitId(bindings ?? undefined, role);
  const state: RoleState = { role, id, availability: 'unbound', historyReady: false, fresh: false, status: 'pending' };
  if (bindings === undefined) return { ...state, availability: 'loading' };
  if (!id) return state;
  if (!habits) return { ...state, availability: 'loading' };
  const habit = habits.find(h => h.id === id);
  if (!habit) return { ...state, availability: 'missing' };
  const named = { ...state, name: habit.name };
  if (habit.archived_at) return { ...named, availability: 'archived' };
  if (!stillCompatible(habit)) return { ...named, availability: 'incompatible' };
  const logs = history(id);
  if (!logs) return { ...named, availability: 'live' };
  const log = logs.find(item => item.log_date === date);
  const status: RoleStatus = log?.status === 'completed' ? log.count >= 1 ? 'done' : 'pending'
    : log?.status === 'skipped' ? 'skipped' : log?.status === 'frozen' ? 'frozen' : 'pending';
  return { ...named, availability: 'live', historyReady: true, fresh: fresh(id), status };
}

export type MorningSettlement = {
  /** False while a bound habit's state is still unknown: never start DND or block on a guess. */
  ready: boolean;
  /** The interruption is over for the day: DND released, the task run may start. */
  settled: boolean;
};

/**
 * The habit log owns achievement. A planning day is a monotonic safety settlement: a cleared log never rearms it.
 * Unbound or unavailable roles fall back to the planning day alone, exactly as in 3.6.0.
 */
export function resolveMorningSettlement(day: PlanningDay | undefined, role: RoleState): MorningSettlement {
  if (day) return { ready: true, settled: true };
  if (role.availability === 'loading') return { ready: false, settled: false };
  if (role.availability !== 'live') return { ready: true, settled: false };
  if (!role.historyReady) return { ready: false, settled: false };
  return { ready: true, settled: role.status !== 'pending' };
}

/**
 * What the native sync sees. A pending morning read only from a persisted cache is not yet known while online:
 * the habit may have been logged elsewhere since the last fetch. The opening retries once the fetch lands.
 */
export function morningEvidence(date: string, day: PlanningDay | undefined, role: RoleState): PlanningEvidence {
  const { ready, settled } = resolveMorningSettlement(day, role);
  const known = ready && (settled || role.availability !== 'live' || role.fresh);
  const outcome = day || !settled ? undefined : role.status === 'done' ? 'done' : 'skipped';
  return outcome ? { date, settled, known, outcome } : { date, settled, known };
}

/**
 * A completion, skip or freeze logged elsewhere (another phone, MCP, the habit tab) settles the morning once
 * the history proves it. Never writes a log from a planning day, and never reopens a settled day.
 */
export function externalOutcome(settings: PlanningSettings | undefined, day: PlanningDay | undefined, role: RoleState):
  PlanningDay['status'] | undefined {
  if (!settings?.enabled || day || role.availability !== 'live' || !role.historyReady || role.status === 'pending') return;
  return role.status === 'done' ? 'done' : 'skipped';
}

// One settlement per account and day, shared by the planning screen, Today and the bridge.
const claims = new Set<string>();
export function claimSettlement(owner: string, date: string) {
  const key = owner + '\n' + date;
  if (claims.has(key)) return false;
  claims.add(key);
  return true;
}
export function releaseSettlement(owner: string, date: string) {
  claims.delete(owner + '\n' + date);
}

export type HabitLogWrite = { habitId: string; date: string; status: 'completed' | 'skipped'; count: number };
export type FinishDeps = {
  owner: () => string | undefined;
  today: () => string;
  bindings: () => PlanningBindings | null | undefined;
  history: (habitId: string, date: string) => readonly HabitLog[] | undefined;
  /** The persisted habit mutation queue. False when it refused to queue the write. */
  setLog: (vars: HabitLogWrite) => boolean;
  /** The existing morning settlement: native release plus the durable planning day. Resolves to the device. */
  settle: (owner: string, date: string, outcome: PlanningDay['status']) => Promise<{ status: string } | null | undefined>;
};
/** `pending`: saved, but Android could not confirm DND was released (3.6.0's planningPending). */
export type FinishResult = 'ok' | 'pending' | 'stale' | 'history' | 'logFailed' | 'settleFailed';

/**
 * Done or skip for one role. The habit log is written once through the persisted mutation queue (an explicit
 * count, never an increment), then a morning is settled through `finishPlanning`. A retry after a partial
 * failure finds the log already there and only settles. Evening never touches the morning settlement.
 */
export async function finishPlanningRole(owner: string, date: string, role: PlanningRole, outcome: PlanningDay['status'],
  expectedHabitId: string | null, deps: FinishDeps): Promise<FinishResult> {
  if (!owner || deps.owner() !== owner || deps.today() !== date) return 'stale';
  const bindings = deps.bindings();
  if (bindings === undefined || boundHabitId(bindings ?? undefined, role) !== expectedHabitId) return 'stale';
  if (expectedHabitId) {
    const logs = deps.history(expectedHabitId, date);
    if (!logs) return 'history';
    const log = logs.find(item => item.log_date === date);
    const done = log?.status === 'completed' && log.count >= 1;
    const excused = log?.status === 'skipped' || log?.status === 'frozen';
    // An explicit skip never undoes a completion.
    const write = outcome === 'done' ? !done : !done && !excused;
    if (write && !deps.setLog({ habitId: expectedHabitId, date, status: outcome === 'done' ? 'completed' : 'skipped',
      count: outcome === 'done' ? 1 : 0 })) return 'logFailed';
  } else if (role === 'evening') return 'stale';
  if (role === 'evening') return 'ok';
  claimSettlement(owner, date);
  try {
    const device = await deps.settle(owner, date, outcome);
    return device?.status === 'RELEASE_PENDING' ? 'pending' : 'ok';
  } catch {
    releaseSettlement(owner, date);
    return 'settleFailed';
  }
}
