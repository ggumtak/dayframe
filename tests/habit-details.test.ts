import assert from "node:assert/strict";
import { test } from "node:test";
import { parityBackend } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [walk, read, sleep, old] = [id(1), id(2), id(3), id(4)];
const habit = (of: string, name: string, more: object = {}) =>
  ({ id: of, name, cadence: "daily", target_count: 1, timezone: "Asia/Seoul", start_date: "2026-01-01", archived_at: null, ...more });
const habits = () => [habit(walk, "산책"), habit(read, "독서"), habit(sleep, "취침 준비"), habit(old, "옛 습관", { archived_at: "2026-02-01T00:00:00Z" })];
const meta = "dayframe-habit-meta-v1", reminders = "dayframe-reminder-overrides", order = "dayframe-today-order-v1", rotations = "dayframe-pomodoro-rotations-v1";
const ideas = "dayframe-break-ideas-v1", lengths = "dayframe-routine-durations-v1", taskApps = "dayframe-task-apps-v1";
const backend = (options: Parameters<typeof parityBackend>[0] = {}) => parityBackend({ personal: false, ...options, tables: { habits: habits(), ...options.tables } });
type Backend = Awaited<ReturnType<typeof backend>>;
const put = (b: Backend, key: string, payload: unknown, revision = 1) => b.records.set(key, { revision, payload });
const edit = (more: object) => ({ area: "habits", id: walk, ...more });
/** Another device saves right before this server's first write to the record. */
const race = (b: Backend, key: string, payload: unknown) => {
  let done = false;
  b.hooks.before = call => {
    if (done || !call.path.endsWith("exchange_records") || call.body!.changes[0].key !== key) return;
    done = true;
    b.records.set(key, { revision: (b.records.get(key)?.revision ?? 0) + 1, payload });
  };
};
/** The first write to the record arrives, but its reply does not. */
const loseOnce = (b: Backend, match: (call: { method: string; path: string; body?: Record<string, any> }) => boolean) => {
  let lost = false;
  b.hooks.lose = call => !lost && match(call) && (lost = true);
};

test("habit fields change alone, clear with a word and keep what this server does not know", async () => {
  const b = await backend();
  put(b, meta, { [walk]: { emoji: "🚶", color: "#3574F0", later: { a: 1 }, minutes: 10 }, [read]: "damaged", [sleep]: null, gone: { x: 1 } });
  const { habit: shown } = await b.ok("edit_item", edit({ quote: " 한 걸음부터 ", priority: 2, weekdays: [5, 1, 1], day_kinds: ["work"], time_of_day: "morning", emoji: "🏃" }));
  assert.deepEqual(shown, { id: walk, name: "산책", emoji: "🏃", quote: "한 걸음부터", priority: 2, time_of_day: "morning", day_kinds: ["work"], weekdays: [1, 5], run_minutes: 10 });
  assert.deepEqual(b.records.get(meta)!.payload, { [read]: "damaged", [sleep]: null, gone: { x: 1 },
    [walk]: { emoji: "🏃", color: "#3574F0", later: { a: 1 }, minutes: 10, quote: "한 걸음부터", priority: 2, weekdays: [1, 5], days: "work", timeOfDay: "morning" } });
  await b.ok("edit_item", edit({ quote: "", weekdays: [], day_kinds: [], emoji: "none", run_minutes: 0 }));
  assert.deepEqual(b.records.get(meta)!.payload[walk], { color: "#3574F0", later: { a: 1 }, priority: 2, timeOfDay: "morning" });
  // The same request again writes nothing.
  const before = b.writes().length;
  await b.ok("edit_item", edit({ priority: 2 }));
  assert.equal(b.writes().length, before);
});

