import { Temporal } from '@js-temporal/polyfill';

import { logicalTodayInfoAtMs, parsedDue } from './dayMath.ts';
import { occurrenceDates, type NextOccurrence } from './occurrences.ts';
import type { Priority, Task } from './shared';

export interface SubtaskProgress {
  open: number;
  completed: number;
  total: number;
}

export type EisenhowerQuadrant = 'q1' | 'q2' | 'q3' | 'q4';

export interface SmartScoreContext {
  nowMs?: number;
  dayStartHour?: number;
  subtaskProgress?: Map<string, SubtaskProgress>;
}

const PRIORITY_WEIGHT: Record<Priority, number> = { 1: 100, 2: 60, 3: 28, 4: 0 };

function baseUrgencyAndDueMs(task: Task, nowMs: number, dayStartHour: number): { baseScore: number; dueMs: number } {
  let score = PRIORITY_WEIGHT[task.priority] ?? 0;
  let dueMs = Number.POSITIVE_INFINITY;

  if (task.due_at) {
    const due = parsedDue(task);
    if (due) {
      dueMs = due.epochMs;
      const taskToday = logicalTodayInfoAtMs(task.timezone, dayStartHour, nowMs);
      const dayDelta = due.epochDay - taskToday.epochDay;
      if (dayDelta < 0) {
        // Capped logarithmic overdue boost: 1 day late = +52, 7 days = +66, 30 days = +75 (never overwhelms P1 today).
        const lateDays = -dayDelta;
        score += Math.round(45 + Math.min(30, Math.log2(lateDays + 1) * 8));
      } else if (dayDelta === 0) {
        if (!task.all_day && Number.isFinite(dueMs)) {
          const hoursUntil = (dueMs - nowMs) / 3_600_000;
          if (hoursUntil <= 0) score += 62;
          else if (hoursUntil <= 2) score += 55;
          else if (hoursUntil <= 6) score += 44;
          else score += 36;
        } else {
          score += 32;
        }
      } else if (dayDelta === 1) {
        score += 16;
      } else if (dayDelta <= 3) {
        score += 9;
      } else if (dayDelta <= 7) {
        score += 4;
      }
    } else {
      const parsed = Date.parse(task.due_at);
      if (Number.isFinite(parsed)) dueMs = parsed;
    }
  }

  return { baseScore: score, dueMs };
}

function subtaskBonus(taskId: string, subtaskProgress?: Map<string, SubtaskProgress>): number {
  const progress = subtaskProgress?.get(taskId);
  if (progress && progress.completed > 0 && progress.open > 0) {
    // Zeigarnik bonus: tasks already underway are disproportionately high-leverage to finish.
    const ratio = progress.completed / progress.total;
    return Math.round(10 + ratio * 10);
  }
  return 0;
}

/**
 * Computes an actionable urgency + importance score.
 *
 * - Priority sets the primary tier (P1=100, P2=60, P3=28, P4=0).
 * - Due proximity boosts tasks due soon or today (respecting `dayStartHour`).
 * - Overdue urgency uses a capped logarithmic curve so a 30-day stale P4 task does not bury today's P1.
 * - Partially completed checklists (Zeigarnik effect) get a small momentum bonus to encourage finishing.
 */
export function computeUrgencyScore(task: Task, context: SmartScoreContext = {}): number {
  const nowMs = context.nowMs ?? Date.now();
  const dayStartHour = context.dayStartHour ?? 0;
  const { baseScore } = baseUrgencyAndDueMs(task, nowMs, dayStartHour);
  return baseScore + subtaskBonus(task.id, context.subtaskProgress);
}

// Single-slot per-sort-pass WeakMap cache so `tasks.sort((a, b) => bySmartRank(a, b, ctx))` computes
// date/urgency keys once per task (`O(N)`) instead of recomputing on every `O(N log N)` comparison.
let rankCacheNowMs = Number.NaN;
let rankCacheDayStart = -1;
let rankCache = new WeakMap<Task, { baseScore: number; dueMs: number }>();

function cachedBaseRank(task: Task, nowMs: number, dayStartHour: number): { baseScore: number; dueMs: number } {
  if (nowMs !== rankCacheNowMs || dayStartHour !== rankCacheDayStart) {
    rankCacheNowMs = nowMs;
    rankCacheDayStart = dayStartHour;
    rankCache = new WeakMap();
  }
  let entry = rankCache.get(task);
  if (!entry) {
    entry = baseUrgencyAndDueMs(task, nowMs, dayStartHour);
    rankCache.set(task, entry);
  }
  return entry;
}

