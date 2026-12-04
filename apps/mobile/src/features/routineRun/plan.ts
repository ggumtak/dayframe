import { normalizePomodoro, type PomodoroStep, pomodoroLabel } from './durations.ts';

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
  /** Run as a 뽀모도로 instead: focus and break minutes, and how many focus rounds (absent: until 완료). */
  pomodoro?: PomodoroStep;
  /** False when it is not for today (출근 / 쉬는 날) or is already done today. */
  open: boolean;
}

/**
 * One routine as the native engine takes it: `seconds` 0 lasts until 완료. A 뽀모도로 routine sets `focus` and `rest`
 * (seconds) and `rounds` (0: until 완료) instead; an engine that predates them reads it as one that lasts until 완료.
 */
export interface RunStep { id: string; name: string; app: string; seconds: number; focus?: number; rest?: number; rounds?: number }

/** Builds parent -> children adjacency list once so chain walks run in O(N) instead of scanning all habits per node. */
function childrenMap(habits: readonly PlanHabit[]): Map<string, PlanHabit[]> {
  const children = new Map<string, PlanHabit[]>();
  for (const habit of habits) {
    if (!habit.after) continue;
    const list = children.get(habit.after);
    if (list) list.push(habit);
    else children.set(habit.after, [habit]);
  }
  return children;
}

function toRunStep(habit: PlanHabit): RunStep {
  const pomodoro = habit.pomodoro ? normalizePomodoro(habit.pomodoro) : null;
  return pomodoro
    ? { id: habit.id, name: habit.name, app: habit.app ?? '', seconds: 0, focus: pomodoro.focus * 60, rest: pomodoro.rest * 60, rounds: pomodoro.rounds ?? 0 }
    : { id: habit.id, name: habit.name, app: habit.app ?? '', seconds: Math.max(0, Math.round((habit.minutes ?? 0) * 60)) };
}

/**
 * The routines a run goes through when started at `startId`: that habit, then whatever is set to start after
 * it, and so on down the chain. Habits that are not open today are passed over, but the chain goes on through
 * them. Where several habits follow the same one, they are taken in the order given.
 */
export function runSteps(startId: string, habits: readonly PlanHabit[]): RunStep[] {
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const children = childrenMap(habits);
  const steps: RunStep[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    const habit = byId.get(id);
    if (!habit || seen.has(id)) return;
    seen.add(id);
    if (habit.open) steps.push(toRunStep(habit));
    for (const next of children.get(id) ?? []) visit(next.id);
  };
  visit(startId);
  return steps;
}

/**
 * All open habits today in display order as a single continuous run (deduplicated by id).
 * Used for "오늘 남은 루틴 모두 연속 실행".
 */
export function allOpenRunSteps(habits: readonly PlanHabit[]): RunStep[] {
  const steps: RunStep[] = [];
  const seen = new Set<string>();
  for (const habit of habits) {
    if (!habit.open || seen.has(habit.id)) continue;
    seen.add(habit.id);
    steps.push(toRunStep(habit));
  }
  return steps;
}

/**
 * Number of open chained routines that follow each open habit (excluding the habit itself), computed once from a
 * single adjacency map so RoutineBar never recomputes full plans per row during render.
 */
export function followingCounts(habits: readonly PlanHabit[]): Map<string, number> {
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const children = childrenMap(habits);
  const counts = new Map<string, number>();
  for (const habit of habits) {
    if (!habit.open) continue;
    let total = 0;
    const seen = new Set<string>();
    const visit = (id: string) => {
      const node = byId.get(id);
      if (!node || seen.has(id)) return;
      seen.add(id);
      if (node.open) total += 1;
      for (const next of children.get(id) ?? []) visit(next.id);
    };
    visit(habit.id);
    counts.set(habit.id, Math.max(0, total - 1));
  }
  return counts;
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
  const configured = appRuns && habits.some((habit) => !!habit.app || !!habit.minutes || !!normalizePomodoro(habit.pomodoro));
  return { wakeOpen: wakeIds.size, startable: configured ? habits.filter((habit) => habit.open) : [] };
}