test("a wrong habit field is refused before anything is written", async () => {
  const b = await backend({ personal: true });
  put(b, meta, { [walk]: { after: read }, [read]: { timeOfDay: "evening" } });
  for (const bad of [{ emoji: "산책" }, { emoji: "" }, { emoji: null }, { quote: "가".repeat(41) }, { priority: 5 }, { priority: null }, { weekdays: [0] }, { weekdays: null }, { day_kinds: ["c_none"] },
    { time_of_day: "noon" }, { start_after: { habit_id: walk } }, { start_after: { habit_id: old } }, { start_after: { habit_id: id(9) } }, { start_after: "wake", time_of_day: "morning" },
    { reminder: "25:00" }, { reminder: null }, { run_minutes: 481 }, { run_minutes: 10, focus_minutes: 25 }, { focus_minutes: 0 }, { rounds: 13 }, { subjects: [{ name: "하나" }] },
    { subjects: [{ name: "하나" }, { name: "둘", habit_id: walk }] }, { subjects: [{ name: "하나" }, { name: "둘", color: "x" }] }, { subjects: ["하나", "둘"] },
    { app: "없는 앱" }, { priority: 1, name: "새 이름", expected: "산책" }, { priority: 1, archive: true }, { priority: 1, position: "top" }]) {
    await b.refused("edit_item", edit({ quote: "바뀌면 안 됨", ...bad }));
  }
  await b.refused("edit_item", { ...edit({ priority: 1 }), id: old });
  assert.match(await b.refused("edit_item", { ...edit({ start_after: { habit_id: walk } }), id: read }), /already comes after/);
  assert.equal(b.writes().length, 0);
  put(b, meta, { [walk]: "damaged" });
  assert.match(await b.refused("edit_item", edit({ priority: 1 })), /Do not overwrite/);
  put(b, meta, ["damaged"]);
  assert.match(await b.refused("edit_item", edit({ priority: 1 })), /Do not overwrite/);
  assert.equal(b.writes().length, 0);
});

test("a chain takes the time of day along and moves in a hand-sorted Today", async () => {
  const b = await backend();
  put(b, meta, { [read]: { timeOfDay: "evening" }, [sleep]: { after: walk, timeOfDay: "anytime" } });
  put(b, order, ["habit:" + walk, "habit:" + sleep, "task", "habit:" + read]);
  assert.deepEqual((await b.ok("edit_item", edit({ start_after: { habit_id: read } }))).habit.start_after, { habit_id: read });
  assert.deepEqual(b.records.get(meta)!.payload, { [read]: { timeOfDay: "evening" }, [walk]: { after: read, timeOfDay: "evening" }, [sleep]: { after: walk, timeOfDay: "evening" } });
  assert.deepEqual(b.records.get(order)!.payload, ["task", "habit:" + read, "habit:" + walk, "habit:" + sleep]);
  await b.ok("edit_item", edit({ start_after: "wake" }));
  assert.equal(b.records.get(meta)!.payload[sleep].timeOfDay, "morning");
  assert.deepEqual(b.records.get(order)!.payload, ["task", "habit:" + read]);
  // A time of day of its own ends the chain.
  await b.ok("edit_item", edit({ time_of_day: "afternoon" }));
  assert.deepEqual(b.records.get(meta)!.payload[walk], { timeOfDay: "afternoon" });
  assert.equal(b.records.get(meta)!.payload[sleep].timeOfDay, "afternoon");
});

test("a second device's edit and a lost reply both end in one complete record", async () => {
  const b = await backend();
  put(b, meta, { [walk]: { emoji: "🚶" } });
  race(b, meta, { [walk]: { emoji: "🏃", color: "#1F9D63" }, [read]: { minutes: 30 } });
  loseOnce(b, call => call.path.endsWith("exchange_records") && b.records.get(meta)!.payload[walk].priority === 1);
  await b.ok("edit_item", edit({ priority: 1 }));
  assert.deepEqual(b.records.get(meta), { revision: 3, payload: { [walk]: { emoji: "🏃", color: "#1F9D63", priority: 1 }, [read]: { minutes: 30 } } });
  // A loop another device closed meanwhile is refused, not saved.
  race(b, meta, { [read]: { after: walk } });
  assert.match(await b.refused("edit_item", edit({ start_after: { habit_id: read } })), /already comes after/);
  assert.deepEqual(b.records.get(meta)!.payload, { [read]: { after: walk } });
});

