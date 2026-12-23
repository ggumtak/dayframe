import { Temporal } from "@js-temporal/polyfill";
import { feedbackKey, feedbackLimit, parseFeedback, replaceFeedback, validFeedbackText } from "../../../packages/shared/scheduleFeedback.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import {
  defaultPlanning, planningDayKey, planningKey, planningWindow, readPlanningDay, readPlanningSettings,
  type PlanningPage,
} from "../../../packages/shared/planning.ts";
import {
  boundHabitId, MAX_DRAFT_PRIORITIES, planningBindingsKey, planningDraftKey, type PlanningRole, readPlanningBindings,
  readPlanningDraft, sameDraftContent, unboundPlanning,
} from "../../../packages/shared/planningExtras.ts";
import { equalData, readDayData } from "../../../packages/shared/dayChanges.ts";
import { allDayKinds, habitDaysList, normalizeWeekdays } from "../../../packages/shared/dayTypes.ts";
import { parseRecordDate } from "../../../packages/shared/recordDate.ts";
import type { Habit, HabitLog, Task } from "../../../packages/shared/types.ts";
import type { Supabase } from "./http.ts";

export const planningAreas = ["schedule_feedback", "planning_settings", "planning_day", "planning_bindings", "planning_draft"] as const;
export function isPlanningArea(area: unknown): area is typeof planningAreas[number] {
  return planningAreas.some(name => name === area);
}

type Row = { revision: number; payload: unknown };
type Args = Record<string, unknown>;
type Read = (db: Supabase, key: string) => Promise<Row | undefined>;
/** REST access as the connection's owner. Kept narrow so this module never needs the MCP context. */
export type PlanningRest = {
  /** Every habit, including archived ones. */
  habits(): Promise<Habit[]>;
  logOn(habitId: string, date: string): Promise<HabitLog | undefined>;
  putLog(habitId: string, date: string, body: { status: "completed" | "skipped"; count?: number }): Promise<HabitLog>;
  openTasks(): Promise<Task[]>;
};
const stale = "Planning changed. Read get_personal_record again before editing.";
const switches = { enabled: "enabled", open_on_boot: "openOnBoot", quiet_until_done: "quietUntilDone" } as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function only(args: Args, allowed: readonly string[], message = "Supply only fields for this planning area.") {
  if (Object.keys(args).some(k => k !== "area" && !allowed.includes(k))) throw new RecordError(message);
}

