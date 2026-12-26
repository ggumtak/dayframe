import { Temporal } from '@js-temporal/polyfill';
import * as Notifications from 'expo-notifications';

import { HABIT_PREFIX, HABIT_SNOOZE_PREFIX, reminderId, SNOOZE_PREFIX } from './plan';

// Widget taps can withdraw an occurrence while an older plan is queued or waiting on Android.
const pending = new Set<Set<string>>();

export async function withCancellations(work: (withdrawn: ReadonlySet<string>) => Promise<void>): Promise<void> {
  const withdrawn = new Set<string>();
  pending.add(withdrawn);
  try { await work(withdrawn); } finally { pending.delete(withdrawn); }
}

async function withdraw(ids: string[]): Promise<void> {
  for (const plan of pending) for (const id of ids) plan.add(id);
  await Promise.all(ids.flatMap((id) => [
    Notifications.cancelScheduledNotificationAsync(id).catch(() => {}),
    Notifications.dismissNotificationAsync(id).catch(() => {}),
  ]));
}

/** Withdraws everything about one occurrence: its pending alert, a snoozed copy and anything on screen. */
export async function cancelOccurrence(taskId: string, occurrence: string): Promise<void> {
  const ids = [reminderId(taskId, occurrence), SNOOZE_PREFIX + reminderId(taskId, occurrence).slice('task-'.length)];
  await withdraw(ids);
}

/** Withdraws today's alert and snooze, plus the rest of a completed week. */
export async function cancelHabitAlert(habitId: string, date: string, through = date): Promise<void> {
  const ids: string[] = [];
  for (let day = date; ; day = Temporal.PlainDate.from(day).add({ days: 1 }).toString()) {
    ids.push(HABIT_PREFIX + habitId + '-' + day, HABIT_SNOOZE_PREFIX + habitId + '-' + day);
    if (day >= through) break;
  }
  await withdraw(ids);
}