test("a reminder keeps the others and says when only it failed", async () => {
  const b = await backend();
  put(b, reminders, { tasks: { t: 10 }, habits: { [read]: "21:00" }, rewriteTime: "22:00", next: 1 });
  assert.equal((await b.ok("edit_item", edit({ reminder: "7:05" }))).habit.reminder, "07:05");
  assert.deepEqual(b.records.get(reminders)!.payload, { tasks: { t: 10 }, habits: { [read]: "21:00", [walk]: "07:05" }, rewriteTime: "22:00", next: 1 });
  assert.equal("reminder" in (await b.ok("edit_item", edit({ reminder: "off" }))).habit, false);
  assert.deepEqual(b.records.get(reminders)!.payload.habits, { [read]: "21:00" });
  put(b, reminders, "damaged");
  const partly = await b.ok("edit_item", edit({ priority: 3, reminder: "08:00" }));
  assert.match(partly.warning, /except the reminder/);
  assert.equal(b.records.get(meta)!.payload[walk].priority, 3);
  assert.match(await b.refused("edit_item", edit({ reminder: "08:00" })), /Do not overwrite/);
  assert.equal(b.records.get(reminders)!.payload, "damaged");
});

test("add_habit saves its details, survives a lost reply and never asks for a second add", async () => {
  const b = await backend();
  await b.refused("add_habit", { name: "명상", start_after: { habit_id: old } });
  await b.refused("add_habit", { name: "명상", weekdays: [8] });
  assert.equal(b.tables.habits.length, 4);
  loseOnce(b, call => call.method === "POST" && call.path.endsWith("/habits"));
  const { added, warning } = await b.ok("add_habit", { name: "명상", weekdays: [1], start_after: { habit_id: walk }, reminder: "06:30", focus_minutes: 10, quote: null });
  assert.equal(warning, undefined);
  assert.equal(b.tables.habits.length, 5);
  assert.deepEqual(b.records.get(meta)!.payload[added.id], { weekdays: [1], after: walk, timeOfDay: "anytime", pomodoro: { focus: 10, rest: 5 } });
  assert.equal(added.reminder, "06:30");
  put(b, meta, "damaged");
  assert.match((await b.ok("add_habit", { name: "일기", priority: 1 })).warning, /without its details.*Do not add again/);
});

test("a Pomodoro and a plain length replace each other, and subjects keep their links", async () => {
  const b = await backend({ personal: true });
  put(b, meta, { [walk]: { minutes: 30 }, [read]: { app: "com.books", appLabel: "책방" } });
  let shown = (await b.ok("edit_item", edit({ focus_minutes: 50, rounds: 2, subjects: [{ name: "독서" }, { name: "단어", minutes: 15, app: "책방" }] }))).habit;
  assert.deepEqual(shown.pomodoro, { focus_minutes: 50, rest_minutes: 5, rounds: 2, subjects: [{ name: "독서", habit_id: read }, { name: "단어", minutes: 15, app: "책방" }] });
  assert.equal("run_minutes" in shown, false);
  const stored: any = b.records.get(meta)!.payload[walk].pomodoro;
  assert.deepEqual(stored.subjects[1], { name: "단어", minutes: 15, app: "com.books", appLabel: "책방" });
  Object.assign(stored.subjects[1], { later: true });
  stored.later = 1;
  await b.ok("edit_item", edit({ subjects: [{ name: "단어" }, { name: "듣기" }], remove_subjects: ["독서"], rounds: 0 }));
  assert.deepEqual(b.records.get(meta)!.payload[walk], { pomodoro: { focus: 50, rest: 5, later: 1, subjects: [{ name: "단어", minutes: 15, app: "com.books", appLabel: "책방", later: true }, { name: "듣기" }] } });
  await b.ok("edit_item", edit({ subjects: [], remove_subjects: ["단어", "듣기"] }));
  assert.deepEqual(b.records.get(meta)!.payload[walk], { pomodoro: { focus: 50, rest: 5, later: 1 } });
  shown = (await b.ok("edit_item", edit({ run_minutes: 20 }))).habit;
  assert.deepEqual(shown, { id: walk, name: "산책", run_minutes: 20 });
});

