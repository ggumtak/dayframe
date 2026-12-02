/** What a routine run needs to know about one habit. */
export interface PlanHabit {
  id: string;
  name: string;
  /** The habit this one starts after, if any. */
  after?: string;
  /** The app to open while it runs. */
  app?: string;
  /** Its length in minutes; absent means it lasts until the owner marks it done. */
  minutes?: number;
  /** False when it is not for today (출근 / 쉬는 날) or is already done today. */
  open: boolean;
}

export interface RunStep { id: string; name: string; app: string; seconds: number }

/**
 * The routines a run goes through when started at `startId`: that habit, then whatever is set to start after
 * it, and so on down the chain. Habits that are not open today are passed over, but the chain goes on through
 * them. Where several habits follow the same one, they are taken in the order given.
 */
export function runSteps(startId: string, habits: readonly PlanHabit[]): RunStep[] {
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const steps: RunStep[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    const habit = byId.get(id);
    if (!habit || seen.has(id)) return;
    seen.add(id);
    if (habit.open) {
      steps.push({ id: habit.id, name: habit.name, app: habit.app ?? '', seconds: Math.max(0, Math.round((habit.minutes ?? 0) * 60)) });
    }
    for (const next of habits) if (next.after === id) visit(next.id);
  };
  visit(startId);
  return steps;
}

/** Where the 기상 루틴 starts: habits set to start "after waking" (`HabitMeta.after`). Same value as habits/chain `WAKE`. */
export const WAKE_ANCHOR = 'wake';

/**
 * What 오늘's routine bar can offer. `wakeOpen`: how many habits of the 기상 루틴 (those starting after waking and
 * their chains) are still open today. `startable`: the routines a run can start from, given only when runs are possible
 * on this device (`appRuns`) and some habit has an app or a length set. Nothing to offer means no bar at all.
 */
export function routineBarChoices(
  habits: readonly PlanHabit[], { wake = true, appRuns }: { wake?: boolean; appRuns: boolean },
): { wakeOpen: number; startable: PlanHabit[] } {
  const wakeIds = new Set<string>();
  if (wake) {
    for (const root of habits) {
      if (root.after === WAKE_ANCHOR) for (const step of runSteps(root.id, habits)) wakeIds.add(step.id);
    }
  }
  const configured = appRuns && habits.some((habit) => !!habit.app || !!habit.minutes);
  return { wakeOpen: wakeIds.size, startable: configured ? habits.filter((habit) => habit.open) : [] };
}

/** "25분", "1시간 30분", or "직접 완료" for a routine without a set length. */
export function stepLengthLabel(minutes: number | undefined): string {
  if (!minutes) return '직접 완료';
  if (minutes < 60) return `${minutes}분`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}시간 ${minutes % 60}분` : `${minutes / 60}시간`;
}

export interface DoneStep { id: string; startedAt: number; endedAt: number; seconds: number }

/** Reads what the native side kept; anything malformed is dropped. */
export function parseDone(raw: string | null | undefined): DoneStep[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is DoneStep => !!item && typeof item === 'object'
      && typeof (item as DoneStep).id === 'string' && Number.isFinite((item as DoneStep).startedAt)
      && Number.isFinite((item as DoneStep).endedAt));
  } catch {
    return [];
  }
}

export interface RunState {
  active: boolean; index: number; total: number; id: string; name: string; app: string;
  startedAt: number; endsAt: number; next: string;
  /** When the routine in progress was paused (0: running). */
  pausedAt: number;
  /** A paused timed routine's time left, in ms. */
  remaining: number;
}

export const IDLE_RUN: RunState = {
  active: false, index: 0, total: 0, id: '', name: '', app: '', startedAt: 0, endsAt: 0, next: '', pausedAt: 0, remaining: 0,
};

export function parseRunState(raw: string | null | undefined): RunState {
  try {
    const value = JSON.parse(raw ?? '{}') as Partial<RunState> | null;
    if (!value?.active || typeof value.id !== 'string') return IDLE_RUN;
    return {
      active: true, index: Number(value.index) || 0, total: Number(value.total) || 1, id: value.id, name: String(value.name ?? ''),
      app: String(value.app ?? ''), startedAt: Number(value.startedAt) || 0, endsAt: Number(value.endsAt) || 0, next: String(value.next ?? ''),
      pausedAt: Number(value.pausedAt) || 0, remaining: Math.max(0, Number(value.remaining) || 0),
    };
  } catch {
    return IDLE_RUN;
  }
}

/**
 * Seconds the routine bar shows at `now`: time left of a timed routine, or time spent on one that lasts until 완료.
 * Paused, the clock stands still: the time left when it paused, or the time spent until then.
 */
export function runClockSeconds(run: RunState, now: number): number {
  if (!run.active) return 0;
  const timed = run.endsAt > 0;
  if (run.pausedAt > 0) return Math.max(0, Math.round((timed ? run.remaining : run.pausedAt - run.startedAt) / 1000));
  // `now` may be a second older than the routine that just began; never before its start.
  const at = Math.max(now, run.startedAt);
  return Math.max(0, Math.round((timed ? run.endsAt - at : at - run.startedAt) / 1000));
}
