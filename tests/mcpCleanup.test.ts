import assert from "node:assert/strict";
import { test } from "node:test";
import { parityBackend } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [water, stretch, read, sleep] = [1, 2, 3, 4].map(id);
const [t1, t2, t3] = [11, 12, 13].map(id);
const habit = (n: string, name: string) => ({ id: n, name, cadence: "daily", target_count: 1, archived_at: null as string | null, start_date: "2026-01-01", timezone: "Asia/Seoul" });
const task = (n: string, title: string, parent: string | null = null) => ({ id: n, title, parent_task_id: parent, completed_at: null,
  recurrence_rule: null, updated_at: "2026-12-01T00:00:00Z", timezone: "Asia/Seoul", due_at: null, all_day: false, priority: 4, project_id: null });

async function setup() {
  const server = await parityBackend({ personal: false, tables: {
    habits: [habit(water, "물 마시기"), habit(stretch, "스트레칭"), habit(read, "책 읽기"), habit(sleep, "일찍 자기")],
    tasks: [task(t1, "장보기"), task(t2, "우유 사기", t1), task(t3, "저녁 준비")],
  } });
  const put = (key: string, payload: unknown) => server.records.set(key, { revision: 5, payload });
  put("dayframe-habit-meta-v1", { [water]: { after: "wake", timeOfDay: "morning" }, [stretch]: { after: water, timeOfDay: "morning", emoji: "🧘" },
    [read]: { after: stretch, timeOfDay: "morning", future: { keep: 1 } } });
  put("dayframe-reminder-overrides", { tasks: { [t2]: 10, [t3]: 30 }, habits: { [stretch]: "08:00", [sleep]: "22:00" }, rewriteTime: "21:00" });
  put("dayframe-habit-order-v1", [sleep, stretch, water]);
  put("dayframe-today-order-v1", [t1, "habit:" + stretch, t3, t2]);
  put("dayframe-task-links-v1", { [t3]: { kind: "task", id: t2 }, [t1]: { kind: "habit", id: stretch } });
  put("dayframe-task-apps-v1", { [t2]: { app: "com.a" }, [t3]: { app: "com.b", appLabel: "나" } });
  put("dayframe-daily-focus-v1", { date: "2026-12-23", mitIds: [t1, t3], eveningIds: [t2] });
  return server;
}
type Server = Awaited<ReturnType<typeof setup>>;
const payload = (server: Server, key: string) => server.records.get("dayframe-" + key)!.payload;
async function deleteHabit(server: Server) {
  const preview = await server.ok("remove_habit", { habit_id: stretch, mode: "delete" });
  return server.ok("remove_habit", { habit_id: stretch, mode: "delete", expected: "스트레칭", confirm_token: preview.confirm_token, confirm_delete: true });
}
async function deleteTask(server: Server) {
  const preview = await server.ok("delete_task", { task_id: t1 });
  return server.ok("delete_task", { task_id: t1, expected: "장보기", confirm_token: preview.confirm_token, confirm_delete: true });
}

test("deleting a habit over MCP leaves the records as the app's own delete does", async () => {
  const server = await setup();
  assert.deepEqual(await deleteHabit(server), { deleted: "스트레칭" });
  const meta = payload(server, "habit-meta-v1");
  assert.equal(meta[stretch], undefined);
  assert.deepEqual(meta[read], { after: water, timeOfDay: "morning", future: { keep: 1 } });
  // The hidden diary's reminder is in this record. It is kept, and never reported.
  assert.deepEqual(payload(server, "reminder-overrides"), { tasks: { [t2]: 10, [t3]: 30 }, habits: { [sleep]: "22:00" }, rewriteTime: "21:00" });
  assert.deepEqual(payload(server, "habit-order-v1"), [sleep, water]);
  assert.deepEqual(payload(server, "today-order-v1"), [t1, t3, t2]);
  assert.deepEqual(payload(server, "task-links-v1"), { [t3]: { kind: "task", id: t2 } });
});

