import assert from "node:assert/strict";
import { test } from "node:test";
import { parityBackend, type Tables } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const list = id(90), other = id(91), section = id(80), far = id(81), habit = id(70);
const task = (n: number, more: object = {}) => ({
  id: id(n), kind: "focus", title: "Task " + n, notes: null, priority: 4, position: n * 1024, project_id: null, section_id: null, parent_task_id: null,
  due_at: null, all_day: false, timezone: "Asia/Seoul", recurrence_rule: null, recurrence_mode: "schedule", recurrence_anchor_at: null,
  recurrence_local_time: null, occurrence_at: null, duration_minutes: null, completed_at: null, updated_at: "2026-12-01T00:00:00Z", ...more,
});
const tables = (tasks: ReturnType<typeof task>[]): Tables => ({
  tasks,
  projects: [{ id: list, name: "업무", position: 1 }, { id: other, name: "개인", position: 2 }],
  sections: [{ id: section, name: "이번 달", project_id: list, position: 1 }, { id: far, name: "이번 달", project_id: other, position: 1 }],
  habits: [{ id: habit, name: "산책", archived_at: null }, { id: id(71), name: "옛 습관", archived_at: "2026-01-01T00:00:00Z" }],
});
const links = "dayframe-task-links-v1", reminders = "dayframe-reminder-overrides", order = "dayframe-today-order-v1";

test("section takes a name inside the task's own list and nothing is written for a wrong one", async () => {
  const b = await parityBackend({ personal: false, tables: tables([task(1, { project_id: list }), task(2, { parent_task_id: id(1) })]) });
  assert.equal((await b.ok("update_task", { task_id: id(1), section: "이번 달" })).updated.section, "이번 달");
  assert.equal(b.tables.tasks[0].section_id, section);
  const before = b.writes().length;
  await b.refused("update_task", { task_id: id(1), section: "없는 섹션", title: "바뀌면 안 됨" });
  await b.refused("update_task", { task_id: id(1), section: far });
  await b.refused("update_task", { task_id: id(1), project: "새 목록", section: "이번 달" });
  await b.refused("update_task", { task_id: id(2), section: "이번 달" });
  assert.equal(b.writes().length, before);
  // Moving to another list looks the name up there.
  await b.ok("update_task", { task_id: id(1), project: "개인", section: "이번 달" });
  assert.equal(b.tables.tasks[0].section_id, far);
  await b.ok("update_task", { task_id: id(1), section: "" });
  assert.equal(b.tables.tasks[0].section_id, null);
});

test("duration and repeat mode change alone, and a mode needs a repeat", async () => {
  const b = await parityBackend({ tables: tables([task(1, { duration_minutes: 20 }), task(2, { recurrence_rule: "FREQ=DAILY", due_at: "2026-12-01T00:00:00Z" })]) });
  await b.ok("update_task", { task_id: id(1), duration_minutes: 45 });
  assert.equal(b.tables.tasks[0].duration_minutes, 45);
  await b.ok("update_task", { task_id: id(1), duration_minutes: 0 });
  assert.equal(b.tables.tasks[0].duration_minutes, null);
  await b.refused("update_task", { task_id: id(1), duration_minutes: 1441 });
  await b.refused("update_task", { task_id: id(1), recurrence_mode: "completion" });
  await b.ok("update_task", { task_id: id(2), recurrence_mode: "completion" });
  assert.equal(b.tables.tasks[1].recurrence_mode, "completion");
});

test("a reminder keeps every other reminder, including one saved in between", async () => {
  const b = await parityBackend({ personal: false, tables: tables([task(1)]) });
  b.records.set(reminders, { revision: 3, payload: { tasks: { [id(5)]: 10 }, habits: { [habit]: "08:00" }, rewriteTime: "22:00" } });
  let raced = false;
  b.hooks.before = call => {
    if (raced || !call.path.endsWith("exchange_records")) return;
    raced = true;
    b.records.set(reminders, { revision: 4, payload: { tasks: { [id(5)]: 10, [id(6)]: "off" }, habits: { [habit]: "08:00" }, rewriteTime: "22:00" } });
  };
  assert.equal((await b.ok("update_task", { task_id: id(1), reminder: 90 })).updated.reminder, 90);
  assert.deepEqual(b.records.get(reminders), { revision: 5,
    payload: { tasks: { [id(5)]: 10, [id(6)]: "off", [id(1)]: 90 }, habits: { [habit]: "08:00" }, rewriteTime: "22:00" } });
  assert.equal((await b.ok("update_task", { task_id: id(1), reminder: "off" })).updated.reminder, "off");
  assert.equal("reminder" in (await b.ok("update_task", { task_id: id(1), reminder: "default" })).updated, false);
  for (const reminder of [-1, 1.5, 43201, "soon", true]) await b.refused("update_task", { task_id: id(1), reminder });
});

