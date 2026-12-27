import { askedReminderLabel } from '../reminders/lead.ts';
import type { CommandAction } from './schemas.ts';

type Asked = Pick<CommandAction, 'kind' | 'taskId' | 'date' | 'minutes' | 'recurrenceRule' | 'reminderMinutes'>;

/**
 * The alert a change asks for. It is named as an all-day one only where this change alone settles that the task is all-day:
 * with another change of the task in the same proposal, or one that may move tasks, the lead is named as it was asked.
 * `minutes`: the time the task has now.
 */
export function askedReminder(action: Asked, proposal: readonly Asked[], task?: { due_at: string | null; minutes: number | null }): string | null {
  if (action.reminderMinutes === null) return null;
  const added = action.kind === 'add_task';
  const others = proposal.filter(other => other.kind !== 'add_task' && (other.kind !== 'update_task' || other.taskId === action.taskId));
  const settled = added || (!!task && others.length <= 1);
  // Taking the time from a task without a day puts it on today.
  const dated = action.date !== 'clear' && !!(action.date || task?.due_at || (!added && action.minutes === 'clear') || (action.recurrenceRule && action.recurrenceRule !== 'clear'));
  const timed = typeof action.minutes === 'number' || (action.minutes === null && !!task && task.minutes !== null);
  return askedReminderLabel(action.reminderMinutes, settled && dated && !timed);
}
