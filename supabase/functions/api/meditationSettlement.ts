import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { readDayData, dayKeys } from "../../../packages/shared/dayChanges.ts";
import { allDayKinds, dayKindOn, habitApplies, onWeekday, normalizeWeekdays } from "../../../packages/shared/dayTypes.ts";
import { isMeditation, type Resolution, type Settlement } from "../../../packages/shared/meditation.ts";
import type { FocusSession, Habit, Task, TaskCompletion } from "../../../packages/shared/types.ts";
import { ApiProblem, readJson, type Supabase } from "./http.ts";
import { nextOccurrence, occurrenceFloor } from "./schedule.ts";
import { instant, localDate, timezone, uuid } from "./validation.ts";

export const settlementInput = z.strictObject({
  session: uuid.refine(isMeditation), finished: instant, elapsed: z.int().nonnegative().optional(), zone: timezone, hour: z.int().min(0).max(5), date: localDate,
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("task"), id: uuid, due_at: instant.nullable(), occurrence_at: instant.nullable(),
      updated_at: instant, recurrence_rule: z.string().max(2048).nullable(), recurrence_mode: z.enum(["completion", "schedule"]),
      recurrence_anchor_at: instant.nullable(), timezone, includeOverdue: z.boolean() }),
    z.strictObject({ kind: z.literal("habit"), id: uuid, desired: z.int().positive(),
      observed: z.strictObject({ count: z.int().positive(), created_at: instant }).nullable() }),
  ]),
});
const equal = (a: string | null, b: string | null) => a === b || (!!a && !!b && Temporal.Instant.from(a).equals(b));

export async function settle(request: Request, db: Supabase, owner: string) {
  const input = await readJson(request, settlementInput);
  return { data: { result: await apply(db, owner, input) } };
}

async function apply(db: Supabase, owner: string, input: Settlement): Promise<Resolution> {
  const { target: t, finished, zone, hour, date, session } = input;
  const user_id = "eq." + owner;
  const [focus] = await db.rest<FocusSession[]>("focus_sessions", { id: "eq." + session, user_id });
  if (!focus || focus.user_id !== owner || focus.status !== "completed" || !focus.ended_at ||
    focus.task_id !== (t.kind === "task" ? t.id : null) || focus.habit_id !== (t.kind === "habit" ? t.id : null)) {
    throw new ApiProblem(409, "CONFLICT", "No matching completed session");
  }
  const start = Temporal.Instant.from(focus.started_at).toZonedDateTimeISO(zone);
  const day = start.toPlainDate().subtract({ days: start.hour < hour ? 1 : 0 });
  const ended = Date.parse(focus.ended_at);
  const net = ended - start.epochMilliseconds;
  const reported = Date.parse(finished);
  // The phone's two clocks round separately, and network time may step back during a session. Within 60 seconds
  // the saved session is right. Take the later end, so an end still in the future is refused as before.
  const done = Temporal.Instant.fromEpochMilliseconds(Math.max(reported, ended));
  const age = Date.now() - done.epochMilliseconds;
  if (day.toString() !== date || net < 60000 || net > focus.planned_seconds * 1000 || focus.planned_seconds > 10800 ||
    reported < ended - 60000 || age < -60000 || (input.elapsed != null && input.elapsed < net)) return "review";

  const filter = { user_id, id: "eq." + t.id };
  if (t.kind === "task") {
    const [previous] = await db.rest<{ task_id: string; result: TaskCompletion }[]>("task_completions",
      { user_id, request_id: "eq." + session, select: "task_id,result" });
    if (previous) return previous.task_id === t.id && equal(previous.result.occurrence_due_at, t.due_at) ? "applied" : "review";
    if (age > 30 * 86400000 || input.elapsed == null ||
      Math.abs(reported - start.epochMilliseconds - input.elapsed) > 60000) return "review";
    const [task] = await db.rest<Task[]>("tasks", filter);
    if (!task || task.completed_at || !equal(task.updated_at, t.updated_at) || !equal(task.occurrence_at, t.occurrence_at)
      || !equal(task.due_at, t.due_at) || task.timezone !== t.timezone || task.recurrence_rule !== t.recurrence_rule
      || task.recurrence_mode !== t.recurrence_mode || !equal(task.recurrence_anchor_at, t.recurrence_anchor_at)) return "skipped";
    const due = t.due_at && Temporal.Instant.from(t.due_at).toZonedDateTimeISO(t.timezone).toPlainDate().toString();
    if (due ? due > date || (due < date && !t.includeOverdue) : task.recurrence_rule) return "skipped";
    if (task.recurrence_rule && !task.recurrence_anchor_at) return "review";
    const after = t.recurrence_mode === "completion" ? done : occurrenceFloor(task, done);
    const next = task.recurrence_rule && task.recurrence_anchor_at
      ? nextOccurrence(task.recurrence_rule, task.timezone, task.recurrence_anchor_at, after,
        task.all_day, task.recurrence_local_time, task.recurrence_mode) : null;
    await db.rest("rpc/complete_task", {}, "POST", { p_task: t.id, p_request: session, p_revision: t.updated_at,
      p_next_due: next, p_completed_at: done.toString() });
    return "applied";
  }

  const [habit] = await db.rest<Habit[]>("habits", filter);
  if (!habit) return "skipped";
  if (zone !== habit.timezone || t.desired !== (t.observed?.count ?? 0) + 1) return "review";
  const pages = await db.rest<{ record_key: string; payload: unknown }[]>("dayframe_account_records",
    { record_key: "in.(" + dayKeys.slice(0, 2).join(",") + ")", select: "record_key,payload" });
  const page = (key: string) => pages.find(p => p.record_key === key)?.payload;
  const { calendar: c, meta } = readDayData(page(dayKeys[0]), page(dayKeys[1]));
  const schedule = meta[t.id] as { days?: typeof meta[string]["days"]; weekdays?: unknown } | undefined;
  const eligible = habitApplies(schedule?.days, dayKindOn(date, c.kinds, c.week, c.custom, c.hiddenBuiltins),
    allDayKinds(c.custom, c.hiddenBuiltins).map(k => k.id)) && onWeekday(normalizeWeekdays(schedule?.weekdays), date);
  // Even a newly ineligible day may already have a committed outcome after a lost reply.
  return db.rest<Resolution>("rpc/settle_meditation_habit", {}, "POST", {
    p_session: session, p_habit: t.id, p_date: date, p_hour: hour, p_zone: habit.timezone,
    p_observed: t.observed?.count ?? 0, p_created: t.observed?.created_at ?? null, p_eligible: eligible,
  });
}
