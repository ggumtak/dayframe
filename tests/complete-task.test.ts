import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { parityBackend } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const task = (n: number, parent: number | null = null, more: object = {}) => ({
  id: id(n), kind: "focus", title: "할 일 " + n, notes: null, priority: 4, position: n * 1024, project_id: null, section_id: null,
  parent_task_id: parent && id(parent), due_at: null as string | null, all_day: true, timezone: "Asia/Seoul", recurrence_rule: null as string | null,
  recurrence_mode: "schedule", recurrence_anchor_at: null, recurrence_local_time: null, duration_minutes: null, completed_at: null as string | null,
  updated_at: "2026-12-01T00:00:00Z", ...more,
});
const day = (date: string) => new Date(date + "T00:00:00+09:00").toISOString();
const daily = { recurrence_rule: "FREQ=DAILY", due_at: day("2026-12-23"), recurrence_anchor_at: day("2026-12-23") };
const checked = { completed_at: "2026-12-22T00:00:00Z" };
type Backend = Awaited<ReturnType<typeof parityBackend>>;
const using = async (tasks: ReturnType<typeof task>[], run: (b: Backend) => Promise<void>) => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-23T12:00:00+09:00") });
  try { await run(await parityBackend({ tables: { tasks } })); } finally { mock.timers.reset(); }
};
const state = (b: Backend) => Object.fromEntries(b.tables.tasks.map(row =>
  [Number(String(row.id).slice(-2)), row.completed_at ? "done" : row.due_at && row.due_at !== day("2026-12-23") ? String(row.due_at).slice(0, 10) : "open"]));
const times = (b: Backend, n: number) => b.tables.task_completions.filter(row => row.task_id === id(n)).length;
/** Requests that complete or reopen task `n`. */
const about = (n: number) => (call: { method: string; path: string; query: URLSearchParams; body?: Record<string, any> }) =>
  call.path.endsWith("complete_task") ? call.body!.p_task === id(n) : call.method === "PATCH" && call.query.get("id") === "eq." + id(n);

test("completing a one-off task takes its open subtasks at every depth, itself last, and says how many", () =>
  using([task(1), task(2, 1), task(3, 2), task(4, 1, checked), task(5, 1, daily), task(9), task(10, 9)], async b => {
    assert.deepEqual(await b.ok("complete_task", { task_id: id(1) }), { completed: "할 일 1", subtasks_completed: 3 });
    assert.deepEqual(state(b), { 1: "done", 2: "done", 3: "done", 4: "done", 5: "2026-12-23", 9: "open", 10: "open" });
    assert.equal(b.calls.filter(c => c.path.endsWith("complete_task")).at(-1)!.body!.p_task, id(1));
    assert.match(await b.refused("complete_task", { task_id: id(1) }), /already completed. Nothing was changed/);
  }));

test("a task without subtasks answers as before", () => using([task(1), task(2, null, daily)], async b => {
  assert.deepEqual(await b.ok("complete_task", { task_id: id(1) }), { completed: "할 일 1" });
  assert.deepEqual(Object.keys(await b.ok("complete_task", { task_id: id(2) })), ["completed", "next_due"]);
}));

test("completing a repeating checklist unchecks its subtasks for the next round", () =>
  using([task(1, null, daily), task(2, 1, checked), task(3, 1), task(4, 1, checked), task(5, 4, checked)], async b => {
    const { next_due, ...rest } = await b.ok("complete_task", { task_id: id(1) });
    assert.match(next_due, /2026-12-24/);
    assert.deepEqual(rest, { completed: "할 일 1", subtasks_reset: 2 });
    assert.deepEqual(state(b), { 1: "2026-12-23", 2: "open", 3: "open", 4: "open", 5: "done" });
  }));

test("a one-off that stops halfway stays open, says so, and a second call finishes it without repeating anything", () =>
  using([task(1), task(2, 1), task(3, 2, daily), task(4, 1)], async b => {
    b.hooks.before = call => { if (about(2)(call)) throw new Error("offline"); };
    const message = await b.refused("complete_task", { task_id: id(1) });
    assert.match(message, /Stopped halfway: 2 of 3 open subtasks were completed and the task itself is still open/);
    assert.deepEqual(state(b), { 1: "open", 2: "open", 3: "2026-12-23", 4: "done" });
    b.hooks.before = undefined;
    await b.ok("complete_task", { task_id: id(1) });
    assert.deepEqual(state(b), { 1: "done", 2: "done", 3: "2026-12-23", 4: "done" });
    assert.equal(times(b, 3), 1);
  }));

test("a repeating checklist that stops halfway has not moved on, and a second call moves it once", () =>
  using([task(1, null, daily), task(2, 1, checked), task(3, 1, checked)], async b => {
    b.hooks.before = call => { if (about(3)(call)) throw new Error("offline"); };
    assert.match(await b.refused("complete_task", { task_id: id(1) }), /1 of 2 subtasks were unchecked .* has not moved to its next date/);
    assert.deepEqual(state(b), { 1: "open", 2: "open", 3: "done" });
    b.hooks.before = undefined;
    await b.ok("complete_task", { task_id: id(1) });
    assert.deepEqual(state(b), { 1: "2026-12-23", 2: "open", 3: "open" });
    assert.equal(times(b, 1), 1);
  }));

test("a repeating task whose answer was lost is completed once", () => using([task(1, null, daily)], async b => {
  let lost = 0;
  b.hooks.lose = call => about(1)(call) && !lost++;
  await b.ok("complete_task", { task_id: id(1) });
  assert.equal(times(b, 1), 1);
  assert.deepEqual(state(b), { 1: "2026-12-23" });
}));

test("when no answer comes at all, it is called uncertain rather than failed", () => using([task(1, null, daily)], async b => {
  let lost = false;
  b.hooks.lose = call => { lost ||= about(1)(call); return lost; };
  assert.match(await b.refused("complete_task", { task_id: id(1) }), /not certain whether the task was completed.*must not be completed twice/);
  assert.equal(times(b, 1), 1);
}));

test("a subtask another device finished or moved meanwhile is left as it is", () =>
  using([task(1), task(2, 1), task(3, 1, daily)], async b => {
    b.hooks.before = call => {
      if (!about(3)(call)) return;
      b.hooks.before = undefined;
      const later = "2026-12-23T00:00:00Z";
      Object.assign(b.tables.tasks[1], { completed_at: later, updated_at: later });
      Object.assign(b.tables.tasks[2], { due_at: day("2026-12-30"), updated_at: later });
    };
    assert.deepEqual(await b.ok("complete_task", { task_id: id(1) }), { completed: "할 일 1" });
    assert.deepEqual([times(b, 1), times(b, 2), times(b, 3)], [1, 0, 0]);
    assert.equal(b.tables.tasks[2].due_at, day("2026-12-30"));
  }));
