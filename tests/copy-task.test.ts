import assert from "node:assert/strict";
import { test } from "node:test";
import { parityBackend, type Tables } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const task = (n: number, parent: number | null, more: object = {}) => ({
  id: id(n), kind: "focus", title: "할 일 " + n, notes: null, priority: 4, position: n * 1024, project_id: null, section_id: null,
  parent_task_id: parent && id(parent), due_at: null, all_day: false, timezone: "Asia/Seoul", recurrence_rule: null, recurrence_mode: "schedule",
  recurrence_local_time: null, duration_minutes: null, completed_at: null, updated_at: "2026-12-01T00:00:00Z", ...more,
});
const due = { due_at: "2030-01-07T00:00:00Z", all_day: true };
const tables = (): Tables => ({
  tasks: [task(1, null, { project_id: id(90), section_id: id(80), ...due, recurrence_rule: "FREQ=DAILY", duration_minutes: 30, notes: "메모" }),
    task(2, 1, { ...due, kind: "check" }), task(3, 1, { completed_at: "2026-12-02T00:00:00Z" }), task(4, 2, { position: 5 }),
    task(5, 2, { completed_at: "2026-12-02T00:00:00Z" }), task(6, null, { project_id: id(90), position: 9000 })],
  projects: [{ id: id(90), name: "업무", position: 1 }],
  tags: [{ id: id(21), name: "외출" }],
  task_tags: [{ id: "a", task_id: id(1), tag_id: id(21) }, { id: "b", task_id: id(2), tag_id: id(21) }, { id: "c", task_id: id(6), tag_id: id(21) }],
});
const apps = "dayframe-task-apps-v1", reminders = "dayframe-reminder-overrides", links = "dayframe-task-links-v1", pomos = "dayframe-task-pomodoro-v1";

test("a copy brings the checklist unchecked and undated, and leaves the original alone", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  const app = { android: "com.example" };
  b.records.set(apps, { revision: 1, payload: { [id(1)]: app, [id(6)]: app } });
  b.records.set(reminders, { revision: 1, payload: { tasks: { [id(1)]: 5 }, habits: {} } });
  const before = structuredClone(b.tables.tasks);
  const { added, warning } = await b.ok("add_task", { copy_of: id(1) });
  assert.equal(warning, undefined);
  assert.equal(added.subtasks, 2);
  assert.deepEqual(b.tables.tasks.slice(0, 6), before);
  const [root, ...children] = b.tables.tasks.slice(6);
  assert.deepEqual([root.id, root.project_id, root.section_id, root.position, root.recurrence_rule, root.duration_minutes, root.notes, root.due_at],
    [added.id, id(90), id(80), 9000 + 1024, "FREQ=DAILY", 30, "메모", due.due_at]);
  assert.deepEqual(children.map(row => [row.title, row.kind, row.parent_task_id, row.position, row.due_at, row.completed_at]),
    [["할 일 2", "check", added.id, 1024, undefined, undefined], ["할 일 3", "focus", added.id, 2048, undefined, undefined]]);
  assert.deepEqual(b.tables.task_tags.slice(3).map(row => [row.task_id, row.tag_id]), [[added.id, id(21)]]);
  assert.deepEqual(b.records.get(apps)!.payload, { [id(1)]: app, [id(6)]: app, [added.id]: app });
  assert.equal(b.records.get(reminders)!.revision, 1);
});

