import {
  MAX_MINUTES, MIN_MINUTES, normalizePomodoro, normalizePomodoroSubjects, pomodoroLabel,
  type PomodoroStep, type PomodoroSubject,
} from './durations.ts';

/** Prefix for synthetic break steps inserted between interleaved Pomodoro focus slots. */
export const BREAK_STEP_PREFIX = '__break__:';

/** Prefix for synthetic long-break steps inserted once cumulative focus time reaches the long-break threshold. */
export const LONG_BREAK_STEP_PREFIX = '__break__:long:';

/** Prefix for non-habit custom rotation subjects so focus time & partial set progress still reconcile accurately. */
export const ROTATION_SUBJECT_PREFIX = '__slot__:';

/** True for synthetic break steps (short or long) that must never be checked in or recorded as focus time. */
export const isBreakStepId = (id: string): boolean => id.startsWith(BREAK_STEP_PREFIX);

/** True for synthetic long-break steps (subset of `isBreakStepId`). */
export const isLongBreakStepId = (id: string): boolean => id.startsWith(LONG_BREAK_STEP_PREFIX);

/** True for synthetic non-habit rotation subject steps (record focus time + group progress, never habit check-in). */
export const isSyntheticSlotStepId = (id: string): boolean => id.startsWith(ROTATION_SUBJECT_PREFIX);

/** Maximum alternating focus steps pre-expanded for the native engine (e.g. 8 full cycles for 2 subjects). */
export const MAX_ROTATION_FOCUS_STEPS = 16;

const DEFAULT_LONG_BREAK_FOCUS_MINUTES = 25;
/** Untimed `직접 완료` steps and micro-habits shorter than 10 minutes do not accumulate toward long-break fatigue. */
const MIN_FOCUS_BLOCK_MINUTES = 10;

/**
 * Automatic long-break budget rule derived from `설정 > 집중` (`FocusPrefs`):
 * once cumulative focus time reaches `(focusMinutes ?? 25) * roundsBeforeLongBreak` minutes (default `100분`),
 * the next break becomes a `longBreakMinutes` long break and the cumulative counter resets.
 */
export interface LongBreakRule {
  focusMinutes?: number;
  shortBreakMinutes?: number;
  longBreakMinutes: number;
  roundsBeforeLongBreak: number;
}

interface ResolvedLongBreak {
  thresholdMinutes: number;
  longBreakSeconds: number;
}

function resolveLongBreak(rule?: LongBreakRule): ResolvedLongBreak | null {
  if (!rule) return null;
  if (!Number.isFinite(rule.roundsBeforeLongBreak) || rule.roundsBeforeLongBreak <= 0) return null;
  if (!Number.isFinite(rule.longBreakMinutes) || rule.longBreakMinutes <= 0) return null;
  const baseFocus = typeof rule.focusMinutes === 'number' && Number.isFinite(rule.focusMinutes) && rule.focusMinutes > 0
    ? rule.focusMinutes
    : DEFAULT_LONG_BREAK_FOCUS_MINUTES;
  return {
    thresholdMinutes: baseFocus * rule.roundsBeforeLongBreak,
    longBreakSeconds: Math.round(rule.longBreakMinutes * 60),
  };
}

export interface ExpandRotationOptions {
  focus: number;
  rest: number;
  repeatMode: 'loop' | 'cycles';
  cycles?: number;
  fallbackHabitId: string;
  fallbackApp?: string;
  longBreak?: LongBreakRule;
  /** Number of already-completed focus slots to skip so resuming runs only the remaining sets. */
  startSlot?: number;
  /** Optional prefix used when neither `subject.habitId` nor `fallbackHabitId` is set (`${prefix}${slot}`). */
  syntheticIdPrefix?: string;
}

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

