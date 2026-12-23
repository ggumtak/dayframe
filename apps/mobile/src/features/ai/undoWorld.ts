import { claimedAccountId, queryClient } from '@/data/client';
import { keys, writes } from '@/data/keys';
import { type CompleteTaskVars, isTaskHidden } from '@/data/tasks';
import { taskApps } from '@/features/appLink/taskApps';
import { getHabitMetaMap } from '@/features/habits/habitMeta';
import { viewSteps } from '@/features/habitSteps/state';
import { loadReminderOverrides } from '@/features/reminders/overrides';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessSteps } from '@/features/sync/storage';
import { getDailyFocus } from '@/features/tasks/mitStore';
import { taskLinks } from '@/features/tasks/taskLinks';
import { taskPomos } from '@/features/tasks/taskPomo';
import { liveKinds } from '@/features/tasks/useTaskKinds';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import type { FocusSession, Habit, HabitLog, Project, Section, Tag, Task, TaskTag } from '@/lib/shared';

import type { UndoWorld } from './laterUndo';

/** What is on this phone now, as the cache and the stores hold it. Null once another account is signed in. */
export async function readWorld(owner: string): Promise<UndoWorld | null> {
  // A change reaches the cache a moment after it is made.
  await new Promise((done) => setTimeout(done, 0));
  const [reminders, steps, plans] = await Promise.all([loadReminderOverrides(), accessSteps(owner), taskPomos.getWhenReady()]);
  if (claimedAccountId() !== owner) return null;
  const today = logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();
  const { mitIds, eveningIds } = getDailyFocus(today);
  const rows = <T>(key: readonly unknown[]) => queryClient.getQueryData<T[]>(key) ?? [];
  const checked = queryClient.getMutationCache().findAll({ mutationKey: writes.completeTask })
    .map((mutation) => mutation.state.variables as CompleteTaskVars | undefined);
  return {
    tasks: rows<Task>(keys.tasks).filter((task) => !task.completed_at), completed: queryClient.getQueryData<Task[]>(keys.completedTasks),
    checkedAt: (id) => checked.findLast((write) => write?.id === id)?.completed_at,
    hidden: isTaskHidden,
    projects: rows<Project>(keys.projects), sections: rows<Section>(keys.sections), tags: rows<Tag>(keys.tags), taskTags: rows<TaskTag>(keys.taskTags),
    kinds: liveKinds(true).kinds,
    taskExtras: (id) => [mitIds.includes(id), eveningIds.includes(id), reminders.tasks[id] ?? null, taskApps.get()[id] ?? null, plans[id] ?? null, taskLinks.get()[id] ?? null],
    habits: rows<Habit>(keys.habits),
    habitLogs: (id) => queryClient.getQueryData<HabitLog[]>(keys.habitLogs(id)),
    habitExtras: (id) => [getHabitMetaMap()[id] ?? null, reminders.habits[id] ?? null],
    habitSteps: (id) => viewSteps(steps, id, today).map((step) => step.title),
    focus: rows<FocusSession>(keys.focus),
  };
}