/** Only account state crosses MCP. Permissions, enrollment and immediate DND control stay on the phone. */
export async function planningRecord(db: Supabase, read: Read, zone: string, hour: number, args: Args, edit: boolean,
  rest: PlanningRest) {
  const { area } = args;
  if (area === "schedule_feedback") {
    only(args, edit ? ["revision", "date", "content"] : ["date"]);
    const today = logicalDay(zone, hour);
    const date = !edit && !("date" in args) ? today : args.date;
    if (typeof date !== "string" || !parseRecordDate(date) || date > today) {
      throw new RecordError("Supply YYYY-MM-DD for today or a past day.");
    }
    const key = feedbackKey(date);
    const row = await read(db, key);
    const prior = row?.revision ?? 0;
    const page = row ? parseFeedback(date, row.payload) : undefined;
    if (page === null) throw new RecordError("Unsupported planning record. Do not overwrite.");
    if (!edit) return { area, date, revision: prior, value: page
      ? { text: page.content, other_texts: page.otherTexts ?? [] } : null };
    if (args.revision !== prior) throw new RecordError(stale);
    const text = args.content;
    if (!validFeedbackText(text)) throw new RecordError("Supply valid content up to " + feedbackLimit + " Unicode code points.");
    if ((page?.content ?? "") === text) return { area, date, revision: prior };
    const value = replaceFeedback(page, text, page?.content ?? "");
    const revision = await compareAndSet(db, read, key, prior, value);
    return { area, date, revision };
  }
  if (area === "planning_bindings") return bindings(db, read, zone, hour, args, edit, rest);
  if (area === "planning_draft") return draft(db, read, zone, hour, args, edit, rest);
  if (area === "planning_day" && edit && args.role === "evening") return evening(db, read, zone, hour, args, rest);
  const { revision, date, status } = args;
  const daily = area === "planning_day";
  const allowed = daily ? ["date", "status", "role"] : [...Object.keys(switches), "cutoff_minutes"];
  if (!isPlanningArea(area) || Object.keys(args).some(k => k !== "area" &&
    !(edit ? k === "revision" || allowed.includes(k) : daily && k === "date"))) {
    throw new RecordError("Supply only fields for this planning area.");
  }
  if (edit && daily && "role" in args && args.role !== "morning") throw new RecordError("role must be morning or evening.");
  if (edit && (!Number.isSafeInteger(revision) || !allowed.some(k => k !== "role" && k in args))) {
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
  let habit: Awaited<ReturnType<typeof logRole>> | undefined;
  if (daily) {
    const day = row && decode(() => readPlanningDay(key, row.payload));
    const value = { status: day?.status ?? "pending", at: day?.at ?? null };
    if (!edit) return { ...info, enabled: settings.enabled, value };
    if (!settings.enabled || target !== today() || (status !== "done" && status !== "skipped")) {
      throw new RecordError("Only the enabled current planning day can be marked done or skipped.");
    }
    if (day?.status === "done" && status !== "done") throw new RecordError("Completed planning cannot be undone.");
    // The bound morning habit owns achievement: log it first (absolute, never an increment), then settle the day.
    // A retry after a partial failure finds the log and only settles.
    habit = await logRole(db, read, rest, "morning", target, status);
    if (day?.status === status) return { ...info, value, ...habit && { habit } };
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

  try {
    const saved = await exchange(db, read, key, prior, next);
    return { ...info, revision: saved, ...habit && { habit } };
  } catch (error) {
    if (habit?.logged && error instanceof RecordError) {
      throw new RecordError("The morning habit was logged, but the planning day was not settled: " + error.message
        + " Read planning_day again and retry with its revision; the habit will not be logged twice.");
    }
    throw error;
  }
}

/** The RPC can return a competing write with the same revision, or omit the row on a full page. */
async function compareAndSet(db: Supabase, read: Read, key: string, prior: number, value: object) {
  const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
    { known: {}, changes: [{ key, revision: prior, value }] });
  const saved = rows[0] ?? await read(db, key);
  if (saved?.revision !== prior + 1 || !equalData(saved.payload, value)) throw new RecordError(stale);
  return saved.revision;
}

function exchange(db: Supabase, read: Read, key: string, prior: number, value: object) {
  return compareAndSet(db, read, key, prior, { ...value, writeId: crypto.randomUUID() });
}

function decode<T>(read: () => T): T {
  try { return read(); } catch { throw new RecordError("Unsupported planning record. Do not overwrite."); }
}

/** The logical day for the account clock, the same one the phone and planning days use. */
function logicalDay(zone: string, hour: number) {
  return planningWindow(Temporal.Now.zonedDateTimeISO(zone), hour, hour * 60 + 1).date;
}

async function readBindings(db: Supabase, read: Read) {
  const row = await read(db, planningBindingsKey);
  return { revision: row?.revision ?? 0, value: row ? decode(() => readPlanningBindings(row.payload)) : undefined };
}

type Availability = "unbound" | "live" | "archived" | "missing" | "incompatible";
function availability(id: string | null, habits: readonly Habit[]): { habit?: Habit; availability: Availability } {
  if (!id) return { availability: "unbound" };
  const habit = habits.find(h => h.id === id);
  if (!habit) return { availability: "missing" };
  if (habit.archived_at) return { habit, availability: "archived" };
  return { habit, availability: habit.cadence === "daily" && habit.target_count === 1 ? "live" : "incompatible" };
}

const roleStatus = (log: HabitLog | undefined) => log?.status === "completed" ? log.count >= 1 ? "done" : "pending"
  : log?.status === "skipped" ? "skipped" : log?.status === "frozen" ? "frozen" : "pending";

/**
 * Writes the bound role's habit log for `date` when it is not already terminal. A missing, archived or incompatible
 * habit gets no synthetic log (the planning day alone settles a morning, as in 3.6.0).
 */
async function logRole(db: Supabase, read: Read, rest: PlanningRest, role: PlanningRole, date: string, outcome: "done" | "skipped") {
  const { value } = await readBindings(db, read);
  const id = boundHabitId(value, role);
  if (!id) return undefined;
  const { habit, availability: state } = availability(id, await rest.habits());
  if (state !== "live" || !habit) return { id, availability: state, logged: false };
  const log = await rest.logOn(id, date);
  const status = roleStatus(log);
  // An explicit skip never undoes a completion. Repeating a finish never adds to the count.
  const write = outcome === "done" ? status !== "done" : status === "pending";
  if (write) await rest.putLog(id, date, outcome === "done" ? { status: "completed", count: 1 } : { status: "skipped" });
  return { id, name: habit.name, availability: state, logged: write, status: write ? outcome : status };
}

/** Evening done or skip: only the bound evening habit's log for the current logical day. Never the morning day. */
async function evening(db: Supabase, read: Read, zone: string, hour: number, args: Args, rest: PlanningRest) {
  only(args, ["role", "date", "status"], "Evening planning takes area, role, date and status only.");
  const { date, status } = args;
  const today = logicalDay(zone, hour);
  if (date !== today || (status !== "done" && status !== "skipped")) {
    throw new RecordError("Evening planning needs the current logical date and status done or skipped.");
  }
  const result = await logRole(db, read, rest, "evening", today, status);
  if (!result) throw new RecordError("No evening planning habit is bound. Bind one with planning_bindings first.");
  if (result.availability !== "live") throw new RecordError("The evening planning habit is " + result.availability + ". Rebind it in the app or with planning_bindings.");
  return { area: "planning_day", role: "evening", date: today, habit: result };
}

async function bindingView(db: Supabase, read: Read, zone: string, hour: number, rest: PlanningRest) {
  const { revision, value } = await readBindings(db, read);
  const habits = await rest.habits();
  const date = logicalDay(zone, hour);
  const role = async (name: PlanningRole) => {
    const id = boundHabitId(value, name);
    const { habit, availability: state } = availability(id, habits);
    const status = state === "live" ? roleStatus(await rest.logOn(id!, date)) : undefined;
    return { habit_id: id, ...habit && { name: habit.name }, availability: state, ...status && { today_status: status } };
  };
  return { revision, date, configured: !!value, value, roles: { morning: await role("morning"), evening: await role("evening") } };
}

/** A planning habit is due every logical day exactly once, so its log alone says whether planning happened. */
async function bindable(db: Supabase, read: Read, habits: readonly Habit[], id: string, date: string) {
  const habit = habits.find(h => h.id === id);
  if (!habit) throw new RecordError("Use a habit ID from list_habits.");
  if (habit.archived_at) throw new RecordError("That habit is archived. Restore it first.");
  if (habit.cadence !== "daily" || habit.target_count !== 1) throw new RecordError("A planning habit must be daily with a target of 1.");
  if (habit.start_date > date) throw new RecordError("That habit has not started yet.");
  const meta = (await read(db, "dayframe-habit-meta-v1"))?.payload as Record<string, { days?: unknown; weekdays?: unknown }> | undefined;
  const schedule = meta && typeof meta === "object" ? meta[id] : undefined;
  if (habitDaysList(schedule?.days as never).length || normalizeWeekdays(schedule?.weekdays)) {
    throw new RecordError("A planning habit must be due every day. Clear its day types and weekdays in the app first.");
  }
}

async function bindings(db: Supabase, read: Read, zone: string, hour: number, args: Args, edit: boolean, rest: PlanningRest) {
  if (!edit) {
    only(args, []);
    return { area: "planning_bindings", ...await bindingView(db, read, zone, hour, rest) };
  }
  only(args, ["revision", "morning_habit_id", "evening_habit_id"]);
  const roles = (["morning", "evening"] as const).filter(role => role + "_habit_id" in args);
  if (!Number.isSafeInteger(args.revision) || !roles.length) {
    throw new RecordError("Supply the current revision and morning_habit_id and/or evening_habit_id (null clears).");
  }
  const { revision, value } = await readBindings(db, read);
  if (args.revision !== revision) throw new RecordError(stale);
  const date = logicalDay(zone, hour);
  const habits = await rest.habits();
  // Both roles are applied first and the pair is validated once, so a swap in one call works.
  const pair = { morning: boundHabitId(value, "morning"), evening: boundHabitId(value, "evening") };
  for (const role of roles) {
    const id = args[role + "_habit_id"];
    if (id !== null && (typeof id !== "string" || !uuid.test(id.toLowerCase()))) throw new RecordError(role + "_habit_id must be a habit ID or null.");
    const habitId = id === null ? null : (id as string).toLowerCase();
    if (habitId && habitId !== boundHabitId(value, role)) await bindable(db, read, habits, habitId, date);
    pair[role] = habitId;
  }
  if (pair.morning && pair.morning === pair.evening) throw new RecordError("One habit cannot hold both planning roles.");
  const next = { ...(value ?? unboundPlanning), morningHabitId: pair.morning, eveningHabitId: pair.evening };
  if (value && value.morningHabitId === next.morningHabitId && value.eveningHabitId === next.eveningHabitId) {
    return { area: "planning_bindings", revision, changed: false };
  }
  const { writeId: _old, ...fresh } = next;
  void _old;
  const saved = await exchange(db, read, planningBindingsKey, revision, fresh);
  const view = await bindingView(db, read, zone, hour, rest);
  return { area: "planning_bindings", ...view, revision: Math.max(saved, view.revision), changed: true };
}

/** The task's own local calendar day, the same comparison the phone's morning reconciliation uses. */
const localDay = (task: Task) => task.due_at
  ? Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone).toPlainDate().toString() : null;