test("rotations are added, changed and kept whole around damaged entries", async () => {
  const b = await backend();
  const damaged = [{ id: "x", name: "한 과목뿐", items: [{ name: "하나" }] }, 7, null];
  const group = { id: "r", name: "언어", focus: 25, rest: 5, repeatMode: "cycles", cycles: 3, later: 1, items: [{ name: "독서", app: "com.books", appLabel: "책방", later: 2 }, { name: "단어", habitId: old }] };
  put(b, rotations, [...damaged, group]);
  const shown = (await b.ok("list_habits", { view: "run_setup" })).rotations;
  assert.deepEqual(shown, [{ id: "r", name: "언어", focus_minutes: 25, rest_minutes: 5, rounds: 3, subjects: [{ name: "독서" }, { name: "단어", habit_id: old }] }]);
  const change = { area: "rotations", id: "r", expected: "언어" };
  await b.ok("edit_item", { ...change, rest_minutes: 10, subjects: [{ name: "산책", minutes: 15 }, { name: "독서" }], remove_subjects: ["단어"] });
  assert.deepEqual(b.records.get(rotations)!.payload, [...damaged, { ...group, rest: 10, items: [{ name: "산책", habitId: walk, minutes: 15 }, group.items[0]] }]);
  await b.ok("edit_item", { ...change, name: "말", rounds: 0 });
  assert.equal(b.records.get(rotations)!.payload[3].repeatMode, "loop");
  assert.equal("cycles" in b.records.get(rotations)!.payload[3], false);
  const before = b.writes().length;
  // The same rename again changes nothing, a stale one is refused.
  await b.ok("edit_item", { ...change, name: "말" });
  await b.refused("edit_item", { ...change, name: "글" });
  await b.refused("edit_item", { ...change, expected: "말" });
  await b.refused("edit_item", { ...change, id: "x", expected: "한 과목뿐", rounds: 1 });
  await b.refused("edit_item", { area: "rotations", name: " 말", subjects: [{ name: "하나" }, { name: "둘" }] });
  await b.refused("edit_item", { area: "rotations", name: "새것" });
  await b.refused("edit_item", { area: "rotations", name: "새것", subjects: [] });
  assert.match(await b.refused("edit_item", { ...change, expected: "말", subjects: [{ name: "독서", app: "none" }, { name: "둘" }] }), /개인 기록/);
  assert.equal(b.writes().length, before);
  loseOnce(b, call => call.path.endsWith("exchange_records"));
  const { rotation } = await b.ok("edit_item", { area: "rotations", name: "새것", subjects: [{ name: "하나" }, { name: "둘" }] });
  assert.deepEqual(b.records.get(rotations)!.payload.length, 5);
  assert.deepEqual(b.records.get(rotations)!.payload[4], { id: rotation.id, name: "새것", focus: 25, rest: 5, repeatMode: "loop", items: [{ name: "하나" }, { name: "둘" }] });
  put(b, rotations, { damaged: true });
  assert.match(await b.refused("edit_item", { area: "rotations", name: "또", subjects: [{ name: "하나" }, { name: "둘" }] }), /Do not overwrite/);
});

