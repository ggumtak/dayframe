import assert from "node:assert/strict";
import { test } from "node:test";
import { newReadingBook } from "../packages/shared/readingEdits.ts";
import { type Entry, exerciseLabel, monthKey } from "../packages/shared/workout.ts";
import { parityBackend } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const focus = (n: number, more: object = {}) => ({ id: id(n), user_id: "", created_at: "", task_id: id(31), habit_id: null, status: "completed",
  started_at: "2026-12-0" + n + "T01:00:00Z", ended_at: "2026-12-0" + n + "T01:25:00Z", planned_seconds: 1500, ...more });
const start = Date.parse("2026-11-05T10:00:00Z");
const workout = (n: number): Entry => ({ id: "w" + n, name: "하체", start: start + n * 86_400_000, end: start + n * 86_400_000 + 3_600_000,
  blocks: [[[exerciseLabel("스쿼트", undefined, "무릎 조심"), [["60", "5", 120, true]]]]] });
const month = monthKey(start);
const bookKey = "dayframe-reading-v1-book-" + id(9);
const stamp = (n: number) => ({ on: "2026-11-0" + n, op: "00000000-0000-4000-8000-" + String(n).padStart(12, "0") });
const book = () => newReadingBook(id(9), stamp(1), 1, { title: "가나다", author: "작가", publisher: null, isbn13: null, totalPages: 300, pageSource: "manual", sourceId: null });

type Backend = Awaited<ReturnType<typeof parityBackend>>;
const confirm = async (b: Backend, args: object) => {
  const preview = await b.ok("delete_task", args);
  assert.equal(preview.deleted, false);
  return { preview, args: { ...args, expected: preview.expected, confirm_token: preview.confirm_token, confirm_delete: true } };
};

test("a focus record is deleted alone, after its preview, and never while it runs", async () => {
  const tables = { tasks: [{ id: id(31), title: "보고서" }], focus_sessions: [focus(1), focus(2), focus(3, { status: "running", ended_at: null })] };
  const b = await parityBackend({ personal: false, tables });
  const { preview, args } = await confirm(b, { area: "focus_sessions", id: id(1) });
  assert.deepEqual([preview.item.task, preview.item.minutes, preview.permanent], ["보고서", 25, true]);
  assert.match(preview.warning, /cannot be restored.*focus totals/);
  await b.refused("delete_task", { ...args, expected: "2026-12-02T01:00:00Z" });
  assert.equal(b.writes().length, 0);
  assert.deepEqual(await b.ok("delete_task", args), { deleted: "2026-12-01T01:00:00Z", area: "focus_sessions" });
  assert.deepEqual(b.tables.focus_sessions.map(row => row.id), [id(2), id(3)]);
  assert.match(await b.refused("delete_task", { area: "focus_sessions", id: id(3) }), /still running/);
  await b.refused("delete_task", { area: "focus_sessions", id: id(1) });
  await b.refused("delete_task", { area: "focus_sessions", id: id(2), date: "2026-12-02" });
  await b.refused("delete_task", { area: "focus_sessions", id: id(2), task_id: id(31) });
  assert.equal(b.tables.focus_sessions.length, 2);
});

test("only a completed focus record is said to leave the totals", async () => {
  const b = await parityBackend({ tables: { focus_sessions: [focus(1, { status: "cancelled" })] } });
  const { preview } = await confirm(b, { area: "focus_sessions", id: id(1) });
  assert.match(preview.warning, /cannot be restored/);
  assert.doesNotMatch(preview.warning, /leave the day/);
});

test("a lost reply after a focus delete is told as deleted, and an unknown end as unknown", async () => {
  const b = await parityBackend({ tables: { focus_sessions: [focus(1), focus(2)] } });
  const first = await confirm(b, { area: "focus_sessions", id: id(1) });
  b.hooks.lose = call => call.method === "DELETE";
  assert.equal((await b.ok("delete_task", first.args)).deleted, "2026-12-01T01:00:00Z");
  b.hooks.lose = undefined;
  const second = await confirm(b, { area: "focus_sessions", id: id(2) });
  let gone = false;
  b.hooks.lose = call => (gone ||= call.method === "DELETE");
  assert.match(await b.refused("delete_task", second.args), /not certain/);
});

