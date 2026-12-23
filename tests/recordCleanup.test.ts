import assert from "node:assert/strict";
import { test } from "node:test";
import type { HabitPlacementInfo } from "../packages/shared/habitLinks.ts";
import { archivedHabitMeta, restoredHabitMeta, withoutFocus, withoutHabitMeta, withoutKeys, withoutLinks, withoutReminders } from "../packages/shared/recordCleanup.ts";

const meta: Record<string, HabitPlacementInfo & Record<string, unknown>> = {
  a: { after: "wake", timeOfDay: "morning", emoji: "💧" },
  b: { after: "a", timeOfDay: "anytime", days: ["work"] },
  c: { after: "b", timeOfDay: "anytime", future: { keep: true } },
  z: { timeOfDay: "evening" },
};

test("deleting a middle habit joins the chain and keeps every other field", () => {
  const next = withoutHabitMeta(meta, "b", ["a", "b", "c", "z"]);
  assert.deepEqual(next, { a: meta.a, c: { after: "a", timeOfDay: "morning", future: { keep: true } }, z: meta.z });
  assert.equal(meta.c.after, "b", "the input is not changed");
});

test("a dangling link to any missing habit is swept, and a second run changes nothing", () => {
  const once = withoutHabitMeta({ ...meta, d: { after: "gone", timeOfDay: "afternoon" } }, "z", ["a", "b", "c", "d", "z"]);
  assert.deepEqual(once.d, { timeOfDay: "afternoon" });
  assert.deepEqual(withoutHabitMeta(once, "z", ["a", "b", "c", "d"]), once);
});

test("archiving relinks only live followers and keeps the archived habit's meta", () => {
  const next = archivedHabitMeta({ ...meta, old: { after: "b" } }, "b", ["a", "b", "c", "old", "z"], new Set(["a", "c", "z"]));
  assert.equal(next.c.after, "a");
  assert.equal(next.old.after, "b");
  assert.deepEqual(next.b, meta.b);
});

test("a restored habit skips a parent that is still archived", () => {
  assert.equal(restoredHabitMeta(meta, "c", new Set(["a", "z"])).c.after, "a");
  assert.equal(restoredHabitMeta(meta, "c", new Set(["a", "b", "z"])), meta, "nothing to repair");
});

test("links, reminders, orders and priorities drop only what was removed", () => {
  const links = { t1: { kind: "task", id: "t2" }, t2: { kind: "habit", id: "h" }, t3: { kind: "habit", id: "t2" } };
  assert.deepEqual(Object.keys(withoutLinks(links, "task", new Set(["t2"]))), ["t3"]);
  assert.deepEqual(Object.keys(withoutLinks(links, "habit", new Set(["h"]))), ["t1", "t3"]);
  assert.equal(withoutLinks(links, "task", new Set(["none"])), links);
  const reminders = { tasks: { t1: 10 }, habits: { h: "08:00" }, rewriteTime: "22:00", future: 1 };
  assert.deepEqual(withoutReminders(reminders, "habits", new Set(["h"])), { ...reminders, habits: {} });
  assert.equal(withoutReminders(reminders, "tasks", new Set(["h"])), reminders);
  const order = ["t1", "habit:h", "t2"];
  assert.deepEqual(withoutKeys(order, new Set(["habit:h"])), ["t1", "t2"]);
  assert.equal(withoutKeys(order, new Set(["h"])), order);
  const focus = { date: "2026-12-23", mitIds: ["t1"], eveningIds: ["t2"] };
  assert.deepEqual(withoutFocus(focus, new Set(["t2"])), { ...focus, eveningIds: [] });
  assert.equal(withoutFocus(focus, new Set(["h"])), focus);
});
