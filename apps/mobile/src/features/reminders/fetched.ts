import AsyncStorage from '@react-native-async-storage/async-storage';

import { readPreference } from '@/features/settings/accountPreferences';
import { parsePersonalPrefs } from '@/features/settings/prefs';
import type { FetchedTasks } from '@/features/widget/events';
import { auth } from '@/lib/auth';
import type { Task } from '@/lib/shared';

import { reminderPermission, sameAlertsSince, syncFetchedReminders } from './notify';
import { storedReminderOverrides } from './overrides';
import { loadReminderSettings } from './settings';
import { unsentEdits } from './unsent';

const PERSONAL_PREFS_KEY = 'dayframe-personal-prefs-v1';
const readAccount = () => AsyncStorage.getItem('dayframe-account');

/** Order requests independently of wall time, which can go backwards while the app is running. */
let requested = 0;
let newest = 0;

/**
 * Plans the task alerts from the list a widget fetches, so a task added or changed on another device rings although
 * the app stays closed. Asks the server nothing itself and never asks for a permission. What cannot be read, or changed
 * meanwhile, leaves every alert as it is until the next fetch.
 */
export async function beforeFetch(): Promise<((fetched: FetchedTasks) => Promise<void>) | null> {
  if (await reminderPermission() !== 'granted') return null;
  const request = ++requested;
  const at = Date.now();
  const undisturbed = sameAlertsSince();
  const account = await readAccount();
  if (!account) return null;
  const before = await unsentEdits();
  return async ({ tasks, projects, current }) => {
    // This can wait for the network, which must not hold up the app's own plan or a sign-out.
    let timer: ReturnType<typeof setTimeout>;
    const session = await Promise.race([
      auth.getSession(), new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5000); }),
    ]).finally(() => clearTimeout(timer));
    if (session?.data.session?.user.id !== account) return;
    await syncFetchedReminders(async () => {
      const valid = () => request >= newest && undisturbed() && current();
      if (!valid()) return null;
      const [settings, overrides, prefs, after, owner] = await Promise.all([
        loadReminderSettings(), storedReminderOverrides(), readPreference(PERSONAL_PREFS_KEY).then(parsePersonalPrefs), unsentEdits(),
        readAccount(),
      ]);
      if (owner !== account || !valid()) return null;
      newest = request;
      const byId = new Map(tasks.map((task) => [task.id, task]));
      const names = new Map(projects.map((project) => [project.id, project.name]));
      const children = new Map<string, number>();
      for (const { parent_task_id: parent } of tasks) if (parent) children.set(parent, (children.get(parent) ?? 0) + 1);
      // Sent while the list was on its way counts too: the list may be from before it.
      const edited = [before, after];
      const unsent = (id: string) => {
        const seen = new Set<string>();
        for (let next: string | null | undefined = id; next && !seen.has(next); next = byId.get(next)?.parent_task_id) {
          const task: Task | undefined = byId.get(next);
          if (edited.some((edits) => edits.tasks.has(next!) || (!!task?.project_id && edits.projects.has(task.project_id)))) return true;
          seen.add(next);
        }
        return false;
      };
      return {
        tasks, settings,
        context: {
          projectName: (task) => (task.project_id ? names.get(task.project_id) : undefined),
          openSubtasks: (task) => children.get(task.id) ?? 0,
        },
        extra: {
          overrides, timeFormat: prefs.timeFormat, dayStartHour: prefs.dayStartHour,
          fetched: { at, unsent, anyUnsent: edited.some((edits) => edits.tasks.size + edits.projects.size > 0), current: valid },
        },
      };
    });
  };
}