/** Comparator sorting open tasks by Smart Urgency Score descending, then earliest due date, then manual order. */
export function bySmartRank(a: Task, b: Task, context: SmartScoreContext = {}): number {
  const dayStartHour = context.dayStartHour ?? 0;
  let aBase: { baseScore: number; dueMs: number };
  let bBase: { baseScore: number; dueMs: number };
  if (context.nowMs !== undefined) {
    aBase = cachedBaseRank(a, context.nowMs, dayStartHour);
    bBase = cachedBaseRank(b, context.nowMs, dayStartHour);
  } else {
    const nowMs = Date.now();
    aBase = baseUrgencyAndDueMs(a, nowMs, dayStartHour);
    bBase = baseUrgencyAndDueMs(b, nowMs, dayStartHour);
  }
  const aScore = aBase.baseScore + subtaskBonus(a.id, context.subtaskProgress);
  const bScore = bBase.baseScore + subtaskBonus(b.id, context.subtaskProgress);
  const diff = bScore - aScore;
  if (diff !== 0) return diff;
  if (aBase.dueMs !== bBase.dueMs) return aBase.dueMs - bBase.dueMs;
  return a.priority - b.priority || a.position - b.position || (a.id < b.id ? -1 : 1);
}

/** Returns a new array sorted by Smart Urgency Score with O(N) precomputed sort keys. */
export function sortBySmartRank(tasks: readonly Task[], context: SmartScoreContext = {}): Task[] {
  if (tasks.length <= 1) return [...tasks];
  const nowMs = context.nowMs ?? Date.now();
  const dayStartHour = context.dayStartHour ?? 0;
  const keyed = tasks.map((task) => {
    const { baseScore, dueMs } = baseUrgencyAndDueMs(task, nowMs, dayStartHour);
    return {
      task,
      score: baseScore + subtaskBonus(task.id, context.subtaskProgress),
      dueMs,
      priority: task.priority,
      position: task.position,
      id: task.id,
    };
  });
  keyed.sort((a, b) =>
    (b.score - a.score)
    || (a.dueMs - b.dueMs)
    || (a.priority - b.priority)
    || (a.position - b.position)
    || (a.id < b.id ? -1 : 1));
  return keyed.map((item) => item.task);
}

/**
 * Detects aging tasks that have sat untouched for `staleDays` (default 14 days),
 * either unscheduled in the backlog or overdue, so the user can consciously act or drop them.
 */
export function isStaleTask(task: Task, nowMs = Date.now(), staleDays = 14, dayStartHour = 0): boolean {
  if (task.completed_at) return false;
  const thresholdMs = staleDays * 86_400_000;
  if (task.due_at) {
    const due = parsedDue(task);
    if (!due) return false;
    const taskToday = logicalTodayInfoAtMs(task.timezone, dayStartHour, nowMs);
    if (due.epochDay >= taskToday.epochDay) return false;
    return nowMs - due.epochMs >= thresholdMs;
  }
  const refMs = Date.parse(task.updated_at || task.created_at);
  return Number.isFinite(refMs) && nowMs - refMs >= thresholdMs;
}

/**
 * Classifies a task into Eisenhower Matrix quadrants:
 * - Q1 (Urgent & Important): P1/P2 and due today or overdue
 * - Q2 (Important, Not Urgent): P1/P2 and upcoming or unscheduled
 * - Q3 (Urgent, Less Important): P3/P4 and due today or overdue
 * - Q4 (Neither): P3/P4 and upcoming or unscheduled
 */
export function classifyEisenhower(
  task: Pick<Task, 'priority' | 'due_at' | 'timezone'>,
  referenceNowMs = Date.now(),
  dayStartHour = 0,
): EisenhowerQuadrant {
  const important = task.priority <= 2;
  const due = parsedDue(task);
  let urgent = false;
  if (due) {
    const taskToday = logicalTodayInfoAtMs(task.timezone, dayStartHour, referenceNowMs);
    urgent = due.epochDay <= taskToday.epochDay;
  }
  if (important && urgent) return 'q1';
  if (important) return 'q2';
  if (urgent) return 'q3';
  return 'q4';
}

export interface BalancedProposal {
  task: Task;
  targetDate: Temporal.PlainDate;
  reason: string;
}

/**
 * Load-balanced overdue rescheduler.
 *
 * Spreads overdue tasks across Today + the next `horizonDays - 1` days based on:
 * 1. Existing scheduled load per day (including future recurring occurrences),
 * 2. Task priority (P1/P2 stay earliest on Today/Tomorrow; P3/P4 balance across lighter days),
 * 3. Daily comfort capacity (`dailyCap`), preventing another burnout pile-up tomorrow.
 */
