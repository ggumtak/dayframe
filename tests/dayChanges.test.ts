import { test } from "node:test";
import assert from "node:assert/strict";
import { changeDays, dayView, dayTransaction, readDayData } from "../packages/shared/dayChanges.ts";
import { dayKindOn, parseDayTypeState } from "../packages/shared/dayTypes.ts";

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

// 하루 유형 정리 (phone management sheet): the shared transaction is the only destructive path.
type Rows = import("../packages/shared/dayChanges.ts").DayRow[];
const commit = (rows: Rows, habitList: { id: string; name: string; archived?: boolean }[],
  changes: import("../packages/shared/dayChanges.ts").Removal[] | "undo"): Rows =>
  dayTransaction(rows, habitList, changes).updates.map(u => ({ revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));

test("implicit weekday merge", () => {
  // No stored week: 월–금 are 출근하는 날 only by the default rule.
  const cal = { kinds: {}, auto: [], week: {}, custom: [{ id: "a", label: "평일" }] };
  const rows = commit([{ revision: 1, payload: cal }, undefined, undefined], [], [{ source: "work", target: "a" }]);
  const now = readDayData(rows[0]!.payload, rows[1]!.payload).calendar;
  assert.deepEqual(now.week, { 1: "a", 2: "a", 3: "a", 4: "a", 5: "a" });
  assert.deepEqual(now.hiddenBuiltins, ["work"]);
  assert.equal(dayKindOn("2026-12-21", now.kinds, now.week, now.custom, now.hiddenBuiltins), "a"); // Monday
  assert.equal(dayKindOn("2026-12-26", now.kinds, now.week, now.custom, now.hiddenBuiltins), "rest"); // Saturday
});

test("archived and missing habit links move", () => {
  const cal = { kinds: { "2026-12-01": "a" }, auto: [], week: {}, custom: [{ id: "a", label: "주간" }, { id: "b", label: "야간" }] };
  const links = { live: { days: "a" }, old: { days: ["a", "rest"] }, gone: { days: ["b", "a"] } };
  const list = [{ id: "live", name: "물 마시기" }, { id: "old", name: "스트레칭", archived: true }];
  const tx = dayTransaction([{ revision: 1, payload: cal }, { revision: 1, payload: links }, undefined], list, [{ source: "a", target: "b" }]);
  assert.deepEqual(tx.results[0].habits.map(h => [h.id, h.status]), [["live", "active"], ["old", "archived"], ["gone", "missing"]]);
  assert.deepEqual(tx.updates[1].value, { live: { days: "b" }, old: { days: ["b", "rest"] }, gone: { days: "b" } });
  assert.deepEqual((tx.updates[0].value as { kinds: object }).kinds, { "2026-12-01": "b" });
});

test("duplicates collapse without losing metadata", () => {
  // Same visible name in two Unicode forms: two distinct IDs survive parsing.
  const cal = { kinds: {}, auto: [], week: { 6: "b" }, custom: [{ id: "a", label: "주말" }, { id: "b", label: "주말".normalize("NFD") }] };
  const links = { h: { days: ["a", "b"], priority: 2, emoji: "💧", after: "wake" }, i: { days: "b", weekdays: [1, 3] } };
  assert.equal(readDayData(cal, links).calendar.custom.length, 2);
  const tx = dayTransaction([{ revision: 3, payload: cal }, { revision: 4, payload: links }, undefined], [], [{ source: "b", target: "a" }]);
  assert.deepEqual(tx.updates[1].value, { h: { days: "a", priority: 2, emoji: "💧", after: "wake" }, i: { days: "a", weekdays: [1, 3] } });
  assert.deepEqual((tx.updates[0].value as { week: object }).week, { 6: "a" });
  assert.deepEqual(tx.updates.map(u => u.revision), [3, 4, 0]);
});

test("in-use deletion refused", () => {
  const cal = { kinds: {}, auto: [], week: {}, custom: [{ id: "a", label: "주간" }, { id: "b", label: "야간" }] };
  assert.throws(() => dayTransaction([{ revision: 1, payload: cal }, { revision: 1, payload: { h: { days: ["a"] } } }, undefined], [], [{ source: "a" }]), /Type in use/);
  assert.throws(() => dayTransaction([{ revision: 1, payload: { ...cal, kinds: { "2026-12-01": "a" } } }, undefined, undefined], [], [{ source: "a" }]), /Type in use/);
  assert.throws(() => dayTransaction([{ revision: 1, payload: { ...cal, week: { 3: "a" } } }, undefined, undefined], [], [{ source: "a" }]), /Type in use/);
  // Implicit weekday defaults count as use too.
  assert.throws(() => dayTransaction([{ revision: 1, payload: cal }, undefined, undefined], [], [{ source: "rest" }]), /Type in use/);
  assert.equal(dayTransaction([{ revision: 1, payload: cal }, undefined, undefined], [], [{ source: "b" }]).results[0].target, null);
});

test("undo preserves new auto freezes", () => {
  const cal = { kinds: {}, auto: ["h|2026-12-01"], week: {}, custom: [{ id: "a", label: "주간" }, { id: "b", label: "야간" }] };
  let rows = commit([{ revision: 1, payload: cal }, { revision: 1, payload: { h: { days: "a" } } }, undefined], [], [{ source: "a", target: "b" }]);
  // The log engine adds and releases freeze markers after the merge; undo must not roll those back.
  rows[0] = { revision: rows[0]!.revision + 1, payload: { ...(rows[0]!.payload as object), auto: ["h|2026-12-02"] } };
  rows = commit(rows, [], "undo");
  assert.deepEqual(rows[0]!.payload, { ...cal, auto: ["h|2026-12-02"] });
  assert.deepEqual(rows[1]!.payload, { h: { days: "a" } });
  assert.deepEqual(rows[2]!.payload, { version: 1, frames: [] });
});

test("removed metadata prevents replay", () => {
  const cal = { kinds: {}, auto: [], week: {}, custom: [{ id: "a", label: "주간" }, { id: "b", label: "야간" }] };
  const rows = commit([{ revision: 1, payload: cal }, { revision: 1, payload: { h: { days: "a" }, i: { days: "b" } } }, undefined], [], [{ source: "a", target: "b" }]);
  rows[1] = { revision: rows[1]!.revision + 1, payload: { i: { days: "b" } } };
  assert.throws(() => dayTransaction(rows, [], "undo"), /Habit removed/);
});