test("a preview or a refused delete cleans nothing", async () => {
  const server = await setup();
  await server.ok("remove_habit", { habit_id: stretch, mode: "delete" });
  await server.ok("delete_task", { task_id: t1 });
  await server.refused("delete_task", { task_id: t1, expected: "다른 이름", confirm_token: "0".repeat(16), confirm_delete: true });
  assert.ok([...server.records.values()].every(row => row.revision === 5));
});

test("deleting a task cleans the task and its subtasks out of links, reminders, priorities and the Today order", async () => {
  const server = await setup();
  assert.deepEqual(await deleteTask(server), { deleted: "장보기", subtasks: 1 });
  assert.deepEqual(payload(server, "task-links-v1"), {});
  assert.deepEqual(payload(server, "reminder-overrides"), { tasks: { [t3]: 30 }, habits: { [stretch]: "08:00", [sleep]: "22:00" }, rewriteTime: "21:00" });
  assert.deepEqual(payload(server, "daily-focus-v1"), { date: "2026-12-23", mitIds: [t3], eveningIds: [] });
  assert.deepEqual(payload(server, "today-order-v1"), ["habit:" + stretch, t3]);
  assert.deepEqual(payload(server, "task-apps-v1"), { [t3]: { app: "com.b", appLabel: "나" } });
  assert.equal(server.records.get("dayframe-habit-order-v1")!.revision, 5, "an unrelated record is not rewritten");
});

test("archiving relinks followers, and restoring never brings a habit back after an archived one", async () => {
  const server = await setup();
  await server.ok("remove_habit", { habit_id: stretch, mode: "archive" });
  assert.equal(payload(server, "habit-meta-v1")[read].after, water);
  assert.deepEqual(payload(server, "habit-meta-v1")[stretch], { after: water, timeOfDay: "morning", emoji: "🧘" });
  // The habit it followed is archived meanwhile.
  server.tables.habits.find(h => h.id === water)!.archived_at = "2026-12-01T00:00:00Z";
  const archivedAt = "2026-12-02T00:00:00Z";
  server.tables.habits.find(h => h.id === stretch)!.archived_at = archivedAt;
  await server.ok("edit_item", { area: "habits", id: stretch, archive: false, expected: archivedAt });
  assert.equal(payload(server, "habit-meta-v1")[stretch].after, "wake");
});

test("an edit made on the phone during the cleanup is kept", async () => {
  const server = await setup();
  let once = true;
  server.hooks.before = ({ path, body }) => {
    if (!path.endsWith("dayframe_exchange_records") || body!.changes[0].key !== "dayframe-task-links-v1" || !once) return;
    once = false;
    server.records.set("dayframe-task-links-v1", { revision: 6, payload: { ...payload(server, "task-links-v1"), [t2]: { kind: "habit", id: sleep } } });
  };
  assert.deepEqual(await deleteHabit(server), { deleted: "스트레칭" });
  assert.deepEqual(payload(server, "task-links-v1"), { [t3]: { kind: "task", id: t2 }, [t2]: { kind: "habit", id: sleep } });
});

test("a failed cleanup is a warning on a finished delete, and unknown shapes are left alone", async () => {
  const server = await setup();
  server.records.set("dayframe-today-order-v1", { revision: 5, payload: { version: 2, order: [t1] } });
  server.hooks.before = ({ path, body }) => {
    if (path.endsWith("dayframe_exchange_records") && body!.changes[0].key === "dayframe-daily-focus-v1") server.records.get("dayframe-daily-focus-v1")!.revision++;
  };
  const result = await deleteTask(server);
  assert.equal(result.deleted, "장보기");
  assert.match(result.warning, /오늘의 핵심/);
  assert.doesNotMatch(result.warning, /Today order|reminders/);
  assert.deepEqual(payload(server, "today-order-v1"), { version: 2, order: [t1] });
});

test("a write whose reply was lost is checked, not repeated or reported as left undone", async () => {
  const server = await setup();
  server.hooks.lose = ({ path }) => path.endsWith("dayframe_exchange_records");
  assert.deepEqual(await deleteTask(server), { deleted: "장보기", subtasks: 1 });
  assert.equal(server.records.get("dayframe-task-links-v1")!.revision, 6);
});