test("a rotation or a break idea is deleted only as it was previewed", async () => {
  const b = await backend();
  const group = { id: "r", name: "언어", focus: 25, rest: 5, repeatMode: "loop", items: [{ name: "하나" }, { name: "둘" }] };
  put(b, rotations, [7, group]);
  const target = { area: "rotations", id: "r" };
  const { confirm_token, item } = await b.ok("delete_task", target);
  assert.equal(item.name, "언어");
  const confirmed = { ...target, expected: "언어", confirm_token, confirm_delete: true };
  await b.refused("delete_task", { ...confirmed, expected: "말" });
  put(b, rotations, [7, { ...group, rest: 9 }], 2);
  assert.match((await b.ok("delete_task", confirmed)).refused, /Changed since/);
  put(b, rotations, [7, group], 3);
  race(b, rotations, [7, { ...group, rest: 9 }]);
  assert.match(await b.refused("delete_task", confirmed), /It changed/);
  put(b, rotations, [7, group], 5);
  assert.deepEqual(await b.ok("delete_task", confirmed), { deleted: "언어", area: "rotations" });
  assert.deepEqual(b.records.get(rotations)!.payload, [7]);

  put(b, ideas, [{ id: "a", text: "물 한 잔", later: 1 }, "damaged"]);
  const preview = await b.ok("delete_task", { area: "break_ideas", id: "a" });
  await b.ok("delete_task", { area: "break_ideas", id: "a", expected: "물 한 잔", confirm_token: preview.confirm_token, confirm_delete: true });
  assert.deepEqual(b.records.get(ideas)!.payload, ["damaged"]);
  assert.match(await b.refused("delete_task", { area: "break_ideas", id: "a" }), /run_setup/);
});

test("break ideas and run lengths are added once, whatever else happens", async () => {
  const b = await backend();
  put(b, ideas, [{ id: "a", text: "물 한 잔", later: 1 }, 3]);
  race(b, ideas, [{ id: "a", text: "물 한 잔", later: 1 }, 3, { id: "b", text: "스트레칭" }]);
  loseOnce(b, call => call.path.endsWith("exchange_records") && b.records.get(ideas)!.payload.length === 4);
  const { break_ideas } = await b.ok("edit_item", { area: "break_ideas", ideas: ["스트레칭", "물  한 잔", "창밖 보기", "창밖 보기"] });
  assert.deepEqual(break_ideas.map((idea: { text: string }) => idea.text), ["물 한 잔", "스트레칭", "창밖 보기"]);
  assert.deepEqual(b.records.get(ideas)!.payload.slice(0, 3), [{ id: "a", text: "물 한 잔", later: 1 }, 3, { id: "b", text: "스트레칭" }]);
  for (const bad of [{ ideas: [] }, { ideas: [" "] }, { ideas: ["가".repeat(121)] }, { ideas: "물" }, { ideas: ["물"], id: "a" }]) await b.refused("edit_item", { area: "break_ideas", ...bad });

  put(b, lengths, [40, "later", 10]);
  assert.deepEqual((await b.ok("edit_item", { area: "run_lengths", add_minutes: [90, 40, 90], remove_minutes: [10] })).run_lengths, { always: [25], own: [40, 90] });
  assert.deepEqual(b.records.get(lengths)!.payload, [40, "later", 90]);
  const before = b.writes().length;
  await b.ok("edit_item", { area: "run_lengths", add_minutes: [90], remove_minutes: [10] });
  for (const bad of [{}, { add_minutes: [25] }, { add_minutes: [0] }, { add_minutes: [481] }, { add_minutes: [5], remove_minutes: [5] }, { add_minutes: 5 }]) await b.refused("edit_item", { area: "run_lengths", ...bad });
  assert.equal(b.writes().length, before);
});