test("start_after refuses loops, itself, closed tasks and archived habits, and moves the task in a hand-sorted Today", async () => {
  const b = await parityBackend({ personal: false, tables: tables([task(1), task(2), task(3), task(4, { completed_at: "2026-12-01T00:00:00Z" })]) });
  b.records.set(order, { revision: 1, payload: [id(1), id(2), id(3), "habit:" + habit] });
  await b.ok("update_task", { task_id: id(1), start_after: { task_id: id(3) } });
  assert.deepEqual(b.records.get(links)!.payload, { [id(1)]: { kind: "task", id: id(3) } });
  assert.deepEqual(b.records.get(order)!.payload, [id(2), id(3), id(1), "habit:" + habit]);
  const before = b.writes().length;
  for (const start_after of [{ task_id: id(1) }, { task_id: id(4) }, { habit_id: id(71) }, { task_id: id(2), habit_id: habit }, "Task 2"]) {
    await b.refused("update_task", { task_id: id(1), start_after });
  }
  assert.match(await b.refused("update_task", { task_id: id(3), start_after: { task_id: id(1) } }), /already waits/);
  assert.equal(b.writes().length, before);
  // Its follower comes along.
  assert.deepEqual((await b.ok("update_task", { task_id: id(3), start_after: { habit_id: habit } })).updated.start_after, { habit_id: habit });
  assert.deepEqual(b.records.get(order)!.payload, [id(2), "habit:" + habit, id(3), id(1)]);
  await b.ok("update_task", { task_id: id(1), start_after: "none" });
  assert.deepEqual(b.records.get(links)!.payload, { [id(3)]: { kind: "habit", id: habit } });
});

test("skipping moves one occurrence on, and a repeated call skips nothing more", async () => {
  const due = "2030-01-07T00:00:00Z"; // Monday 09:00 in Seoul
  const b = await parityBackend({ tables: tables([task(1), task(2, { due_at: due, recurrence_anchor_at: due, recurrence_rule: "FREQ=WEEKLY", recurrence_local_time: "09:00:00" })]) });
  const skip = { task_id: id(2), skip_occurrence: "2030-01-07 09:00" };
  assert.equal((await b.ok("update_task", skip)).updated.due, "2030-01-14 09:00");
  assert.equal(b.tables.tasks[1].recurrence_rule, "FREQ=WEEKLY");
  assert.match(await b.refused("update_task", skip), /now due 2030-01-14 09:00/);
  await b.refused("update_task", { task_id: id(1), skip_occurrence: "2030-01-07" });
  await b.refused("update_task", { ...skip, schedule: "내일" });
  assert.equal(b.tables.tasks[1].due_at, "2030-01-14T00:00:00Z");
});

test("position orders a section and the subtasks of a parent, and renumbers only without room", async () => {
  const b = await parityBackend({ tables: tables([task(1), task(2), task(3), task(4, { project_id: list }),
    task(5, { parent_task_id: id(1), position: 0 }), task(6, { parent_task_id: id(1), position: 0 }), task(7, { parent_task_id: id(1), position: 0 })]) });
  const sorted = (parent: string | null) => b.tables.tasks.filter(t => t.parent_task_id === parent && !t.project_id)
    .sort((x, y) => (x.position as number) - (y.position as number)).map(t => t.id);
  await b.ok("update_task", { task_id: id(3), position: { before: id(2) } });
  assert.deepEqual(sorted(null), [id(1), id(3), id(2)]);
  assert.equal(b.writes().length, 1);
  await b.ok("update_task", { task_id: id(1), position: "bottom" });
  assert.deepEqual(sorted(null), [id(3), id(2), id(1)]);
  await b.ok("update_task", { task_id: id(7), position: { after: id(5) } });
  assert.deepEqual(sorted(id(1)), [id(5), id(7), id(6)]);
  await b.refused("update_task", { task_id: id(1), position: { after: id(4) } });
  await b.refused("update_task", { task_id: id(1), position: { after: id(1) } });
  await b.refused("update_task", { task_id: id(1), position: "first" });
});

test("a detail that cannot be saved after the task is reported, not hidden", async () => {
  const b = await parityBackend({ tables: tables([task(1)]) });
  b.hooks.before = call => { if (call.path.endsWith("exchange_records")) throw new TypeError("offline"); };
  const result = await b.ok("update_task", { task_id: id(1), title: "새 이름", reminder: 5 });
  assert.equal(result.updated.title, "새 이름");
  assert.match(result.warning, /except the reminder/);
});