/** "25분", "1시간 30분", or "직접 완료" for a routine without a set length. */
/** A habit's 루틴 실행 length: "25분 집중 · 5분 휴식" for a 뽀모도로, else as `stepLengthLabel`. */
export function stepLabel(habit: { minutes?: number; pomodoro?: PomodoroStep }): string {
  const pomodoro = habit.pomodoro ? normalizePomodoro(habit.pomodoro) : null;
  return pomodoro ? pomodoroLabel(pomodoro) : stepLengthLabel(habit.minutes);
}

export function stepLengthLabel(minutes: number | undefined): string {
  if (!minutes) return '직접 완료';
  if (minutes < 60) return `${minutes}분`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}시간 ${minutes % 60}분` : `${minutes / 60}시간`;
}

/**
 * What the engine finished: a routine (it checks the habit in), or with `round` one 뽀모도로 focus round (only its time
 * is kept, as focus time).
 */
export interface DoneStep { id: string; startedAt: number; endedAt: number; seconds: number; round?: boolean }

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
  /** A 뽀모도로 routine: "focus" or "rest" ("" otherwise), its focus round (from 1) and how many (0: until 완료). */
  phase: '' | 'focus' | 'rest';
  round: number;
  rounds: number;
}

export const IDLE_RUN: RunState = {
  active: false, index: 0, total: 0, id: '', name: '', app: '', startedAt: 0, endsAt: 0, next: '', pausedAt: 0, remaining: 0,
  phase: '', round: 0, rounds: 0,
};

export function parseRunState(raw: string | null | undefined): RunState {
  try {
    const value = JSON.parse(raw ?? '{}') as Partial<RunState> | null;
    if (!value?.active || typeof value.id !== 'string') return IDLE_RUN;
    return {
      active: true, index: Number(value.index) || 0, total: Number(value.total) || 1, id: value.id, name: String(value.name ?? ''),
      app: String(value.app ?? ''), startedAt: Number(value.startedAt) || 0, endsAt: Number(value.endsAt) || 0, next: String(value.next ?? ''),
      pausedAt: Number(value.pausedAt) || 0, remaining: Math.max(0, Number(value.remaining) || 0),
      phase: value.phase === 'focus' || value.phase === 'rest' ? value.phase : '',
      round: Math.max(0, Number(value.round) || 0), rounds: Math.max(0, Number(value.rounds) || 0),
    };
  } catch {
    return IDLE_RUN;
  }
}

/** "집중 2회차", "집중 2/4" or "휴식" for a 뽀모도로 routine; "" for any other. */
export function runPhaseLabel(run: RunState): string {
  if (run.phase === 'rest') return '휴식';
  if (run.phase !== 'focus') return '';
  return run.rounds > 0 ? `집중 ${run.round}/${run.rounds}` : `집중 ${run.round}회차`;
}

/**
 * Seconds the routine bar shows at `now`: time left of a timed routine, or time spent on one that lasts until 완료.
 * Paused, the clock stands still: the time left when it paused, or the time spent until then.
 * `syncedAt` (when the run snapshot was read from the engine) prevents a stale pre-pause `now` from jumping the clock
 * by the pause duration on the first frame after resume.
 */
export function runClockSeconds(run: RunState, now: number, syncedAt = 0): number {
  if (!run.active) return 0;
  const timed = run.endsAt > 0;
  if (run.pausedAt > 0) return Math.max(0, Math.round((timed ? run.remaining : run.pausedAt - run.startedAt) / 1000));
  const at = Math.max(now, syncedAt, run.startedAt);
  return Math.max(0, Math.round((timed ? run.endsAt - at : at - run.startedAt) / 1000));
}