test("only an app the owner's records already hold can be linked, and only with the permission", async () => {
  const task = { id: id(50), kind: "focus", title: "단어장", notes: null, priority: 4, position: 1, project_id: null, section_id: null, parent_task_id: null, due_at: null, all_day: false,
    timezone: "Asia/Seoul", recurrence_rule: null, duration_minutes: null, completed_at: null, updated_at: "2026-12-01T00:00:00Z" };
  const records = (b: Backend) => {
    put(b, meta, { [read]: { app: "com.books", appLabel: "책방" }, [sleep]: { pomodoro: { subjects: [{ name: "a", app: "com.rain", appLabel: "빗소리" }] } } });
    put(b, taskApps, { t: { app: "com.mail", appLabel: "메일" }, u: { app: "org.mail", appLabel: "메일" }, broken: 3 });
    put(b, "dayframe-routine-apps-v1", [{ package: "com.dict", label: "사전" }, { package: 5 }]);
  };
  const b = await backend({ personal: true, tables: { tasks: [task] } });
  records(b);
  assert.deepEqual((await b.ok("list_habits", { view: "run_setup" })).linked_apps.map((app: { name: string }) => app.name), ["책방", "빗소리", "메일", "메일", "사전"]);
  assert.equal((await b.ok("edit_item", edit({ app: "빗 소리" }))).habit.app, "빗소리");
  assert.deepEqual(b.records.get(meta)!.payload[walk], { app: "com.rain", appLabel: "빗소리" });
  await b.ok("edit_item", edit({ app: "none" }));
  assert.deepEqual(b.records.get(meta)!.payload[walk], {});
  assert.match(await b.refused("edit_item", edit({ app: "메일" })), /com\.mail, org\.mail/);
  assert.match(await b.refused("edit_item", edit({ app: "com.bank" })), /not linked to anything yet/);
  assert.equal((await b.ok("update_task", { task_id: id(50), app: "org.mail" })).updated.app, "메일");
  assert.deepEqual(b.records.get(taskApps)!.payload, { t: { app: "com.mail", appLabel: "메일" }, u: { app: "org.mail", appLabel: "메일" }, broken: 3, [id(50)]: { app: "org.mail", appLabel: "메일" } });
  await b.ok("update_task", { task_id: id(50), app: "none" });
  assert.equal(id(50) in b.records.get(taskApps)!.payload, false);
  const { added } = await b.ok("add_task", { text: "사전 찾기", app: "사전" });
  assert.deepEqual(b.records.get(taskApps)!.payload[added.id], { app: "com.dict", appLabel: "사전" });

  const closed = await backend({ tables: { tasks: [task] } });
  records(closed);
  assert.doesNotMatch(JSON.stringify([await closed.ok("list_habits"), await closed.ok("list_habits", { view: "run_setup" }), await closed.ok("list_tasks", { view: "all" })]), /com\.|책방|빗소리/);
  for (const [tool, args] of [["edit_item", edit({ app: "책방" })], ["edit_item", edit({ app: "none" })], ["update_task", { task_id: id(50), app: "책방" }], ["add_task", { text: "x", app: "책방" }],
    ["add_habit", { name: "x", app: "책방" }]] as const) assert.match(await closed.refused(tool, args), /개인 기록/);
  assert.deepEqual(closed.writes().filter(call => !call.path.endsWith("habit_stats")), []);
});

test("list_habits shows what is set, and still lists when the details cannot be read", async () => {
  const b = await backend();
  put(b, meta, { [walk]: { emoji: "🚶", after: "wake", minutes: "long", pomodoro: 3, days: { a: 1 }, priority: 9 }, [read]: [1] });
  put(b, reminders, { habits: { [walk]: "아침" } });
  const { habits: listed } = await b.ok("list_habits");
  assert.equal(listed.length, 3);
  const { emoji, start_after, run_minutes, reminder, priority } = listed.find((row: { id: string }) => row.id === walk);
  assert.deepEqual([emoji, start_after, run_minutes, reminder, priority], ["🚶", "wake", undefined, undefined, undefined]);
  await b.refused("list_habits", { view: "run_setup", habit_id: walk });
  await b.refused("list_habits", { view: "apps" });
});

const failing = (b: Backend, broken: (call: { method: string; path: string; query: URLSearchParams }) => boolean) => { b.hooks.lose = broken; };

