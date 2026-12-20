import assert from "node:assert/strict";
import { test } from "node:test";
import { meditationId, type Settlement } from "../packages/shared/meditation.ts";
import type { Supabase } from "../supabase/functions/api/http.ts";
import { authenticatedRoute } from "../supabase/functions/api/routes.ts";
import { uuid } from "../supabase/functions/api/validation.ts";

const owner = crypto.randomUUID(), id = crypto.randomUUID(), session = meditationId(crypto.randomUUID());
const started_at = new Date(Date.now() - 86400000).toISOString();
const finished = new Date(Date.parse(started_at) + 600000).toISOString();
const common = { session, finished, elapsed: 600000, zone: "UTC", hour: 0, date: started_at.slice(0, 10) };

function dispatch(target: Settlement["target"], rest: (table: string, filter: Record<string, string>, method?: string, data?: unknown) => unknown,
  overrides: Partial<Settlement> = {}, start = started_at) {
  const db = { rest: async (table: string, filter: Record<string, string>, method?: string, data?: unknown) => {
    if (table === "focus_sessions") {
      assert.equal(filter.user_id, "eq." + owner);
      return [{ user_id: owner, started_at: start, ended_at: new Date(Date.parse(start) + 600000).toISOString(), status: "completed", planned_seconds: 600,
        task_id: target.kind === "task" ? id : null, habit_id: target.kind === "habit" ? id : null }];
    }
    return rest(table, filter, method, data);
  } } as unknown as Supabase;
  return authenticatedRoute(new Request("https://example.invalid", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...common, target, ...overrides }) }),
    db, owner, ["meditations", "settle"], new URLSearchParams());
}

test("UUIDv8 accepted, delayed schedule replay uses finish and original revision", async () => {
  assert.equal(uuid.parse(session), session);
  const target = { kind: "task", id, due_at: started_at, updated_at: started_at, occurrence_at: null,
    recurrence_rule: "FREQ=DAILY", recurrence_mode: "schedule", recurrence_anchor_at: started_at,
    timezone: "UTC", includeOverdue: false } as const;
  let wrote = false;
  const result = await dispatch(target, (table, _, method, data) => {
    if (table === "task_completions") return [];
    if (table === "tasks") return [{ ...target, all_day: false, recurrence_local_time: null }];
    assert.equal(table, "rpc/complete_task");
    const args = data as Record<string, string>;
    assert.equal(args.p_revision, started_at);
    assert.equal(args.p_completed_at, finished);
    assert.equal(args.p_request, session);
    assert.equal(Date.parse(args.p_next_due), Date.parse(started_at) + 86400000);
    wrote = true;
  });
  assert.ok(wrote);
  assert.deepEqual(result.data, { result: "applied" });
  assert.deepEqual((await dispatch(target, table => table === "tasks" ? [{ ...target, updated_at: finished }] : [])).data, { result: "skipped" });
});

test("habit date is checked against the saved zone and actual start before the atomic RPC", async () => {
  const start = "2025-12-15T16:00:00Z";
  const target = { kind: "habit", id, observed: null, desired: 1 } as const;
  const run = (zone: string, date: string, hour = 0) => dispatch(target, (table, _, method, data) => {
    if (table === "habits") return [{ id, start_date: "2025-01-01", timezone: "Asia/Seoul", cadence: "daily", target_count: 3 }];
    if (table === "dayframe_account_records") return [];
    assert.equal(table, "rpc/settle_meditation_habit");
    assert.equal(method, "POST");
    assert.deepEqual(data, { p_session: session, p_habit: id, p_date: date, p_hour: hour, p_zone: "Asia/Seoul",
      p_observed: 0, p_created: null, p_eligible: true });
    return "applied";
  }, { zone, date, hour, finished: "2025-12-15T16:10:00Z" }, start);
  assert.deepEqual((await run("UTC", "2025-12-15")).data, { result: "review" });
  assert.deepEqual((await run("Asia/Seoul", "2025-12-15")).data, { result: "review" });
  assert.deepEqual((await run("Asia/Seoul", "2025-12-16")).data, { result: "applied" });
  assert.deepEqual((await run("Asia/Seoul", "2025-12-15", 3)).data, { result: "applied" });
});

test("a delayed receipt cannot use a forward wall jump to advance daily recurrence", async () => {
  // Stay inside the normal 30-day replay window so the age guard cannot mask a regression.
  const start = new Date(Date.now() - 6 * 86400000).toISOString();
  const jumped = new Date(Date.parse(start) + 3 * 86400000 + 660000).toISOString();
  const target = { kind: "task", id, due_at: start, updated_at: start, occurrence_at: null,
    recurrence_rule: "FREQ=DAILY", recurrence_mode: "schedule", recurrence_anchor_at: start,
    timezone: "UTC", includeOverdue: false } as const;
  for (const elapsed of [660000, undefined]) {
    const result = await dispatch(target, table => {
      assert.equal(table, "task_completions");
      return [];
    }, { date: start.slice(0, 10), finished: jumped, elapsed }, start);
    assert.deepEqual(result.data, { result: "review" });
  }
});