async function draft(db: Supabase, read: Read, zone: string, hour: number, args: Args, edit: boolean, rest: PlanningRest) {
  const today = logicalDay(zone, hour);
  const tomorrow = Temporal.PlainDate.from(today).add({ days: 1 }).toString();
  const calendar = await read(db, "dayframe-day-type-v1");
  const { calendar: state } = decode(() => readDayData(calendar?.payload, undefined));
  const kinds = allDayKinds(state.custom, state.hiddenBuiltins).map(({ id, label }) => ({ id, label }));
  if (!edit) {
    only(args, ["date"]);
    const date = args.date ?? tomorrow;
    if (date !== today && date !== tomorrow) throw new RecordError("Read the draft for the current logical day or tomorrow.");
    const key = planningDraftKey(date);
    const row = await read(db, key);
    const value = row ? decode(() => readPlanningDraft(key, row.payload)) : null;
    const tasks = (await rest.openTasks()).filter(task => !task.parent_task_id && localDay(task) === date);
    return {
      area: "planning_draft", date, revision: row?.revision ?? 0, editable: date === tomorrow,
      value: value && { day_kind: value.dayKind, mit_ids: value.mitIds, occurrences: value.occurrences, updated_at: value.updatedAt },
      day_kinds: kinds,
      candidates: tasks.slice(0, 100).map(task => ({ id: task.id, title: task.title, due: task.due_at })),
    };
  }
  only(args, ["revision", "date", "day_kind", "mit_ids"]);
  const { revision, date, day_kind: dayKind, mit_ids: ids } = args;
  if (!Number.isSafeInteger(revision) || !("day_kind" in args) || !Array.isArray(ids)) {
    throw new RecordError("Supply revision, date, day_kind (null keeps the calendar) and mit_ids ([] for none).");
  }
  if (date !== tomorrow) throw new RecordError("Only tomorrow's draft (" + tomorrow + ") can be edited.");
  if (dayKind !== null && (typeof dayKind !== "string" || !kinds.some(k => k.id === dayKind))) {
    throw new RecordError("day_kind must be an active day type ID or null.");
  }
  if (ids.length > MAX_DRAFT_PRIORITIES || new Set(ids).size !== ids.length
    || !ids.every(id => typeof id === "string" && uuid.test(id))) {
    throw new RecordError("mit_ids takes up to three distinct task IDs.");
  }
  const key = planningDraftKey(tomorrow);
  const row = await read(db, key);
  if ((row?.revision ?? 0) !== revision) throw new RecordError(stale);
  const before = row ? decode(() => readPlanningDraft(key, row.payload)) : undefined;
  const open = new Map((await rest.openTasks()).map(task => [task.id, task]));
  const picks = (ids as string[]).map(id => open.get(id));
  if (picks.some(task => !task || localDay(task) !== tomorrow)) {
    throw new RecordError("Each priority must be an open task due on " + tomorrow + ". Read planning_draft for candidates.");
  }
  // Proposals only: saving never moves a task, changes the calendar, accepts the draft or logs a habit.
  const value = decode(() => readPlanningDraft(key, {
    version: 1, date: tomorrow, dayKind, mitIds: ids,
    occurrences: picks.map(task => ({ id: task!.id, due: task!.due_at! })),
    updatedAt: new Date().toISOString(), writeId: crypto.randomUUID(),
  }));
  if (before && sameDraftContent(before, value)) return { area: "planning_draft", date: tomorrow, revision: row!.revision, changed: false };
  const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
    { known: {}, changes: [{ key, revision, value }] });
  const saved = rows[0] ?? await read(db, key);
  if (saved?.revision !== Number(revision) + 1 || (saved.payload as Args)?.writeId !== value.writeId) throw new RecordError(stale);
  return { area: "planning_draft", date: tomorrow, revision: saved.revision, changed: true,
    note: "Saved as a proposal. The owner accepts it on the phone in the morning." };
}
