import { test } from "node:test";
import assert from "node:assert/strict";
import { changeDays, dayView, dayTransaction, readDayData } from "../packages/shared/dayChanges.ts";
import { parseDayTypeState } from "../packages/shared/dayTypes.ts";

const calendar = { kinds: { "2026-01-01": "rest", "2026-01-02": "a" }, week: { 7: "a" }, auto: ["x"],
  custom: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }] };
const meta = { h: { days: ["work", "b"], priority: 2 }, i: { days: ["a", "old", "rest"] }, j: { days: "rest" } };
const data = readDayData(calendar, meta);
const habits = [{ id: "h", name: "H" }, { id: "i", name: "I", archived: true }];
const changes = [{ source: "work", target: "b" }, { source: "rest", target: "c" }, { source: "a", target: "c" }];
test("five active types despite no standalone work assignment, orphan and archived links stay separate", () => {
  const { types, habits: entries } = dayView(data, habits);
  assert.deepEqual(types.map(t => t.label), ["출근하는 날", "쉬는 날", "A", "B", "C"]);
  assert.deepEqual(entries[1].orphaned, ["old"]);
  assert.equal(entries[1].status, "archived");
  assert.equal(entries[2].status, "missing");
  assert.throws(() => changeDays(data, habits, [{ source: "work" }]));
  assert.throws(() => changeDays(data, habits, [{ source: "old", target: "a" }]));
  assert.throws(() => changeDays(data, habits, [{ source: "a", target: "a" }]));
  assert.throws(() => changeDays(data, habits, [{ source: "a", target: "b" }, { source: "b" }]));
  assert.throws(() => readDayData({ ...calendar, version: 2 }, meta));
  assert.throws(() => readDayData(calendar, { h: { days: [1] } }));
});
test("multi-merge and undo preserve v1, deduplicate, include implicit defaults and retain unrelated edits", () => {
  const rows = [{ revision: 1, payload: calendar }, { revision: 2, payload: meta }, undefined];
  const tx = dayTransaction(rows, habits, changes);
  const saved = tx.updates.map(u => ({ revision: u.revision + 1, payload: u.value }));
  const now = readDayData(saved[0].payload, saved[1].payload);
  assert.deepEqual(parseDayTypeState(JSON.stringify(now.calendar)), now.calendar);
  assert.deepEqual(now.calendar.week, { 1: "b", 2: "b", 3: "b", 4: "b", 5: "b", 6: "c", 7: "c" });
  assert.deepEqual(now.calendar.kinds, { "2026-01-01": "c", "2026-01-02": "c" });
  assert.deepEqual(now.calendar.hiddenBuiltins, ["work", "rest"]);
  assert.deepEqual(now.meta, { h: { days: "b", priority: 2 }, i: { days: ["c", "old"] }, j: { days: "c" } });
  now.meta.h.priority = 1;
  const undo = dayTransaction(saved, [], "undo").updates;
  assert.deepEqual(undo[0].value, calendar);
  assert.deepEqual(undo[1].value, { ...meta, h: { ...meta.h, priority: 1 } });
  now.meta.h.days = "c";
  assert.throws(() => dayTransaction(saved, [], "undo"));
});
test("unused delete can be undone, implicit uses block deletion without a target", () => {
  const state = readDayData(null, null);
  assert.throws(() => changeDays(state, [], [{ source: "rest" }]));
  const result = dayTransaction([{ revision: 1, payload: calendar }, undefined, undefined], [], [{ source: "b" }]);
  assert.deepEqual(dayTransaction(result.updates.map(u => ({ revision: 1, payload: u.value })), [], "undo").updates[0].value, calendar);
});

test("only the last fourteen committed batches can be undone, including after JSON restart", () => {
  let rows: import("../packages/shared/dayChanges.ts").DayRow[] = [undefined, undefined, undefined];
  const apply = (changes: import("../packages/shared/dayChanges.ts").Removal[] | "undo") => {
    rows = dayTransaction(rows, [], changes).updates.map(u => ({ revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));
  };
  // Multiple unrelated new calendars should block replay, not resurrect a stale snapshot.
  for (let i = 0; i < 15; i++) {
    rows[0] = { revision: i * 2 + 1, payload: { ...calendar, custom: [...calendar.custom, { id: "x" + i, label: String(i) }] } };
    apply([{ source: "x" + i }]);
  }
  const history = rows[2]!.payload as { frames: { changes: { source: string }[] }[] };
  assert.equal(history.frames.length, 14);
  assert.equal(history.frames[0].changes[0].source, "x1");
  apply("undo");
  assert.throws(() => apply("undo"), /Assignments changed/);
  rows[2] = { revision: 17, payload: { version: 1, frames: [{ before: {}, changes: [] }] } };
  assert.throws(() => apply("undo"));
});

test("a killed writer cannot mutate the original input and malformed day links are safe to display", () => {
  const before = JSON.stringify(data);
  changeDays(data, habits, changes);
  assert.equal(JSON.stringify(data), before);
  assert.throws(() => readDayData(calendar, { h: { days: {} } }));
  const invalid = { calendar: data.calendar, meta: { h: { days: {} as string } } };
  assert.deepEqual(dayView(invalid, habits).habits[0].days, []);
});
