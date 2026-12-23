import assert from "node:assert/strict";
import { test } from "node:test";
import { type DayTypeEdit, editDayTypes } from "../packages/shared/dayTypeEdits.ts";
import { dayKindOn, type DayTypeState, parseDayTypeState } from "../packages/shared/dayTypes.ts";
import { parityBackend } from "./parityBackend.ts";

const calendar = (): DayTypeState => ({
  kinds: { "2026-12-24": "c_day", "2026-12-25": "rest" }, auto: ["h|2026-12-20"], week: { 3: "c_night" },
  custom: [{ id: "c_day", label: "주간", icon: "sun" }, { id: "c_night", label: "야간" }, { id: "c_off", label: "비번", icon: "home" }],
});
const done = (state: DayTypeState, edit: DayTypeEdit) => {
  const result = editDayTypes(state, edit);
  assert.ok(!("problem" in result), JSON.stringify(result));
  // What an older app does with it: the same parser reads every field back and drops nothing.
  assert.deepEqual(parseDayTypeState(JSON.stringify(result.state)), JSON.parse(JSON.stringify(result.state)));
  return result;
};
const problem = (state: DayTypeState, edit: DayTypeEdit) => (editDayTypes(state, edit) as { problem?: string }).problem;

test("a rename or new icon keeps the ID, the place and every link", () => {
  const before = calendar();
  const { state, id } = done(before, { action: "update", id: "c_night", name: "  밤  근무 ", icon: "moon" });
  assert.equal(id, "c_night");
  assert.deepEqual(state, { ...calendar(), custom: [calendar().custom[0], { id: "c_night", label: "밤 근무", icon: "moon" }, calendar().custom[2]] });
  assert.deepEqual(before, calendar());
  assert.equal(done(before, { action: "update", id: "c_night", name: "야간" }).state, before, "no change is no write");
});

test("names stay unique, and the built-ins keep theirs even while hidden", () => {
  const hidden: DayTypeState = { ...calendar(), hiddenBuiltins: ["rest"] };
  assert.equal(problem(calendar(), { action: "update", id: "c_day", name: "야간" }), "duplicate");
  assert.equal(problem(hidden, { action: "update", id: "c_day", name: "쉬는 날" }), "duplicate");
  assert.equal(problem(calendar(), { action: "update", id: "work", name: "일하는 날" }), "builtin");
  assert.equal(problem(calendar(), { action: "update", id: "c_gone", name: "새 이름" }), "missing");
  assert.equal(problem(calendar(), { action: "update", id: "c_day", name: " " }), "name");
  assert.equal(problem(calendar(), { action: "update", id: "c_day", name: "가".repeat(17) }), "long");
  assert.equal(problem(calendar(), { action: "update", id: "c_day", icon: "rocket" }), "icon");
});

test("changing the order never changes what a day is", () => {
  // With 쉬는 날 hidden, the weekend falls back to the first type.
  const state: DayTypeState = { ...calendar(), hiddenBuiltins: ["rest"], kinds: {} };
  const result = done(state, { action: "reorder", orderedIds: ["c_off", "c_day"] });
  assert.deepEqual(result.state.custom.map(item => item.id), ["c_off", "c_day", "c_night"]);
  assert.deepEqual(result.weekdays, []);
  assert.deepEqual(result.state.week, { 3: "c_night", 6: "c_day", 7: "c_day" });
  for (const date of ["2026-12-21", "2026-12-23", "2026-12-26", "2026-12-27"]) {
    const on = (s: DayTypeState) => dayKindOn(date, s.kinds, s.week, s.custom, s.hiddenBuiltins);
    assert.equal(on(result.state), on(state), date);
  }
  assert.equal(problem(state, { action: "reorder", orderedIds: ["work", "c_day"] }), "builtin");
  assert.equal(problem(state, { action: "reorder", orderedIds: ["c_day", "c_day"] }), "order");
  assert.equal(problem(state, { action: "reorder", orderedIds: ["c_gone"] }), "missing");
});

test("adding and restoring say which weekdays move with them", () => {
  const state: DayTypeState = { kinds: {}, auto: [], week: {}, custom: [], hiddenBuiltins: ["rest"] };
  const added = done(state, { action: "add", name: "비번", newId: "c_1" });
  assert.deepEqual([added.id, added.weekdays], ["c_1", [6, 7]]);
  const back = done(added.state, { action: "add", name: "쉬는 날", newId: "c_2" });
  assert.deepEqual([back.id, back.restored, back.weekdays, back.state.custom.length], ["rest", true, [6, 7], 1]);
  assert.equal(problem(back.state, { action: "restore", id: "rest" }), "shown");
  assert.equal(problem(calendar(), { action: "add", name: "가".repeat(17), newId: "c_2" }), "long");
});

