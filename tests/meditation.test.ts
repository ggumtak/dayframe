import assert from "node:assert/strict";
import { test } from "node:test";
import { meditationId, type Settlement } from "../packages/shared/meditation.ts";
import type { Supabase } from "../supabase/functions/api/http.ts";
import { authenticatedRoute } from "../supabase/functions/api/routes.ts";
import { uuid } from "../supabase/functions/api/validation.ts";

const owner = crypto.randomUUID(), id = crypto.randomUUID(), session = meditationId(crypto.randomUUID());
const started_at = new Date(Date.now() - 86400000).toISOString();
const finished = new Date(Date.parse(started_at) + 600000).toISOString();
const common = { session, finished, zone: "UTC", hour: 0, date: started_at.slice(0, 10) };

function dispatch(target: Settlement["target"], rest: (table: string, filter: Record<string, string>, method?: string, data?: unknown) => unknown) {
  const db = { rest: async (table: string, filter: Record<string, string>, method?: string, data?: unknown) => {
    if (table === "focus_sessions") {
      assert.equal(filter.user_id, "eq." + owner);
      return [{ user_id: owner, started_at, ended_at: finished, status: "completed", planned_seconds: 600,
        task_id: target.kind === "task" ? id : null, habit_id: target.kind === "habit" ? id : null }];
    }
    return rest(table, filter, method, data);
  } } as unknown as Supabase;
  return authenticatedRoute(new Request("https://example.invalid", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...common, target }) }),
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

test("habit CAS preserves skipped days, verifies a lost reply and does not increment twice", async () => {
  let writes = 0;
  let log = { status: "completed", count: 1, created_at: started_at };
  const run = () => dispatch({ kind: "habit", id, observed: { count: 1, created_at: started_at }, desired: 2 },
    (table, filter, method) => {
      if (table === "habits") return [{ id, start_date: common.date, cadence: "daily", target_count: 3 }];
      if (table === "dayframe_account_records") return [];
      if (method !== "PATCH") return [log];
      assert.equal(filter.created_at, "eq." + started_at);
      assert.equal(filter.count, "eq.1");
      assert.equal(filter.status, "eq.completed");
      writes++;
      log = { ...log, count: 2 };
      throw Error("lost reply");
    });
  for (let i = 0; i < 2; i++) assert.deepEqual((await run()).data, { result: "applied" });
  log.status = "frozen";
  assert.deepEqual((await run()).data, { result: "skipped" });
  assert.equal(writes, 1);
});
