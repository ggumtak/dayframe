import { accountInsert, accountRead } from './api';
import { backupPages, type BackupRows, type BackupTable } from './backupAccess';
import type { FocusSession, Habit, HabitLog, Page, Project, Section, Tag, Task, TaskCompletion, TaskTag, User } from './shared';

export type { BackupRows } from './backupAccess';
export type BackupApi = ReturnType<typeof backupApi>;

/** Full snapshots and insert-only restoration, bound to one signed-in owner for the entire transfer. */
export function backupApi(owner: string) {
  const all = <T>(path: string, query: Record<string, string> = {}) =>
    backupPages<T>((offset, limit) => accountRead<Page<T>>(owner, path, { ...query, offset, limit }));
  return {
    me: () => accountRead<User>(owner, '/me'),
    projects: () => all<Project>('/projects'),
    sections: () => all<Section>('/sections'),
    tags: () => all<Tag>('/tags'),
    // Without state or parent filters the API includes completed tasks and subtasks.
    tasks: () => all<Task>('/tasks', { include_kind: 'true' }),
    taskTags: () => all<TaskTag>('/task-tags'),
    completionsSince: (from: string) => all<TaskCompletion>('/task-completions', { from }),
    habits: () => all<Habit>('/habits'),
    habitLogs: (id: string) => all<HabitLog>('/habits/' + encodeURIComponent(id) + '/logs'),
    focusSessions: () => all<FocusSession>('/focus-sessions'),
    insert: <K extends BackupTable>(table: K, rows: BackupRows[K] | readonly BackupRows[K][]) =>
      accountInsert(owner, table, rows),
  };
}
