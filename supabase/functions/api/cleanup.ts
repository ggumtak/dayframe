import { equalData } from "../../../packages/shared/dayChanges.ts";
import type { HabitPlacementInfo } from "../../../packages/shared/habitLinks.ts";
import { archivedHabitMeta, restoredHabitMeta, withoutFocus, withoutHabitMeta, withoutKeys, withoutLinks, withoutReminders } from "../../../packages/shared/recordCleanup.ts";
import { ApiProblem, type Supabase } from "./http.ts";

// A habit or a task row is gone (or archived), and records that point at it have to follow, as on the phone.
// This runs after the row change succeeded, so a failure here is only a warning: never report the delete as failed.
type Row = { revision: number; payload: unknown };
type Read = (db: Supabase, key: string) => Promise<Row | undefined>;
type Edit = { key: string; name: string; clean(payload: never): unknown };

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
/** A payload in a shape this server does not know is left exactly as it is. */
const known = <T>(test: (value: unknown) => value is T, clean: (value: T) => unknown) => (payload: unknown) => test(payload) ? clean(payload) : payload;
const isMeta = (value: unknown): value is Record<string, HabitPlacementInfo> => isObject(value) && Object.values(value).every(isObject);
const isFocus = (value: unknown): value is { mitIds: string[]; eveningIds: string[] } => isObject(value) && isStrings(value.mitIds) && isStrings(value.eveningIds);

const metaEdit = (clean: (map: Record<string, HabitPlacementInfo>) => unknown): Edit =>
  ({ key: "dayframe-habit-meta-v1", name: "start conditions", clean: known(isMeta, clean) });
const linkEdit = (kind: "task" | "habit", ids: ReadonlySet<string>): Edit => ({ key: "dayframe-task-links-v1", name: "start conditions of tasks",
  clean: known(isObject, links => withoutLinks(links as Record<string, { kind: string; id: string }>, kind, ids)) });
const reminderEdit = (kind: "tasks" | "habits", ids: ReadonlySet<string>): Edit => ({ key: "dayframe-reminder-overrides", name: "reminders",
  clean: known(isObject, value => isObject(value[kind]) ? withoutReminders(value, kind, ids) : value) });
const orderEdit = (key: string, name: string, keys: ReadonlySet<string>): Edit => ({ key, name, clean: known(isStrings, order => withoutKeys(order, keys)) });
const todayKey = "dayframe-today-order-v1";

/** Each record on its own newest revision, so an edit made on the phone meanwhile is kept. Returns what is left undone. */
async function cleanRecords(db: Supabase, read: Read, edits: Edit[]): Promise<string[]> {
  const failed = await Promise.all(edits.map(async ({ key, name, clean }) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const row = await read(db, key);
        if (!row) return [];
        const value = clean(row.payload as never);
        if (value === row.payload || equalData(value, row.payload)) return [];
        const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
          { known: {}, changes: [{ key, revision: row.revision, value }] });
        const saved = rows[0] ?? await read(db, key);
        if (saved?.revision === row.revision + 1 && equalData(saved.payload, value)) return [];
      } catch (error) {
        if (error instanceof ApiProblem && error.status === 401) throw error;
        // The write may have arrived even if its reply did not: the next round reads again and finds nothing to do.
      }
    }
    return [name];
  }));
  return failed.flat();
}

type Access = { records<T>(run: (db: Supabase) => Promise<T>): Promise<T>; habits(): Promise<{ id: string; archived_at: string | null }[]> };
async function report(run: () => Promise<string[]>): Promise<{ warning?: string }> {
  const left = await run().catch(() => ["links and reminders"]);
  return left.length ? { warning: "Done, but these still point at it: " + left.join(", ") + ". The app ignores them." } : {};
}

export function cleanTasks(api: Access, read: Read, tasks: ReadonlySet<string>) {
  return report(() => api.records(db => cleanRecords(db, read, [
    linkEdit("task", tasks), reminderEdit("tasks", tasks), orderEdit(todayKey, "Today order", tasks),
    { key: "dayframe-daily-focus-v1", name: "오늘의 핵심", clean: known(isFocus, focus => withoutFocus(focus, tasks)) },
    { key: "dayframe-task-apps-v1", name: "linked apps", clean: known(isObject, links =>
      Object.keys(links).some(id => tasks.has(id)) ? Object.fromEntries(Object.entries(links).filter(([id]) => !tasks.has(id))) : links) },
  ])));
}

export function cleanHabit(api: Access, read: Read, id: string, change: "delete" | "archive" | "restore") {
  return report(async () => {
    const habits = await api.habits();
    const all = [...new Set([id, ...habits.map(habit => habit.id)])];
    const live = new Set(habits.filter(habit => !habit.archived_at && habit.id !== id).map(habit => habit.id));
    const ids = new Set([id]);
    return api.records(db => cleanRecords(db, read, change === "restore" ? [metaEdit(map => restoredHabitMeta(map, id, live))]
      : change === "archive" ? [metaEdit(map => archivedHabitMeta(map, id, all, live))] : [
        metaEdit(map => withoutHabitMeta(map, id, all)), linkEdit("habit", ids), reminderEdit("habits", ids),
        orderEdit("dayframe-habit-order-v1", "habit order", ids), orderEdit(todayKey, "Today order", new Set(["habit:" + id])),
      ]));
  });
}
