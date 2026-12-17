import { Temporal } from '@js-temporal/polyfill';

import { logicalToday } from '../../lib/dayMath.ts';
import type { Habit, HabitLog, Task } from '../../lib/shared.ts';
import type { DayKind } from '../dayType/model.ts';
import { shownLinks, WAKE } from '../habits/chain.ts';
import type { HabitMeta } from '../habits/habitMeta.ts';
import { placeHabits } from '../habits/layout.ts';
import { habitRemaining } from '../habits/remaining.ts';
import { habitDayStatus, type HabitDayStatus } from '../habits/schedule.ts';
import type { StartOfWeek } from '../settings/prefs.ts';
import { nextTasks, todayChain } from '../tasks/nextTask.ts';
import type { TaskLinks } from '../tasks/taskChain.ts';
import { splitToday } from '../tasks/todayList.ts';

interface Inputs {
  tasks: Task[];
  habits: Habit[];
  meta: Readonly<Record<string, HabitMeta>>;
  details: ReadonlyMap<string, { logs: HabitLog[]; logsPending?: boolean; logsFailed?: boolean }>;
  doneIds?: ReadonlySet<string>;
  manualOrder?: readonly string[] | null;
  kindOf: (date: string) => DayKind;
  dayKinds: readonly DayKind[];
  links: TaskLinks;
  mitIds: readonly string[];
  eveningIds: readonly string[];
  dayStartHour: number;
  startOfWeek: StartOfWeek;
  nowMs: number;
  hour: number;
}

export interface FocusSuggestion {
  kind: 'task' | 'habit';
  id: string;
  title: string;
  minutes: number;
  label: string;
}

// A short way in. This timer doesn't rewrite the task's estimate, a habit's routine, or the usual timer.
const starterMinutes = (duration?: number | null) => Math.min(5, Math.max(1, duration || 5));

/** Open items that can be started now. The normal picker still lets the owner choose any item. */
export function focusSuggestions({
  tasks, habits, meta, details, kindOf, dayKinds, links, mitIds, eveningIds, dayStartHour, startOfWeek, nowMs, hour,
  doneIds = new Set(), manualOrder,
}: Inputs): FocusSuggestion[] {
  const now = Temporal.Instant.fromEpochMilliseconds(nowMs);
  const evening = hour >= 18 || hour < dayStartHour;
  const statuses = new Map<string, HabitDayStatus>();
  const remaining = habits.filter(habit => {
    const detail = details.get(habit.id);
    const date = logicalToday(habit.timezone, dayStartHour, now).toString();
    // Use the same day status as 할 일, including a known check-in after a failed refresh.
    statuses.set(habit.id, habitDayStatus(habit, meta[habit.id], detail?.logs.find(log => log.log_date === date),
      date, kindOf(date), dayKinds));
    if (!detail || detail.logsPending || detail.logsFailed) return false;
    return habitRemaining(habit, meta[habit.id], detail.logs, date, kindOf(date), dayKinds, startOfWeek);
  });
  const habitLinks = shownLinks(remaining.map(habit => habit.id), meta);
  const availableHabits: FocusSuggestion[] = [];
  if (!habits.some(habit => details.get(habit.id)?.logsPending)) {
    for (const { habit, group } of placeHabits(remaining, id => meta[id])) {
      const parent = habitLinks[habit.id]?.after;
      if (parent && parent !== WAKE) continue;
      if (!evening && (group === 'evening' || (group === 'afternoon' && hour < 12))) continue;
      const info = meta[habit.id];
      // Count-only goals (e.g. 8 glasses of water) are handled by the habit counter.
      const duration = info?.pomodoro?.focus ?? info?.minutes;
      if (!duration && habit.cadence === 'daily' && habit.target_count > 1) continue;
      availableHabits.push({ kind: 'habit', id: habit.id, title: habit.name, minutes: starterMinutes(duration), label: '남은 습관' });
    }
  }

  const open = tasks.filter(task => !task.completed_at);
  const byId = new Map(open.map(task => [task.id, task]));
  const { due } = splitToday(open, (a, b) => a.priority - b.priority || a.position - b.position, nowMs, dayStartHour);
  const chain = todayChain(due, links, byId, doneIds, statuses, dayStartHour, nowMs);
  const availableTasks = nextTasks(due, {
    now: nowMs, hour, dayStartHour, chain, evening: new Set(eveningIds), mitIds, manualOrder,
  });
  const pinned = new Set(mitIds);

  const suggestions: FocusSuggestion[] = [];
  for (let index = 0; index < Math.max(availableTasks.length, availableHabits.length); index++) {
    const task = availableTasks[index];
    if (task) {
      suggestions.push({
        kind: 'task', id: task.id, title: task.title, minutes: starterMinutes(task.duration_minutes),
        label: pinned.has(task.id) ? '오늘의 핵심' : '오늘 할 일',
      });
    }
    if (availableHabits[index]) suggestions.push(availableHabits[index]);
  }
  return suggestions;
}