test("workout and reading deletes need personal permission", async () => {
  const b = await parityBackend({ personal: false });
  b.records.set(month, { revision: 1, payload: { version: 1, rows: [workout(0)] } });
  b.records.set(bookKey, { revision: 1, payload: book() });
  await b.refused("delete_task", { area: "workouts", id: "w0", date: "2026-11-05" });
  await b.refused("delete_task", { area: "reading", id: id(9) });
  assert.equal(b.calls.some(call => call.path.endsWith("dayframe_account_records")), false);
});

test("a workout delete leaves the app's own mark and every other session", async () => {
  const b = await parityBackend();
  b.records.set(month, { revision: 3, payload: { version: 1, rows: [workout(0), workout(1)] } });
  const { preview, args } = await confirm(b, { area: "workouts", id: "w0", date: "2026-11-05" });
  assert.deepEqual(preview.item.exercises, [{ name: "스쿼트", sets: 1, memo: "무릎 조심" }]);
  // Another device adds a session between the preview and the yes.
  b.records.set(month, { revision: 4, payload: { version: 1, rows: [workout(0), workout(1), workout(2)] } });
  assert.deepEqual(await b.ok("delete_task", args), { deleted: "하체", area: "workouts" });
  assert.deepEqual(b.records.get(month)!.payload.rows, [{ id: "w0", deleted: true }, workout(1), workout(2)]);
  await b.refused("delete_task", { area: "workouts", id: "w1", date: "2026-11-05" });
  await b.refused("delete_task", { area: "workouts", id: "w0", date: "2026-11-05" });
});

test("a workout edited since the preview, or during the save, is not deleted", async () => {
  const b = await parityBackend();
  b.records.set(month, { revision: 1, payload: { version: 1, rows: [workout(0)] } });
  const { args } = await confirm(b, { area: "workouts", id: "w0", date: "2026-11-05" });
  const edited = { ...workout(0), name: "하체 수정" };
  let raced = false;
  b.hooks.before = call => {
    if (raced || !call.path.endsWith("exchange_records")) return;
    raced = true;
    b.records.set(month, { revision: 2, payload: { version: 1, rows: [edited] } });
  };
  await b.refused("delete_task", args);
  assert.deepEqual(b.records.get(month)!.payload.rows, [edited]);
  assert.equal((await b.call("delete_task", args)).isError, true);
  assert.deepEqual(b.records.get(month)!.payload.rows, [edited]);
});

test("a book leaves 독서 as in the app: its page and log stay stored", async () => {
  const b = await parityBackend();
  const page = book();
  page.marks["2026-11-02"] = { head: { ...stamp(2), value: 40 }, copies: [] };
  b.records.set(bookKey, { revision: 2, payload: page });
  const { preview, args } = await confirm(b, { area: "reading", id: id(9) });
  assert.deepEqual([preview.item.currentPage, preview.item.logged_days], [40, 1]);
  assert.match(preview.warning, /neither the app nor this connection can bring the book back/);
  // The reply is lost after the save.
  b.hooks.lose = call => call.path.endsWith("exchange_records");
  assert.deepEqual(await b.ok("delete_task", args), { deleted: "가나다", area: "reading" });
  const stored = b.records.get(bookKey)!.payload;
  assert.equal(stored.shelf.head.value, "removed");
  assert.deepEqual([stored.marks, stored.edition, stored.start], [page.marks, page.edition, page.start]);
  b.hooks.lose = undefined;
  await b.refused("delete_task", { area: "reading", id: id(9) });
});

test("a book logged since the preview gets a fresh preview", async () => {
  const b = await parityBackend();
  b.records.set(bookKey, { revision: 1, payload: book() });
  const { args } = await confirm(b, { area: "reading", id: id(9) });
  const next = book();
  next.marks["2026-11-03"] = { head: { ...stamp(3), value: 10 }, copies: [] };
  b.records.set(bookKey, { revision: 2, payload: next });
  assert.ok((await b.ok("delete_task", args)).refused);
  assert.equal(b.records.get(bookKey)!.payload.shelf.head.value, "active");
});
