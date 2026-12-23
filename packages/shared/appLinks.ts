// The apps the owner linked to tasks, habits and 뽀모도로 subjects. A link holds a package name, which only the phone can
// pick from the apps it has. The app and the MCP server read them here.

/** The app a task, a habit or a Pomodoro subject is linked to: its package, and the name it was picked under. */
export interface LinkedApp { app: string; appLabel?: string }
export type TaskApps = Readonly<Record<string, LinkedApp>>;

const isMap = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

export const appName = (link: LinkedApp) => link.appLabel?.trim() || link.app;

/** The link kept in a stored habit, subject or task entry, if it has a readable one. */
export const linkOf = (value: unknown): LinkedApp | undefined => (isMap(value) && text(value.app)
  ? { app: value.app, ...(text(value.appLabel) ? { appLabel: value.appLabel } : {}) } : undefined);

/** A saved `{ taskId: { app, appLabel } }`; an entry without a package is skipped, never the whole record. */
export function readTaskApps(value: unknown): TaskApps {
  if (!isMap(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([id, entry]) => {
    const link = linkOf(entry);
    return link ? [[id, link]] : [];
  }));
}

/** Every link the account's records hold, repeats included: habits and their subjects, rotations, tasks and the run's list. */
export function linksInRecords(records: { habits?: unknown; rotations?: unknown; tasks?: unknown; allowed?: unknown }): LinkedApp[] {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const values = (value: unknown) => (isMap(value) ? Object.values(value) : []);
  return [
    ...values(records.habits).flatMap((meta) => [meta, ...(isMap(meta) && isMap(meta.pomodoro) ? list(meta.pomodoro.subjects) : [])]),
    ...list(records.rotations).flatMap((group) => (isMap(group) ? list(group.items) : [])),
    ...values(records.tasks),
    ...list(records.allowed).map((entry) => (isMap(entry) ? { app: entry.package, appLabel: entry.label } : null)),
  ].flatMap((entry) => linkOf(entry) ?? []);
}
