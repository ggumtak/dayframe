import { Temporal } from "@js-temporal/polyfill";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { planningWindow } from "../../../packages/shared/planning.ts";
import type { Habit, Task } from "../../../packages/shared/types.ts";
import type { Supabase } from "./http.ts";

// Mirrored phone records that the task run and Today read: the day's priorities (오늘의 핵심 · 오늘 저녁) and the
// manual Today order. Their payloads keep the exact phone shapes. No write id is injected into these frozen formats:
// a write is verified by its revision plus the returned canonical payload.
export const personalEditAreas = ["daily_focus", "today_order"] as const;
export function isPersonalEditArea(area: unknown): area is typeof personalEditAreas[number] {
  return personalEditAreas.some(name => name === area);
}

type Row = { revision: number; payload: unknown };
type Args = Record<string, unknown>;
type Read = (db: Supabase, key: string) => Promise<Row | undefined>;
export type EditRest = { openTasks(): Promise<Task[]>; habits(): Promise<Habit[]> };

const focusKey = "dayframe-daily-focus-v1";
const orderKey = "dayframe-today-order-v1";
const stale = "Changed on another device. Read get_personal_record again before editing.";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_MIT = 3;
// The Today sort is a setting that syncs with the account (df1_today_sort), apart from this record.
const manualNote = "manual sort (직접 정렬) on the phone; other sorts ignore this order";

function only(args: Args, allowed: readonly string[]) {
  if (Object.keys(args).some(k => k !== "area" && !allowed.includes(k))) throw new RecordError("Supply only fields for this area.");
}

export const logicalDay = (zone: string, hour: number) =>
  planningWindow(Temporal.Now.zonedDateTimeISO(zone), hour, hour * 60 + 1).date;

type Focus = { date: string; mitIds: string[]; eveningIds: string[] };
/** The phone's own normalization (mit.ts): anything else reads as an empty day. */
function readFocus(raw: unknown): Focus {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Args : {};
  const ids = (value: unknown, limit = Infinity) => Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === "string" && !!id))].slice(0, limit) : [];
  return typeof row.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.date)
    ? { date: row.date, mitIds: ids(row.mitIds, MAX_MIT), eveningIds: ids(row.eveningIds) }
    : { date: "", mitIds: [], eveningIds: [] };
}

function readOrder(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || !raw.every(key => typeof key === "string")) throw new RecordError("Unreadable Today order. Do not overwrite.");
  return raw;
}

async function write(db: Supabase, read: Read, key: string, revision: number, value: unknown) {
  const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
    { known: {}, changes: [{ key, revision, value }] });
  // A conflict returns the competing row. The exchange page can also end before our key.
  const saved = rows[0] ?? await read(db, key);
  if (saved?.revision !== revision + 1 || !equalData(saved.payload, value)) throw new RecordError(stale);
  return saved.revision;
}

function taskIds(value: unknown, field: string, open: ReadonlyMap<string, Task>, max = 200) {
  if (!Array.isArray(value) || value.length > max || new Set(value).size !== value.length
    || !value.every(id => typeof id === "string" && uuid.test(id))) {
    throw new RecordError(field + " takes up to " + max + " distinct task IDs.");
  }
  if (!value.every(id => open.has(id))) throw new RecordError(field + " may only contain open tasks from list_tasks.");
  return value as string[];
}

export async function personalEdit(db: Supabase, read: Read, zone: string, hour: number, args: Args, edit: boolean, rest: EditRest) {
  const area = args.area;
  const today = logicalDay(zone, hour);
  if (area === "daily_focus") {
    const row = await read(db, focusKey);
    const revision = row?.revision ?? 0;
    const stored = readFocus(row?.payload);
    const current = stored.date === today ? stored : { date: today, mitIds: [], eveningIds: [] };
    if (!edit) {
      only(args, []);
      return { area, date: today, revision, value: { mit_ids: current.mitIds, evening_ids: current.eveningIds } };
    }
    only(args, ["revision", "date", "mit_ids", "evening_ids"]);
    if (!Number.isSafeInteger(args.revision) || !("mit_ids" in args || "evening_ids" in args)) {
      throw new RecordError("Supply revision, date and mit_ids and/or evening_ids.");
    }
    if (args.date !== today) throw new RecordError("Only the current logical day (" + today + ") can be edited.");
    if (args.revision !== revision) throw new RecordError(stale);
    const open = new Map((await rest.openTasks()).map(task => [task.id, task]));
    const next: Focus = {
      date: today,
      mitIds: "mit_ids" in args ? taskIds(args.mit_ids, "mit_ids", open, MAX_MIT) : current.mitIds,
      eveningIds: "evening_ids" in args ? taskIds(args.evening_ids, "evening_ids", open) : current.eveningIds,
    };
    if (equalData(next, stored)) return { area, date: today, revision, changed: false };
    return { area, date: today, revision: await write(db, read, focusKey, revision, next), changed: true };
  }
  if (area === "today_order") {
    const row = await read(db, orderKey);
    const revision = row?.revision ?? 0;
    const saved = readOrder(row?.payload);
    const [tasks, habits] = await Promise.all([rest.openTasks(), rest.habits()]);
    const open = new Map(tasks.map(task => [task.id, task]));
    const active = new Map(habits.filter(habit => !habit.archived_at).map(habit => [habit.id, habit]));
    const label = (key: string) => key.startsWith("habit:") ? active.get(key.slice(6))?.name : open.get(key)?.title;
    if (!edit) {
      only(args, []);
      // The record is one global array covering many days. Only keys that are still live are shown.
      const live = saved.filter(key => label(key) !== undefined);
      return { area, revision, total: saved.length, applies_when: manualNote,
        order: live.slice(0, 200).map(key => ({ key, kind: key.startsWith("habit:") ? "habit" : "task", title: label(key) })) };
    }
    only(args, ["revision", "ordered_ids"]);
    const ids = args.ordered_ids;
    if (!Number.isSafeInteger(args.revision) || !Array.isArray(ids) || !ids.length || ids.length > 128 || new Set(ids).size !== ids.length) {
      throw new RecordError("Supply revision and ordered_ids: distinct open task IDs or habit:<habit ID> keys.");
    }
    if (!ids.every(key => typeof key === "string" && (key.startsWith("habit:") ? uuid.test(key.slice(6)) && active.has(key.slice(6)) : open.has(key)))) {
      throw new RecordError("ordered_ids may only contain open task IDs and habit:<active habit ID> keys.");
    }
    if (args.revision !== revision) throw new RecordError(stale);
    // Like the in-app assistant: the listed keys go first in that order, every other key keeps its relative order.
    const chosen = new Set(ids as string[]);
    const next = [...ids as string[], ...saved.filter(key => !chosen.has(key))];
    if (equalData(next, saved)) return { area, revision, changed: false, applies_when: manualNote };
    return { area, revision: await write(db, read, orderKey, revision, next), changed: true, applies_when: manualNote };
  }
  throw new RecordError("Invalid area");
}