test("dates and weekdays follow the calendar's own rules", () => {
  const set = (dates: string[], kind: string | null): DayTypeEdit => ({ action: "set_date", dates, kind, today: "2026-12-23" });
  const { state } = done(calendar(), set(["2026-12-28", "2026-12-29", "2026-12-24"], "work"));
  assert.deepEqual(state.kinds, { "2026-12-25": "rest" }, "a date set to its usual type is not stored");
  assert.deepEqual(done(calendar(), set(["2026-12-24"], null)).state.kinds, { "2026-12-25": "rest" });
  assert.equal(problem(calendar(), set(["2026-02-30"], "work")), "date");
  assert.equal(problem(calendar(), set(["2025-12-22"], "work")), "old");
  assert.equal(problem(calendar(), set(["2026-12-24"], "c_gone")), "missing");
  assert.deepEqual(done(calendar(), { action: "set_weekday", weekday: 5, kind: "c_off" }).weekdays, [5]);
  assert.equal(problem(calendar(), { action: "set_weekday", weekday: 8, kind: "work" }), "weekday");
});

const key = "dayframe-day-type-v1", metaKey = "dayframe-habit-meta-v1", historyKey = "dayframe-day-previous-v1";
async function server() {
  // No 개인 기록 permission: day types are open to every connection, like reading them.
  const backend = await parityBackend({ personal: false, tables: { habits: [{ id: "00000000-0000-4000-8000-000000000001", name: "운동", archived_at: null }] } });
  backend.records.set(key, { revision: 7, payload: calendar() });
  backend.records.set(metaKey, { revision: 3, payload: { "00000000-0000-4000-8000-000000000001": { days: ["c_day"], emoji: "🏃" } } });
  const edit = (args: object) => ({ area: "day_types", revision: backend.records.get(key)!.revision, ...args });
  return { ...backend, edit, days: () => backend.records.get(key)!.payload as DayTypeState };
}

test("MCP adds, renames, orders and assigns day types, and touches only the calendar", async () => {
  const { ok, edit, days, records } = await server();
  const added = await ok("edit_item", edit({ action: "add", name: "휴가", icon: "compass" }));
  assert.match(added.type.id, /^c_[0-9a-f]{8}$/);
  assert.deepEqual([added.changed, added.revisions], [true, [8, 3, 0]]);
  await ok("edit_item", edit({ action: "update", id: "c_day", name: "낮 근무", icon: "zap" }));
  await ok("edit_item", edit({ action: "reorder", ordered_ids: [added.type.id] }));
  await ok("edit_item", edit({ action: "set_date", dates: ["2099-01-01", "2099-01-02"], day_kind: added.type.id }));
  const week = await ok("edit_item", edit({ action: "set_weekday", weekday: 1, day_kind: "c_off" }));
  assert.deepEqual(week.weekdays_changed, [{ weekday: 1, id: "c_off", label: "비번" }]);
  assert.deepEqual(days().custom.map(item => item.label), ["휴가", "낮 근무", "야간", "비번"]);
  assert.deepEqual([days().kinds["2099-01-02"], days().week[1], days().auto], [added.type.id, "c_off", ["h|2026-12-20"]]);
  assert.equal(records.get(metaKey)!.revision, 3);
  assert.equal(records.has(historyKey), false);
  const read = await ok("get_day_types");
  assert.deepEqual(read.types.map((type: { icon: string }) => type.icon), ["briefcase", "coffee", "compass", "zap", "tag", "home"]);
  assert.equal((await ok("edit_item", edit({ action: "set_weekday", weekday: 1, day_kind: "c_off" }))).changed, false);
});

