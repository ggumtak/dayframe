import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { parityBackend } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const task = (n: number, day: string) => ({
  id: id(n), kind: "focus", title: "할 일 " + n, notes: null, priority: 4, position: n * 1024, project_id: null, section_id: null,
  parent_task_id: null, due_at: new Date(day + "T00:00:00+09:00").toISOString(), all_day: true, timezone: "Asia/Seoul", recurrence_rule: null,
  recurrence_mode: "schedule", recurrence_local_time: null, duration_minutes: null, completed_at: null, updated_at: "2026-12-01T00:00:00Z",
});
const at = async (clock: string, hour: number, run: (b: Awaited<ReturnType<typeof parityBackend>>) => Promise<void>) => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(clock + "+09:00") });
  try {
    await run(await parityBackend({ metadata: { df1_personal_prefs_v1_dayStartHour: "00000001:00000002|" + hour }, tables: {
      tasks: [task(1, "2026-12-22"), task(2, "2026-12-23"), task(3, "2026-12-24")],
      habits: [{ id: id(50), name: "물", timezone: "Asia/Seoul", archived_at: null, cadence: "daily", target_count: 1 }],
    } }));
  } finally { mock.timers.reset(); }
};
const statuses = (value: any) => value.tasks.map((row: any) => row.status);
const logged = async (b: Awaited<ReturnType<typeof parityBackend>>, args: object = {}) => {
  await b.call("log_habit", { habit_id: id(50), ...args });
  return b.calls.findLast(call => call.method === "POST" && call.path.endsWith("habit_logs"))!.body!.log_date;
};

test("after midnight and before the owner's day begins, today is still the day before, as in the app", () =>
  at("2026-12-24T01:30:00", 4, async b => {
    const all = await b.ok("list_tasks", { view: "all" });
    assert.deepEqual([all.today, statuses(all)], ["2026-12-23", ["overdue", "today", "upcoming"]]);
    assert.equal((await b.ok("list_tasks")).total, 2);
    assert.equal((await b.ok("list_habits")).habits[0].today, "2026-12-23");
    assert.deepEqual((({ due, status }) => [due, status])((await b.ok("add_task", { text: "우유 사기" })).added), ["2026-12-23", "today"]);
    assert.equal(await logged(b), "2026-12-23");
    assert.equal(await logged(b, { date: "2026-12-24" }), "2026-12-24");
  }));

test("once the day has begun, or without a later start, today is the calendar day", async () => {
  for (const [clock, hour] of [["2026-12-24T04:00:00", 4], ["2026-12-24T01:30:00", 0]] as const) await at(clock, hour, async b => {
    const all = await b.ok("list_tasks", { view: "all" });
    assert.deepEqual([all.today, statuses(all)], ["2026-12-24", ["overdue", "overdue", "today"]]);
    assert.equal(await logged(b), "2026-12-24");
  });
});

test("overdue tasks are not moved to the calendar day before the owner's day begins", async () => {
  const moves = (b: Awaited<ReturnType<typeof parityBackend>>) => b.calls.filter(call => call.path.endsWith("rpc/dayframe_mcp_change")).length;
  await at("2026-12-24T01:30:00", 4, async b => {
    const message = await b.refused("move_overdue_to_today");
    assert.match(message, /^Nothing was moved\. .*still 2026-12-23 until the day begins at 04:00.*on 2026-12-24\. This works from 04:00/);
    assert.equal(b.writes().length, 0);
  });
  for (const [clock, hour] of [["2026-12-24T04:00:00", 4], ["2026-12-24T01:30:00", 0]] as const) await at(clock, hour, async b => {
    await b.call("move_overdue_to_today");
    assert.equal(moves(b), 1);
  });
});
