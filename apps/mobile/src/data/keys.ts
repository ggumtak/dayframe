export const keys = {
  me: ['me'] as const,
  rejectedQuickAdds: ['rejected-quick-adds'] as const,
  projects: ['projects'] as const,
  sections: ['sections'] as const,
  tags: ['tags'] as const,
  tasks: ['tasks', 'open'] as const,
  completedTasks: ['tasks', 'completed'] as const,
  completedSubtasks: (parentId: string) => ['tasks', 'completed', 'parent', parentId] as const,
  /** Everything checked off on one logical day, repeating occurrences included. */
  doneOn: (date: string, dayStartHour?: number) => (dayStartHour === undefined
    ? (['tasks', 'done', date] as const)
    : (['tasks', 'done', date, dayStartHour] as const)),
  done: ['tasks', 'done'] as const,
  taskTags: ['task-tags'] as const,
  habits: ['habits'] as const,
  habitLogs: (id: string) => ['habit-logs', id] as const,
  recentHabitLogs: (id: string, limit: number) => ['habit-logs', id, 'recent', limit] as const,
  habitStats: (id: string, through?: string) => (through === undefined
    ? (['habit-stats', id] as const)
    : (['habit-stats', id, through] as const)),
  focus: ['focus-sessions'] as const,
  update: ['app-update'] as const,
  connections: ['mcp-connections'] as const,
};

/**
 * Queries that download a whole history page by page: every completed task, each habit's full log (kept whole
 * on purpose, see readHabitHistory) and every focus session. They refresh on launch, on coming to the front and
 * after writes, but not on the open-app poll, where each one is many requests.
 */
export function isFullHistoryKey(queryKey: readonly unknown[]): boolean {
  const [head, second] = queryKey;
  if (head === keys.focus[0]) return queryKey.length === 1;
  if (head === 'habit-logs') return queryKey.length === 2;
  return head === keys.completedTasks[0] && second === keys.completedTasks[1] && queryKey.length === 2;
}

/** Mutation keys double as the lookup for defaults, so queued writes survive an app restart. */
export const writes = {
  createTask: ['write', 'task', 'create'] as const,
  updateTask: ['write', 'task', 'update'] as const,
  completeTask: ['write', 'task', 'complete'] as const,
  reopenTask: ['write', 'task', 'reopen'] as const,
  deleteTask: ['write', 'task', 'delete'] as const,
  reorderTasks: ['write', 'task', 'reorder'] as const,
  rescheduleOverdue: ['write', 'task', 'reschedule-overdue'] as const,
  setTaskTags: ['write', 'task', 'tags'] as const,
  attachTagByName: ['write', 'task', 'attach-tag-by-name'] as const,
  createProject: ['write', 'project', 'create'] as const,
  updateProject: ['write', 'project', 'update'] as const,
  deleteProject: ['write', 'project', 'delete'] as const,
  createSection: ['write', 'section', 'create'] as const,
  updateSection: ['write', 'section', 'update'] as const,
  deleteSection: ['write', 'section', 'delete'] as const,
  createTag: ['write', 'tag', 'create'] as const,
  updateTag: ['write', 'tag', 'update'] as const,
  deleteTag: ['write', 'tag', 'delete'] as const,
  createHabit: ['write', 'habit', 'create'] as const,
  updateHabit: ['write', 'habit', 'update'] as const,
  deleteHabit: ['write', 'habit', 'delete'] as const,
  setHabitLog: ['write', 'habit', 'log'] as const,
  startFocus: ['write', 'focus', 'start'] as const,
  finishFocus: ['write', 'focus', 'finish'] as const,
  deleteFocus: ['write', 'focus', 'delete'] as const,
};