test("a subtask copied out keeps its open subtasks, dates, reminder and start condition; the original waits for its own delete", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  b.records.set(reminders, { revision: 1, payload: { tasks: { [id(2)]: "off", [id(6)]: 10 }, habits: { h: "08:00" } } });
  b.records.set(links, { revision: 1, payload: { [id(4)]: { kind: "task", id: id(2) }, [id(6)]: { kind: "task", id: id(2) } } });
  const result = await b.ok("add_task", { copy_of: id(2), top_level: true });
  const [root, child, ...rest] = b.tables.tasks.slice(6);
  assert.deepEqual([rest.length, root.parent_task_id, root.project_id, root.section_id, root.due_at, root.kind], [0, undefined, id(90), id(80), due.due_at, "check"]);
  assert.deepEqual([child.title, child.parent_task_id, child.position], ["할 일 4", root.id, 5]);
  assert.deepEqual(result.original, { id: id(2), title: "할 일 2", still_there: true, done_subtasks_not_copied: 1 });
  assert.deepEqual(result.waiting_for_original, [{ id: id(6), copy_to_wait_for: root.id }]);
  assert.match(result.next, /start_after/);
  assert.ok(b.tables.tasks.some(row => row.id === id(2)));
  assert.deepEqual(b.records.get(reminders)!.payload, { tasks: { [id(2)]: "off", [id(6)]: 10, [root.id]: "off" }, habits: { h: "08:00" } });
  assert.deepEqual(b.records.get(links)!.payload[child.id], { kind: "task", id: root.id });
  assert.deepEqual(b.records.get(links)!.payload[id(6)], { kind: "task", id: id(2) });
});

test("a task's own 뽀모도로 goes with the copy, for a checklist and for a subtask set apart", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  const plan = { focus: 50, rest: 10, rounds: 2 }, other = { focus: 25, rest: 5, rounds: 3 };
  b.records.set(pomos, { revision: 1, payload: { [id(1)]: plan, [id(2)]: other } });
  const whole = await b.ok("add_task", { copy_of: id(1) });
  const child = b.tables.tasks.find(row => row.parent_task_id === whole.added.id && row.title === "할 일 2")!;
  assert.deepEqual(b.records.get(pomos)!.payload, { [id(1)]: plan, [id(2)]: other, [whole.added.id]: plan, [child.id]: other });
  const alone = await b.ok("add_task", { copy_of: id(2), top_level: true });
  assert.deepEqual(b.records.get(pomos)!.payload[alone.added.id], other);
});

test("an open subtask under a done one comes along, and a task waiting for a nested subtask is named", async () => {
  const rows = tables();
  rows.tasks!.push(task(7, 5, { title: "완료 아래 열린 일" }));
  const b = await parityBackend({ personal: false, tables: rows });
  b.records.set(links, { revision: 1, payload: { [id(6)]: { kind: "task", id: id(7) } } });
  const result = await b.ok("add_task", { copy_of: id(2), top_level: true });
  const kept = b.tables.tasks.find(row => row.title === "완료 아래 열린 일" && row.id !== id(7))!;
  assert.equal(kept.parent_task_id, result.added.id);
  assert.equal(result.added.subtasks, 2);
  assert.equal(result.original.done_subtasks_not_copied, 1);
  assert.deepEqual(result.waiting_for_original, [{ id: id(6), copy_to_wait_for: kept.id }]);
});

test("when nothing answers after the copy, the answer says it may exist", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  let sent = false;
  b.hooks.lose = call => sent ||= call.path.endsWith("create_tasks_with_kind");
  assert.match(await b.refused("add_task", { copy_of: id(6) }), /may already exist/);
  assert.equal(b.tables.tasks.length, 7);
});

test("a lost reply is not a second copy, a refused one is an error, and mixed calls write nothing", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  await b.refused("add_task", { copy_of: id(1), top_level: true });
  await b.refused("add_task", { copy_of: id(1), text: "내일 회의" });
  await b.refused("add_task", { copy_of: id(77) });
  await b.refused("add_task", { top_level: true, text: "내일 회의" });
  await b.refused("add_task", {});
  assert.equal(b.writes().length, 0);
  b.hooks.lose = call => call.path.endsWith("create_tasks_with_kind");
  assert.equal((await b.ok("add_task", { copy_of: id(6) })).added.title, "할 일 6");
  assert.equal(b.tables.tasks.length, 7);
  b.hooks.lose = undefined;
  b.tables.tasks.push(...Array.from({ length: 50 }, (_, i) => task(100 + i, 6)));
  assert.match(await b.refused("add_task", { copy_of: id(6) }), /in the app/);
});