function expandRotationInternal(
  items: readonly PomodoroSubject[],
  opts: ExpandRotationOptions,
  context?: { accumulatedFocusMin: number; hasMoreAfter: boolean; breakIdPrefix: string },
): { steps: RunStep[]; accumulatedFocusMin: number } {
  let accumulatedFocusMin = context?.accumulatedFocusMin ?? 0;
  const subjects = normalizePomodoroSubjects(items);
  if (subjects.length < 2) return { steps: [], accumulatedFocusMin };
  if (!Number.isInteger(opts.focus) || opts.focus < MIN_MINUTES || opts.focus > MAX_MINUTES) {
    return { steps: [], accumulatedFocusMin };
  }
  const restMinutes = typeof opts.rest === 'number' && Number.isInteger(opts.rest)
    ? Math.max(0, Math.min(120, opts.rest))
    : 0;
  const rawStart = typeof opts.startSlot === 'number' && Number.isFinite(opts.startSlot) && opts.startSlot > 0
    ? Math.floor(opts.startSlot)
    : 0;
  const totalFocusSlots = opts.repeatMode === 'cycles'
    ? Math.min(MAX_ROTATION_FOCUS_STEPS, subjects.length * Math.max(1, Math.min(12, Math.round(opts.cycles ?? 1))))
    : rawStart + MAX_ROTATION_FOCUS_STEPS;
  const startSlot = opts.repeatMode === 'cycles' ? Math.min(totalFocusSlots, rawStart) : rawStart;
  if (startSlot >= totalFocusSlots) return { steps: [], accumulatedFocusMin };
  const rule = resolveLongBreak(opts.longBreak);
  const breakIdPrefix = context?.breakIdPrefix ?? '';
  const hasMoreAfter = context?.hasMoreAfter ?? false;
  const hasSubjectApps = subjects.some((item) => !!item.app);
  const steps: RunStep[] = [];
  for (let slot = startSlot; slot < totalFocusSlots; slot += 1) {
    const subject = subjects[slot % subjects.length];
    const cycle = Math.floor(slot / subjects.length) + 1;
    const focusMin = subject.minutes ?? opts.focus;
    const name = cycle > 1 ? `${subject.name} (${cycle}바퀴)` : subject.name;
    const stepId = subject.habitId
      ?? (opts.fallbackHabitId || (opts.syntheticIdPrefix ? `${opts.syntheticIdPrefix}${slot}` : ''));
    steps.push({
      id: stepId,
      name,
      app: subject.app ?? (hasSubjectApps || subject.habitId ? '' : (opts.fallbackApp ?? '')),
      seconds: 0,
      focus: focusMin * 60,
      rest: 0,
      rounds: 1,
    });
    const countsForBudget = focusMin >= MIN_FOCUS_BLOCK_MINUTES;
    if (rule && countsForBudget) {
      accumulatedFocusMin += focusMin;
    }
    const hasNextInRotation = slot < totalFocusSlots - 1;
    const hasMoreSteps = hasNextInRotation || hasMoreAfter;
    if (rule && countsForBudget && accumulatedFocusMin >= rule.thresholdMinutes && hasMoreSteps) {
      steps.push({
        id: `${LONG_BREAK_STEP_PREFIX}${breakIdPrefix}${slot}`,
        name: '긴 휴식',
        app: '',
        seconds: rule.longBreakSeconds,
      });
      accumulatedFocusMin = 0;
    } else if (restMinutes > 0 && hasNextInRotation) {
      steps.push({
        id: `${BREAK_STEP_PREFIX}${breakIdPrefix}${slot}`,
        name: '휴식',
        app: '',
        seconds: restMinutes * 60,
      });
    }
  }
  return { steps, accumulatedFocusMin };
}

/**
 * Expands 2+ alternating Pomodoro subjects or habits into native-engine `RunStep`s: each focus slot runs with
 * `rounds: 1, rest: 0` so the existing native `RoutineEngine` logs focus time, checks off the habit, and advances;
 * when `rest > 0` or a cumulative focus-time `longBreak` threshold is reached, synthetic `__break__:` / `__break__:long:`
 * timed steps are interleaved between focus slots (never trailing after the last).
 */
export function expandRotationSteps(
  items: readonly PomodoroSubject[],
  opts: ExpandRotationOptions,
): RunStep[] {
  return expandRotationInternal(items, opts).steps;
}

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