test("an empty subject list or one length never replaces a plain run length", async () => {
  const b = await backend();
  put(b, meta, { [walk]: { minutes: 30 } });
  await b.ok("edit_item", edit({ priority: 1, subjects: [] }));
  assert.deepEqual(b.records.get(meta)!.payload[walk], { minutes: 30, priority: 1 });
  for (const alone of [{ rest_minutes: 10 }, { rounds: 2 }, { subjects: [], rest_minutes: 10 }]) {
    assert.match(await b.refused("edit_item", edit({ priority: 2, ...alone })), /Nothing was changed.*no Pomodoro/);
  }
  assert.deepEqual(b.records.get(meta)!.payload[walk], { minutes: 30, priority: 1 });
  assert.equal("pomodoro" in (await b.ok("add_habit", { name: "명상", subjects: [] })).added, false);
  await b.refused("add_habit", { name: "일기", rest_minutes: 3 });
  assert.equal(b.tables.habits.length, 5);
  await b.ok("edit_item", edit({ focus_minutes: 40 }));
  assert.deepEqual(b.records.get(meta)!.payload[walk], { priority: 1, pomodoro: { focus: 40, rest: 5 } });
  // What cannot be read is neither replaced nor half kept.
  for (const pomodoro of [3, { focus: "x", rest: 5, subjects: [{ name: "단어" }, { name: "듣기" }] }]) {
    put(b, meta, { [walk]: { pomodoro } });
    assert.match(await b.refused("edit_item", edit({ priority: 2, focus_minutes: 30 })), /stored Pomodoro of this habit cannot be read/);
  }
  put(b, meta, { [walk]: { pomodoro: { focus: 25, rest: 5, subjects: "x" } } });
  assert.match(await b.refused("edit_item", edit({ priority: 2, subjects: [{ name: "단어" }, { name: "듣기" }] })), /stored subjects cannot be read/);
});

test("a subject another device added is never dropped by an older list", async () => {
  const b = await backend();
  const [word, listen, grammar] = [{ name: "단어", minutes: 10 }, { name: "듣기" }, { name: "문법", minutes: 30, app: "com.dict" }];
  const pomodoro = { focus: 25, rest: 5, subjects: [word, listen, grammar] };
  put(b, meta, { [walk]: { pomodoro } });
  const older = { subjects: [{ name: "단어", minutes: 20 }, { name: "듣기" }] };
  assert.match(await b.refused("edit_item", edit(older)), /would remove 문법/);
  assert.match(await b.refused("edit_item", edit({ subjects: [] })), /would remove 단어, 듣기, 문법/);
  assert.match(await b.refused("edit_item", edit({ remove_subjects: ["문법"] })), /goes with subjects/);
  assert.deepEqual(b.records.get(meta)!.payload[walk], { pomodoro });
  // Added between this server's read and its write.
  put(b, meta, { [walk]: { pomodoro: { ...pomodoro, subjects: [word, listen] } } });
  race(b, meta, { [walk]: { pomodoro } });
  assert.match(await b.refused("edit_item", edit({ ...older, reminder: "08:00" })), /would remove 문법/);
  assert.deepEqual([b.records.get(meta)!.payload[walk], b.records.has(reminders)], [{ pomodoro }, false]);
  await b.ok("edit_item", edit({ ...older, remove_subjects: ["문법"] }));
  assert.deepEqual(b.records.get(meta)!.payload[walk].pomodoro.subjects, [{ name: "단어", minutes: 20 }, listen]);

  const group = { id: "r", name: "언어", focus: 25, rest: 5, repeatMode: "loop", items: [word, listen] };
  put(b, rotations, [group]);
  race(b, rotations, [{ ...group, items: pomodoro.subjects }]);
  assert.match(await b.refused("edit_item", { area: "rotations", id: "r", expected: "언어", ...older }), /would remove 문법/);
  assert.deepEqual(b.records.get(rotations)!.payload[0].items, pomodoro.subjects);
});

test("a rotation read from run_setup can be sent back, archived habit included", async () => {
  const b = await backend();
  put(b, rotations, [{ id: "r", name: "언어", focus: 25, rest: 5, repeatMode: "loop", items: [{ name: "옛것", habitId: old }, { name: "단어" }] }]);
  const [{ subjects }] = (await b.ok("list_habits", { view: "run_setup" })).rotations;
  const change = { area: "rotations", id: "r", expected: "언어" };
  await b.ok("edit_item", { ...change, subjects, rest_minutes: 6 });
  assert.equal(b.records.get(rotations)!.payload[0].items[0].habitId, old);
  assert.match(await b.refused("edit_item", { ...change, subjects: [subjects[0], { name: "단어", habit_id: old }] }), /habit_id of 단어/);
});