export function planBalancedReschedule(
  overdueTasks: Task[],
  allOpenTasks: Task[],
  referenceToday: Temporal.PlainDate,
  nextOcc: NextOccurrence,
  options: { horizonDays?: number; dailyCap?: number } = {},
): BalancedProposal[] {
  if (!overdueTasks.length) return [];
  const horizonDays = Math.max(3, options.horizonDays ?? 7);
  const dailyCap = Math.max(2, options.dailyCap ?? 5);
  const end = referenceToday.add({ days: horizonDays - 1 });
  const overdueIds = new Set(overdueTasks.map((task) => task.id));

  // Count existing non-overdue load across each day in the window (including repeating previews).
  const loads = new Map<string, number>();
  const days = Array.from({ length: horizonDays }, (_, offset) => {
    const date = referenceToday.add({ days: offset });
    const key = date.toString();
    loads.set(key, 0);
    return { date, key, offset, isWeekend: date.dayOfWeek >= 6 };
  });

  for (const task of allOpenTasks) {
    if (overdueIds.has(task.id) || !task.due_at || task.parent_task_id) continue;
    for (const d of occurrenceDates(task, referenceToday, end, nextOcc)) {
      const key = d.toString();
      if (loads.has(key)) loads.set(key, (loads.get(key) ?? 0) + 1);
    }
  }

  // Precompute sort keys once in O(N): prioritize urgent tasks first, then recurring, then oldest overdue.
  const ordered = overdueTasks
    .map((task) => ({
      task,
      priority: task.priority,
      recurring: task.recurrence_rule ? 0 : 1,
      dueMs: parsedDue(task)?.epochMs ?? Date.parse(task.due_at ?? ''),
    }))
    .sort((a, b) =>
      (a.priority - b.priority)
      || (a.recurring - b.recurring)
      || (a.dueMs - b.dueMs));

  const proposals: BalancedProposal[] = [];
  for (const { task } of ordered) {
    // P1 stays on Today or Tomorrow; P2 within 3 days; P3/P4 across the full horizon.
    const maxOffset = task.priority === 1 ? Math.min(1, horizonDays - 1)
      : task.priority === 2 ? Math.min(2, horizonDays - 1)
        : horizonDays - 1;

    let best = days[0];
    let bestCost = Number.POSITIVE_INFINITY;
    for (let offset = 0; offset <= maxOffset; offset++) {
      const day = days[offset];
      const load = loads.get(day.key) ?? 0;
      const overflowPenalty = load >= dailyCap ? (load - dailyCap + 1) * 4 : 0;
      // Slight preference for earlier days, strong preference for lighter days, avoid weekends for P3/P4 if weekdays are free.
      const weekendBias = task.priority >= 3 && day.isWeekend ? 0.6 : 0;
      const cost = load * 2 + overflowPenalty + offset * (task.priority <= 2 ? 1.4 : 0.45) + weekendBias;
      if (cost < bestCost) {
        bestCost = cost;
        best = day;
      }
    }

    loads.set(best.key, (loads.get(best.key) ?? 0) + 1);
    const reason = task.priority === 1
      ? '우선순위 높음'
      : best.offset === 0
        ? '오늘 일정에 여유 있음'
        : best.offset === 1
          ? '내일 일정에 여유 있음'
          : `일정이 적은 날 (${best.date.month}월 ${best.date.day}일)`;
    proposals.push({ task, targetDate: best.date, reason });
  }

  return proposals;
}

export interface TodaySuggestion {
  task: Task;
  reason: string;
}

/**
 * Recommends up to `limit` root tasks to pull into Today: ones with no date, and ones due tomorrow.
 * Tasks already on today, overdue, or deliberately scheduled further ahead are left alone.
 */
export function suggestForToday(
  openRoots: Task[],
  subtaskProgress: Map<string, SubtaskProgress>,
  nowMs = Date.now(),
  limit = 6,
  dayStartHour = 0,
): TodaySuggestion[] {
  const candidates: { task: Task; score: number; reason: string }[] = [];
  for (const task of openRoots) {
    const due = parsedDue(task);
    let tomorrow = false;
    if (due) {
      const taskToday = logicalTodayInfoAtMs(task.timezone, dayStartHour, nowMs);
      const dayDelta = due.epochDay - taskToday.epochDay;
      // Skip already-today, overdue, or tasks deliberately scheduled further ahead; only tomorrow's work is pulled forward.
      if (dayDelta !== 1) continue;
      tomorrow = true;
    }
    const progress = subtaskProgress.get(task.id);
    const inProgress = !!progress && progress.completed > 0 && progress.open > 0;
    const stale = !task.due_at && isStaleTask(task, nowMs, 10, dayStartHour);

    let score = 0;
    let reason = '';
    if (inProgress) {
      score += 90 + (progress!.completed / progress!.total) * 20;
      reason = `진행 중 (${progress!.completed}/${progress!.total})`;
    } else if (task.priority === 1) {
      score += 85;
      reason = '우선순위 높음';
    } else if (task.priority === 2) {
      score += 65;
      reason = '우선순위 중간';
    } else if (tomorrow) {
      score += 50;
      reason = '내일 할 일 · 미리 끝내기';
    } else if (stale) {
      score += 40;
      reason = '오래 미뤄 둔 할 일';
    } else if (!task.due_at && task.priority === 3) {
      score += 32;
      reason = '우선순위 낮음 · 날짜 없음';
    } else if (!task.due_at) {
      score += 18;
      reason = '날짜 없음';
    }

    if (score > 0) {
      if (due && !task.all_day) score += 2;
      candidates.push({ task, score, reason });
    }
  }

  return candidates
    .sort((a, b) => b.score - a.score || a.task.position - b.task.position)
    .slice(0, limit)
    .map(({ task, reason }) => ({ task, reason }));
}