test("list_tasks shows section, reminder and start condition without personal permission", async () => {
  const b = await parityBackend({ personal: false, tables: tables([task(1, { project_id: list, section_id: section }), task(2)]) });
  b.records.set(links, { revision: 1, payload: { [id(1)]: { kind: "habit", id: habit } } });
  b.records.set(reminders, { revision: 1, payload: { tasks: { [id(1)]: 5 }, habits: {} } });
  const [first, second] = (await b.ok("list_tasks", { view: "all" })).tasks;
  assert.deepEqual([first.section, first.reminder, first.start_after], ["이번 달", 5, { habit_id: habit }]);
  assert.deepEqual(["section", "reminder", "start_after"].filter(key => key in second), []);
});

test("null for an argument left out clears nothing", async () => {
  const b = await parityBackend({ tables: tables([task(1, { duration_minutes: 20, project_id: list, section_id: section })]) });
  b.records.set(links, { revision: 1, payload: { [id(1)]: { kind: "habit", id: habit } } });
  b.records.set(reminders, { revision: 1, payload: { tasks: { [id(1)]: 5 }, habits: {} } });
  await b.ok("update_task", { task_id: id(1), title: "이름만", section: null, duration_minutes: null, reminder: null, start_after: null, position: null,
    skip_occurrence: null, recurrence_mode: null });
  assert.equal(b.writes().length, 1);
  assert.deepEqual([b.tables.tasks[0].duration_minutes, b.tables.tasks[0].section_id], [20, section]);
});

test("a new task takes its section, length, reminder and start condition", async () => {
  const b = await parityBackend({ personal: false, tables: tables([task(1)]) });
  const { added, warning } = await b.ok("add_task", { text: "보고서 #업무", section: "이번 달", duration_minutes: 50, reminder: 1440, start_after: { habit_id: habit } });
  assert.equal(warning, undefined);
  const saved = b.tables.tasks.find(t => t.id === added.id)!;
  assert.deepEqual([saved.section_id, saved.duration_minutes, saved.project_id], [section, 50, list]);
  assert.deepEqual(b.records.get(links)!.payload, { [added.id]: { kind: "habit", id: habit } });
  assert.equal(b.records.get(reminders)!.payload.tasks[added.id], 1440);
  const count = b.tables.tasks.length;
  await b.refused("add_task", { text: "아직 #없는목록", section: "이번 달" });
  await b.refused("add_task", { text: "반복 대기", start_after: { task_id: id(55) } });
  assert.deepEqual([b.tables.tasks.length, b.tables.projects.length], [count, 2]);
});

test("notes that do not fit are refused, not saved cut", async () => {
  const b = await parityBackend({ tables: { tasks: [{ id: "11111111-1111-4111-8111-111111111111", title: "보고서", kind: "focus", notes: "처음 글", project_id: null, section_id: null,
    parent_task_id: null, priority: 4, position: 1024, due_at: null, all_day: false, completed_at: null, timezone: "Asia/Seoul", recurrence_rule: null }] } });
  const task_id = "11111111-1111-4111-8111-111111111111", long = "가".repeat(10_000) + "끝";
  assert.match(await b.refused("add_task", { text: "독후감 쓰기", notes: long }), /10000/);
  assert.match(await b.refused("update_task", { task_id, notes: long, title: "새 이름" }), /10000/);
  assert.deepEqual(b.tables.tasks.map(row => [row.title, row.notes]), [["보고서", "처음 글"]]);
  const { tasks: [{ notes_revision }] } = await b.ok("list_tasks", { view: "all" });
  const { updated } = await b.ok("update_task", { task_id, notes: long.slice(1), notes_revision });
  assert.equal(b.tables.tasks[0].notes, long.slice(1));
  await b.ok("update_task", { task_id, notes: "", notes_revision: updated.notes_revision });
  assert.equal(b.tables.tasks[0].notes, null);
});

test("add_task whose reply was lost answers with the task instead of asking for a second one", async () => {
  const b = await parityBackend();
  const post = (call: { method: string; path: string }) => call.method === "POST" && /create_tasks_with_kind$/.test(call.path);
  b.hooks.lose = post;
  const { added } = await b.ok("add_task", { text: "우유 사기", duration_minutes: 10 });
  assert.deepEqual(b.tables.tasks.map(row => [row.id, row.title]), [[added.id, "우유 사기"]]);
  b.hooks.lose = call => post(call) || (call.method === "GET" && /tasks/.test(call.path) && call.query.has("id"));
  assert.match(await b.refused("add_task", { text: "빵 사기" }), /may already exist.*list_tasks before adding/);
  // The check answers that it is not there, so it may be added again.
  b.hooks.lose = undefined;
  b.hooks.before = call => { if (post(call)) throw new TypeError("offline"); };
  assert.doesNotMatch(await b.refused("add_task", { text: "계란 사기" }), /may already exist/);
  assert.equal(b.tables.tasks.length, 2);
});