test("a wrong revision, another field or an unknown shape saves nothing", async () => {
  const { refused, edit, writes, records } = await server();
  assert.match(await refused("edit_item", edit({ action: "add", name: "휴가", revision: 6 })), /get_day_types/);
  assert.match(await refused("edit_item", edit({ action: "add", name: "휴가", color: "red" })), /takes revision, name/);
  assert.match(await refused("edit_item", edit({ action: "set_goal", name: "휴가" })), /takes action/);
  assert.match(await refused("edit_item", edit({ action: "update", id: "c_day" })), /takes revision, id/);
  assert.match(await refused("edit_item", { area: "reading", action: "add", revision: 0 }), /개인 기록/);
  records.set(key, { revision: 8, payload: { ...calendar(), colours: {} } });
  assert.match(await refused("edit_item", edit({ action: "add", name: "휴가" })), /Do not overwrite/);
  assert.equal(writes().length, 0);
});

test("a phone that writes in between wins", async () => {
  const { refused, edit, days, records, hooks } = await server();
  const phone = { ...calendar(), week: { 2: "rest" } };
  hooks.before = ({ path }) => { if (path.endsWith("dayframe_exchange_records")) records.set(key, { revision: 8, payload: phone }); };
  assert.match(await refused("edit_item", edit({ action: "add", name: "휴가" })), /Changed/);
  assert.deepEqual(days(), phone);
});

test("a retry after a lost reply does not add the type twice", async () => {
  const { refused, edit, days, hooks } = await server();
  const add = edit({ action: "add", name: "휴가" });
  hooks.lose = ({ path }) => path.endsWith("dayframe_exchange_records");
  await refused("edit_item", add);
  hooks.lose = undefined;
  assert.match(await refused("edit_item", add), /get_day_types/);
  assert.match(await refused("edit_item", edit({ action: "add", name: "휴가" })), /name exists/);
  assert.equal(days().custom.filter(item => item.label === "휴가").length, 1);
});

test("the latest merge is undone over MCP, exactly once, and never on stale revisions", async () => {
  const { ok, refused, days, records } = await server();
  const merged = await ok("merge_day_type", { revisions: [7, 3, 0], source: "c_day", target: "c_night" });
  assert.deepEqual(days().custom.map(item => item.id), ["c_night", "c_off"]);
  assert.match(await refused("merge_day_type", { revisions: [7, 3, 0], undo: true }), /get_day_types again/);
  assert.match(await refused("merge_day_type", { revisions: merged.revisions, undo: true, source: "c_off" }), /only revisions/);
  const preview = await ok("merge_day_type", { revisions: merged.revisions, undo: true, preview_only: true });
  assert.deepEqual([preview.preview, preview.undone[0].name], [true, "주간"]);
  assert.equal(records.get(key)!.revision, 8);
  const undone = await ok("merge_day_type", { revisions: merged.revisions, undo: true });
  assert.deepEqual(undone.revisions, [9, 5, 2]);
  assert.deepEqual(days(), calendar());
  assert.deepEqual(Object.values(records.get(metaKey)!.payload), [{ days: ["c_day"], emoji: "🏃" }]);
  assert.match(await refused("merge_day_type", { revisions: undone.revisions, undo: true }), /No previous/);
});

test("an undo whose reply was lost is reported as done, so an older merge is not undone after it", async () => {
  const { ok, refused, hooks, records } = await server();
  const first = await ok("merge_day_type", { revisions: [7, 3, 0], source: "c_day", target: "c_night" });
  const second = await ok("merge_day_type", { revisions: first.revisions, source: "c_off", target: "c_night" });
  const save = ({ path }: { path: string }) => path.endsWith("dayframe_save_day_types");
  hooks.lose = save;
  const undone = await ok("merge_day_type", { revisions: second.revisions, undo: true });
  assert.deepEqual(undone.revisions, second.revisions.map((n: number) => n + 1));
  assert.equal(records.get(key)!.revision, undone.revisions[0]);

  // When even that cannot be read back, it says so instead of claiming either.
  let saved = false;
  hooks.lose = call => { saved ||= save(call); return saved; };
  assert.match(await refused("merge_day_type", { revisions: undone.revisions, undo: true }), /may or may not/);
});

test("an edit that costs the last undo says so", async () => {
  const { ok, refused, edit, days } = await server();
  await ok("merge_day_type", { revisions: [7, 3, 0], source: "c_day", target: "c_night" });
  const added = await ok("edit_item", edit({ action: "add", name: "휴가" }));
  assert.equal(added.undo_lost, true);
  const now = days();
  assert.match(await refused("merge_day_type", { revisions: added.revisions, undo: true }), /Assignments changed/);
  assert.deepEqual(days(), now);
  assert.equal((await ok("edit_item", edit({ action: "update", id: "c_off", icon: "moon" }))).undo_lost, undefined, "only reported once");
});
