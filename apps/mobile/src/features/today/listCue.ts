import type { Habit, HabitLog, Task } from '@/lib/shared';

import { WAKE } from '../habits/chain.ts';
import { periodProgress } from '../habits/goal.ts';
import type { HabitDayStatus } from '../habits/schedule.ts';
import type { RunState } from '../routineRun/plan.ts';
import type { StartOfWeek } from '../settings/prefs.ts';
import type { ChainStatus } from '../tasks/taskChain.ts';
import type { TodayBadge } from '../tasks/todayList.ts';
import type { TodayEntry } from '../tasks/todayOrder.ts';

type Step = Pick<Habit, 'id' | 'cadence' | 'target_count' | 'timezone'>;
type Item = Pick<Task, 'id' | 'due_at' | 'all_day'>;
type Row = TodayEntry<Item, Step>;
type ListState = {
  manual: boolean;
  preferred: TodayBadge | null;
  now: number;
  run: Pick<RunState, 'active' | 'id' | 'pausedAt' | 'phase'>;
  chain: ReadonlyMap<string, ChainStatus>;
  evening: ReadonlySet<string>;
  statuses: ReadonlyMap<string, HabitDayStatus>;
  groups: ReadonlyMap<string, string>;
  meta: Readonly<Record<string, { after?: string } | undefined>>;
  dates: ReadonlyMap<string, string>;
  details: ReadonlyMap<string, { logs: HabitLog[]; logsPending?: boolean }>;
  startOfWeek: StartOfWeek;
};

export type HabitCue = { kind: 'habit'; id: string; label: '진행 중' | '다음' };
type ListCue = HabitCue | (TodayBadge & { kind: 'task' });

/** Follow through hidden or excused steps, never through an unfinished prerequisite or a loop. */
function canFollow(id: string, { statuses, meta }: ListState): boolean {
  let parent = meta[id]?.after;
  if (!parent || parent === WAKE) return true;
  const seen = new Set([id]);
  while (parent && parent !== WAKE) {
    if (seen.has(parent) || statuses.get(parent) === 'open') return false;
    seen.add(parent);
    parent = meta[parent]?.after;
  }
  return true;
}

function available(habit: Step, state: ListState, hour: number) {
  const { id } = habit;
  const detail = state.details.get(id);
  const date = state.dates.get(habit.timezone);
  if (!date || !detail || detail.logsPending || state.statuses.get(id) !== 'open') return false;
  const group = state.groups.get(id);
  if ((group === 'evening' && hour < 18) || (group === 'afternoon' && hour < 12)) return false;
  if (habit.cadence === 'weekly' && periodProgress(habit, detail.logs, date, state.startOfWeek) >= habit.target_count) return false;
  return canFollow(id, state);
}

/** Keep a future start on the calendar without presenting it as ready to check. */
export function canCueTask({ id, all_day, due_at }: Item, { now, chain, evening }: Pick<ListState, 'now' | 'chain' | 'evening'>) {
  if (chain.get(id) === 'waiting' || (evening.has(id) && new Date(now).getHours() < 18)) return false;
  return all_day || !due_at || Date.parse(due_at) <= now;
}

/**
 * One cue in the already displayed order. This never starts, advances or rearranges a run.
 * Once a timer owns the sequence, only its actual current step can be highlighted.
 */
export function listCue(rows: readonly Row[], state: ListState): ListCue | null {
  const { run, preferred, now } = state;
  if (run.active && (run.pausedAt || run.phase === 'rest')) return null;
  const hour = new Date(now).getHours();
  let first: ListCue | null = null;
  for (const row of rows) {
    // After the first available row only the existing pinned or timed choice can supersede it.
    if (first && (row.kind !== 'task' || row.task.id !== preferred?.id)) continue;
    if (row.kind === 'habit') {
      const { id } = row.habit;
      if (run.active && id !== run.id) continue;
      if (!available(row.habit, state, hour)) continue;
      if (run.active) return { kind: 'habit', id, label: '진행 중' };
      first ??= { kind: 'habit', id, label: '다음' };
    } else {
      if (run.active || !canCueTask(row.task, state)) continue;
      const { id } = row.task;
      if (preferred?.id === id) return { kind: 'task', id, label: preferred.label === '지금' ? '지금' : '다음' };
      first ??= { kind: 'task', id, label: '다음' };
    }
    if (state.manual || !preferred) return first;
  }
  return first;
}