test("only the Today order failing is said as that, with the rest saved", async () => {
  const b = await backend();
  put(b, meta, { [walk]: { after: read, timeOfDay: "evening" }, [read]: { timeOfDay: "evening" } });
  put(b, order, ["habit:" + read, "habit:" + walk]);
  failing(b, call => call.query.get("record_key") === "eq." + order);
  const { habit: shown, warning } = await b.ok("edit_item", edit({ time_of_day: "morning", reminder: "07:00" }));
  assert.deepEqual([shown.time_of_day, shown.start_after, shown.reminder], ["morning", undefined, "07:00"]);
  assert.match(warning, /^Saved, except its place in the hand-sorted Today\./);
  assert.doesNotMatch(warning, /details|Send the reminder/);
});

test("details that cannot be read never look like nothing is set", async () => {
  const b = await backend();
  put(b, meta, { [walk]: { emoji: "🚶", minutes: 30 }, [read]: "damaged" });
  put(b, rotations, { damaged: true });
  put(b, ideas, "x");
  const setup = await b.ok("list_habits", { view: "run_setup" });
  for (const part of [setup.rotations, setup.break_ideas]) assert.match(part, /Cannot be read/);
  const row = async () => {
    const { habits: listed, warning } = await b.ok("list_habits");
    return [listed.find((item: { id: string }) => item.id === read).details_unread, listed.find((item: { id: string }) => item.id === walk).details_unread, typeof warning];
  };
  assert.deepEqual(await row(), [true, undefined, "undefined"]);
  failing(b, call => call.path.endsWith("dayframe_account_records"));
  assert.deepEqual(await row(), [true, true, "string"]);
  let saved = false;
  failing(b, call => (saved ||= call.path.endsWith("exchange_records")) && call.path.endsWith("dayframe_account_records"));
  assert.match((await b.ok("edit_item", edit({ priority: 2 }))).warning, /^Saved\. Some habit details could not be read/);
});

test("add_habit answers with the new habit, and says when it cannot tell whether it was saved", async () => {
  const b = await backend();
  const { added } = await b.ok("add_habit", { name: "명상" });
  assert.deepEqual([added.id, added.name], [b.tables.habits.at(-1)!.id, "명상"]);
  failing(b, call => call.path.endsWith("/habits") && b.tables.habits.length > 5);
  assert.match(await b.refused("add_habit", { name: "일기", priority: 1 }), /may already exist.*list_habits before adding/);
  assert.equal(b.tables.habits.length, 6);
  // The check answers that it is not there, so it was not saved and may be added again.
  b.hooks.lose = undefined;
  b.hooks.before = call => { if (call.method === "POST" && call.path.endsWith("/habits")) throw new TypeError("offline"); };
  assert.doesNotMatch(await b.refused("add_habit", { name: "독후감" }), /may already exist/);
  assert.equal(b.tables.habits.length, 6);
});

test("the token of a rotation covers app links it may not show", async () => {
  const b = await backend();
  const group = { id: "r", name: "언어", focus: 25, rest: 5, repeatMode: "loop", items: [{ name: "단어", app: "com.dict" }, { name: "듣기" }] };
  put(b, rotations, [group]);
  const preview = await b.ok("delete_task", { area: "rotations", id: "r" });
  assert.match(preview.warning, /apps linked/);
  assert.doesNotMatch(JSON.stringify(preview), /com\.dict/);
  put(b, rotations, [{ ...group, items: [{ name: "단어", app: "com.other" }, { name: "듣기" }] }], 2);
  assert.match((await b.ok("delete_task", { area: "rotations", id: "r", expected: "언어", confirm_token: preview.confirm_token, confirm_delete: true })).refused, /Changed since/);
});

test("a habit deleted during the edit is reported as gone", async () => {
  const b = await backend();
  b.hooks.before = call => {
    if (call.path.endsWith("exchange_records")) b.tables.habits = b.tables.habits.filter(row => row.id !== walk);
  };
  assert.match(await b.refused("edit_item", edit({ priority: 1 })), /deleted on another device/);
});
