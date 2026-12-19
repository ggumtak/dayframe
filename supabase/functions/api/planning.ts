import { Temporal } from "@js-temporal/polyfill";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import {
  defaultPlanning, planningDayKey, planningKey, planningWindow, readPlanningDay, readPlanningSettings,
  type PlanningPage,
} from "../../../packages/shared/planning.ts";
import { parseRecordDate } from "../../../packages/shared/recordDate.ts";
import type { Supabase } from "./http.ts";

export const planningAreas = ["planning_settings", "planning_day"] as const;
export function isPlanningArea(area: unknown): area is typeof planningAreas[number] {
  return planningAreas.some(name => name === area);
}

type Row = { revision: number; payload: unknown };
type Args = Record<string, unknown>;
const stale = "Planning changed. Read get_personal_record again before editing.";
const switches = { enabled: "enabled", open_on_boot: "openOnBoot", quiet_until_done: "quietUntilDone" } as const;

/** Only account state crosses MCP. Permissions, enrollment and immediate DND control stay on the phone. */
export async function planningRecord(db: Supabase, read: (db: Supabase, key: string) => Promise<Row | undefined>,
  zone: string, hour: number, args: Args, edit: boolean) {
  const { area, revision, date, status } = args;
  const daily = area === "planning_day";
  const allowed = daily ? ["date", "status"] : [...Object.keys(switches), "cutoff_minutes"];
  if (!isPlanningArea(area) || Object.keys(args).some(k => k !== "area" &&
    !(edit ? k === "revision" || allowed.includes(k) : daily && k === "date"))) {
    throw new RecordError("Supply only fields for this planning area.");
  }
  if (edit && (!Number.isSafeInteger(revision) || !allowed.some(k => k in args))) {
    throw new RecordError("Supply the current revision and an explicit change.");
  }
  if (daily && (edit || "date" in args) && !parseRecordDate(date)) throw new RecordError("Supply a valid YYYY-MM-DD.");
  const settingsRow = await read(db, planningKey);
  const settings = settingsRow ? decode(() => readPlanningSettings(settingsRow.payload)) : defaultPlanning;
  const today = () => planningWindow(Temporal.Now.zonedDateTimeISO(zone), hour, settings.cutoffMinutes).date;
  const current = today();
  const target = typeof date === "string" ? date : current;
  const key = daily ? planningDayKey(target) : planningKey;
  const row = daily ? await read(db, key) : settingsRow;
  const prior = row?.revision ?? 0;
  if (edit && revision !== prior) throw new RecordError(stale);
  const info = { area, date: daily ? target : current, day_start_hour: hour, revision: prior };
  let next: PlanningPage;
  if (daily) {
    const day = row && decode(() => readPlanningDay(key, row.payload));
    const value = { status: day?.status ?? "pending", at: day?.at ?? null };
    if (!edit) return { ...info, enabled: settings.enabled, value };
    if (!settings.enabled || target !== today() || (status !== "done" && status !== "skipped")) {
      throw new RecordError("Only the enabled current planning day can be marked done or skipped.");
    }
    if (day?.status === status) return { ...info, value };
    if (day?.status === "done") throw new RecordError("Completed planning cannot be undone.");
    next = { version: 1, date: target, status, at: new Date().toISOString() };
  } else {
    if (!edit) return { ...info, value: { enabled: settings.enabled, open_on_boot: settings.openOnBoot,
      quiet_until_done: settings.quietUntilDone, cutoff_minutes: settings.cutoffMinutes } };
    next = { ...settings };
    for (const [name, field] of Object.entries(switches)) {
      if (!(name in args)) continue;
      const value = args[name];
      if (typeof value !== "boolean") throw new RecordError("Planning switches must be boolean.");
      next[field] = value;
    }
    if ("cutoff_minutes" in args) {
      const value = args.cutoff_minutes;
      if (typeof value !== "number" || !Number.isInteger(value) || value <= hour * 60 || value > hour * 60 + 720) {
        throw new RecordError("Cutoff must be after day start and within 12 hours, in local minutes after midnight.");
      }
      next.cutoffMinutes = value;
    }
  }

  // The RPC can return a competing write with the same revision, or omit the row on a full page.
  const writeId = crypto.randomUUID();
  const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
    { known: {}, changes: [{ key, revision: prior, value: { ...next, writeId } }] });
  const saved = rows[0] ?? await read(db, key);
  if (saved?.revision !== prior + 1 || (saved.payload as Args)?.writeId !== writeId) throw new RecordError(stale);
  return { ...info, revision: saved.revision };
}

function decode<T>(read: () => T): T {
  try { return read(); } catch { throw new RecordError("Unsupported planning record. Do not overwrite."); }
}