export interface RunPlanOptions {
  longBreak?: LongBreakRule;
  /** Completed Pomodoro sets per habitId today; finite Pomodoro habits run only their remaining sets. */
  completedSetsByHabit?: ReadonlyMap<string, number>;
  /** Include the starting habit even when already completed today (e.g., explicit swipe-to-focus on a done habit). */
  includeStartIfDone?: boolean;
  /** Run only the selected habit without chaining into its `after` followers. */
  singleOnly?: boolean;
}

function completedSetsFor(habitId: string, options?: RunPlanOptions): number {
  const raw = options?.completedSetsByHabit?.get(habitId);
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

function toRunSteps(habit: PlanHabit, completedSets = 0): RunStep[] {
  const pomodoro = habit.pomodoro ? normalizePomodoro(habit.pomodoro) : null;
  if (pomodoro?.subjects && pomodoro.subjects.length >= 2) {
    const totalSlots = pomodoro.rounds ? Math.min(MAX_ROTATION_FOCUS_STEPS, pomodoro.subjects.length * pomodoro.rounds) : undefined;
    const startSlot = totalSlots !== undefined && completedSets >= totalSlots ? 0 : completedSets;
    return expandRotationSteps(pomodoro.subjects, {
      focus: pomodoro.focus,
      rest: pomodoro.rest,
      repeatMode: pomodoro.rounds ? 'cycles' : 'loop',
      cycles: pomodoro.rounds,
      fallbackHabitId: habit.id,
      fallbackApp: habit.app,
      ...(startSlot > 0 ? { startSlot } : {}),
    });
  }
  if (pomodoro) {
    const totalRounds = pomodoro.rounds;
    const remainingRounds = totalRounds !== undefined
      ? (completedSets > 0 && completedSets < totalRounds ? totalRounds - completedSets : totalRounds)
      : 0;
    return [
      { id: habit.id, name: habit.name, app: habit.app ?? '', seconds: 0, focus: pomodoro.focus * 60, rest: pomodoro.rest * 60, rounds: remainingRounds },
    ];
  }
  return [
    { id: habit.id, name: habit.name, app: habit.app ?? '', seconds: Math.max(0, Math.round((habit.minutes ?? 0) * 60)) },
  ];
}

function planOpenHabits(openHabits: readonly PlanHabit[], options?: RunPlanOptions): RunStep[] {
  const rule = resolveLongBreak(options?.longBreak);
  if (!rule) {
    const steps: RunStep[] = [];
    for (const habit of openHabits) {
      steps.push(...toRunSteps(habit, completedSetsFor(habit.id, options)));
    }
    return steps;
  }

  const steps: RunStep[] = [];
  let accumulatedFocusMin = 0;
  for (let idx = 0; idx < openHabits.length; idx += 1) {
    const habit = openHabits[idx];
    const hasMoreAfter = idx < openHabits.length - 1;
    const pomodoro = habit.pomodoro ? normalizePomodoro(habit.pomodoro) : null;
    const completedSets = completedSetsFor(habit.id, options);

    if (pomodoro?.subjects && pomodoro.subjects.length >= 2) {
      const totalSlots = pomodoro.rounds ? Math.min(MAX_ROTATION_FOCUS_STEPS, pomodoro.subjects.length * pomodoro.rounds) : undefined;
      const startSlot = totalSlots !== undefined && completedSets >= totalSlots ? 0 : completedSets;
      const expanded = expandRotationInternal(
        pomodoro.subjects,
        {
          focus: pomodoro.focus,
          rest: pomodoro.rest,
          repeatMode: pomodoro.rounds ? 'cycles' : 'loop',
          cycles: pomodoro.rounds,
          fallbackHabitId: habit.id,
          fallbackApp: habit.app,
          longBreak: options?.longBreak,
          ...(startSlot > 0 ? { startSlot } : {}),
        },
        { accumulatedFocusMin, hasMoreAfter, breakIdPrefix: `all-${idx}-` },
      );
      steps.push(...expanded.steps);
      accumulatedFocusMin = expanded.accumulatedFocusMin;
      continue;
    }

    if (pomodoro && pomodoro.rounds !== undefined) {
      const totalRounds = pomodoro.rounds;
      const startRound = completedSets > 0 && completedSets < totalRounds ? completedSets : 0;
      const countsForBudget = pomodoro.focus >= MIN_FOCUS_BLOCK_MINUTES;
      for (let r = startRound; r < totalRounds; r += 1) {
        steps.push({
          id: habit.id,
          name: totalRounds > 1 ? `${habit.name} (${r + 1}/${totalRounds})` : habit.name,
          app: habit.app ?? '',
          seconds: 0,
          focus: pomodoro.focus * 60,
          rest: 0,
          rounds: 1,
        });
        if (countsForBudget) {
          accumulatedFocusMin += pomodoro.focus;
        }
        const hasNextRound = r < totalRounds - 1;
        const hasMoreSteps = hasNextRound || hasMoreAfter;
        if (countsForBudget && accumulatedFocusMin >= rule.thresholdMinutes && hasMoreSteps) {
          steps.push({
            id: `${LONG_BREAK_STEP_PREFIX}all-${idx}-${r}`,
            name: '긴 휴식',
            app: '',
            seconds: rule.longBreakSeconds,
          });
          accumulatedFocusMin = 0;
        } else if (pomodoro.rest > 0 && hasNextRound) {
          steps.push({
            id: `${BREAK_STEP_PREFIX}all-${idx}-${r}`,
            name: '휴식',
            app: '',
            seconds: pomodoro.rest * 60,
          });
        }
      }
      continue;
    }

    if (pomodoro) {
      // Endless single-subject Pomodoro (`rounds === undefined`): native handles its focus/rest loop until 완료.
      steps.push({
        id: habit.id,
        name: habit.name,
        app: habit.app ?? '',
        seconds: 0,
        focus: pomodoro.focus * 60,
        rest: pomodoro.rest * 60,
        rounds: 0,
      });
      continue;
    }

    const minutes = typeof habit.minutes === 'number' && Number.isFinite(habit.minutes) && habit.minutes > 0
      ? habit.minutes
      : 0;
    steps.push({
      id: habit.id,
      name: habit.name,
      app: habit.app ?? '',
      seconds: Math.max(0, Math.round(minutes * 60)),
    });
    if (minutes >= MIN_FOCUS_BLOCK_MINUTES) {
      accumulatedFocusMin += minutes;
      if (accumulatedFocusMin >= rule.thresholdMinutes && hasMoreAfter) {
        steps.push({
          id: `${LONG_BREAK_STEP_PREFIX}all-${idx}`,
          name: '긴 휴식',
          app: '',
          seconds: rule.longBreakSeconds,
        });
        accumulatedFocusMin = 0;
      }
    }
  }
  return steps;
}

/**
 * The routines a run goes through when started at `startId`: that habit, then whatever is set to start after
 * it, and so on down the chain. Habits that are not open today are passed over, but the chain goes on through
 * them. Where several habits follow the same one, they are taken in the order given.
 */
export function runSteps(startId: string, habits: readonly PlanHabit[], options?: RunPlanOptions): RunStep[] {
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const children = childrenMap(habits);
  const openHabits: PlanHabit[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    const habit = byId.get(id);
    if (!habit || seen.has(id)) return;
    seen.add(id);
    if (habit.open || (options?.includeStartIfDone && id === startId)) openHabits.push(habit);
    if (!options?.singleOnly) {
      for (const next of children.get(id) ?? []) visit(next.id);
    }
  };
  visit(startId);
  return planOpenHabits(openHabits, options);
}

/**
 * All open habits today in display order as a single continuous run (deduplicated by id).
 * Used for "오늘 남은 루틴 모두 연속 실행".
 */
export function allOpenRunSteps(habits: readonly PlanHabit[], options?: RunPlanOptions): RunStep[] {
  const openHabits: PlanHabit[] = [];
  const seen = new Set<string>();
  for (const habit of habits) {
    if (!habit.open || seen.has(habit.id)) continue;
    seen.add(habit.id);
    openHabits.push(habit);
  }
  return planOpenHabits(openHabits, options);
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
      if (root.after === WAKE_ANCHOR) {
        for (const step of runSteps(root.id, habits)) {
          if (!isBreakStepId(step.id)) wakeIds.add(step.id);
        }
      }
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
