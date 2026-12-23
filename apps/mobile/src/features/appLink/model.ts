/** The app a task, a habit or a Pomodoro subject is linked to: its package, and the name it was picked under. */
export interface LinkedApp { app: string; appLabel?: string }
export type TaskApps = Readonly<Record<string, LinkedApp>>;

const isMap = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

export const appName = (link: LinkedApp) => link.appLabel?.trim() || link.app;

/** Reads a saved `{ taskId: { app, appLabel } }`; an entry without a package is skipped, never the whole record. */
export function parseTaskApps(raw: string): TaskApps {
  const value: unknown = JSON.parse(raw);
  if (!isMap(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([id, link]) => (isMap(link) && text(link.app)
    ? [[id, { app: link.app, ...(text(link.appLabel) ? { appLabel: link.appLabel } : {}) }]] : [])));
}

/** `links` with each `[from, to]` pair's link on the copy too. The same object when none of them had one. */
export function copyLinks(links: TaskApps, pairs: Iterable<readonly [from: string, to: string]>): TaskApps {
  const copies = [...pairs].filter(([from]) => links[from]).map(([from, to]) => [to, links[from]] as const);
  return copies.length ? { ...links, ...Object.fromEntries(copies) } : links;
}

export function dropLinks(links: TaskApps, ids: Iterable<string>): TaskApps {
  const gone = new Set([...ids].filter(id => links[id]));
  return gone.size ? Object.fromEntries(Object.entries(links).filter(([id]) => !gone.has(id))) : links;
}

/** The habit's own app first, then the apps of its Pomodoro subjects, each package once. */
export function habitApps(meta?: { app?: string; appLabel?: string; pomodoro?: { subjects?: readonly Partial<LinkedApp>[] } }): LinkedApp[] {
  const found = new Map<string, LinkedApp>();
  for (const { app, appLabel } of [meta ?? {}, ...(meta?.pomodoro?.subjects ?? [])]) {
    if (app && !found.has(app)) found.set(app, { app, ...(appLabel ? { appLabel } : {}) });
  }
  return [...found.values()];
}

/** The one app a habit's row can open: its own, or the only one among its subjects. */
export function habitApp(meta?: Parameters<typeof habitApps>[0]): LinkedApp | undefined {
  const apps = habitApps(meta);
  return meta?.app || apps.length === 1 ? apps[0] : undefined;
}

/** A task start the owner made by hand, waiting for its session to appear. */
export interface PendingOpen { taskId: string; at: number }

/** Longer than this after the tap, the owner has moved on: starting the timer is enough. */
export const OPEN_WITHIN_MS = 3000;

/**
 * What to do with a waiting start now that `running` is the session in progress: `wait` while it is still the one
 * before it (or none), `open` when it is the one just started, `drop` when too much time went by.
 */
export function pendingOpen(pending: PendingOpen, running: { task_id: string | null; started_at: string } | null, now: number): 'open' | 'wait' | 'drop' {
  if (now - pending.at > OPEN_WITHIN_MS) return 'drop';
  return running?.task_id === pending.taskId && Date.parse(running.started_at) >= pending.at ? 'open' : 'wait';
}
