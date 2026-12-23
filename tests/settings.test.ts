import assert from "node:assert/strict";
import { test } from "node:test";
import { editSettings, PHONE_ONLY_SETTINGS, readSettings, SETTING_NAMES, SETTING_TAKES } from "../packages/shared/accountSettings.ts";
import { acceptPreferences, decodeRemote, joinPreference, type PreferenceState, splitPreference } from "../packages/shared/preferenceFields.ts";
import { parseTabBar } from "../packages/shared/tabBar.ts";
import { parityBackend } from "./parityBackend.ts";

const at = (revision: string, value: string) => revision + "|" + value;
const seen = (backend: Awaited<ReturnType<typeof parityBackend>>, key: string) =>
  joinPreference(key, decodeRemote(backend.metadata as Record<string, string>).values);
const put = (backend: Awaited<ReturnType<typeof parityBackend>>) => backend.calls.filter(c => c.method === "PUT");

test("every setting reads as a value it takes, and an untouched account reads as the defaults", () => {
  const settings = readSettings({});
  assert.deepEqual(Object.keys(settings).sort(), [...SETTING_NAMES].sort());
  for (const name of SETTING_NAMES) assert.deepEqual(editSettings({}, { [name]: settings[name] }), { fields: {} }, name);
  assert.equal(settings.today_sort, "schedule");
  assert.equal(settings.haptics_enabled, true);
});

test("a value outside what a setting takes is refused", () => {
  const wrong = { theme_mode: "sepia", haptics_enabled: "true", focus_minutes: 0, rounds_before_long_break: 2.5, reminders_lead_minutes: 7,
    reminders_all_day_hour: 24, quick_add_presets: ["오늘", "오늘"], tab_order: ["skin"], hidden_tabs: ["index"], quick_add_default_project: "" };
  for (const [name, value] of Object.entries(wrong)) {
    assert.deepEqual(editSettings({}, { [name]: value }), { problem: { name, reason: "value" } }, name);
  }
  assert.ok("fields" in editSettings({}, { reminders_all_day_hour: null, quick_add_presets: [] }));
});

test("hiding the tab the app opens on makes it open on 할 일, and opening on a hidden tab is refused", () => {
  const fields = splitPreference("dayframe-personal-prefs-v1", JSON.stringify({ startupTab: "habits" }));
  const result = editSettings(fields, { hidden_tabs: ["habits"] });
  assert.ok("fields" in result);
  const next = readSettings({ ...fields, ...result.fields });
  assert.equal(next.startup_tab, "index");
  assert.deepEqual(next.hidden_tabs, ["habits"]);
  assert.deepEqual(editSettings(fields, { hidden_tabs: ["focus"], startup_tab: "focus" }), { problem: { name: "startup_tab", reason: "hidden_start" } });
});

test("a tab order keeps the tabs it leaves out and an older phone's skincare slot", () => {
  const key = "dayframe-tab-bar-v1";
  const fields = splitPreference(key, JSON.stringify({ order: ["inbox", "skin", "upcoming", "habits", "focus", "growth", "workout", "diary"], hidden: ["skin"] }));
  const result = editSettings(fields, { tab_order: ["diary", "habits"] });
  assert.ok("fields" in result);
  const raw = joinPreference(key, { ...fields, ...result.fields })!;
  assert.deepEqual(parseTabBar(raw).order, ["diary", "habits", "inbox", "upcoming", "focus", "growth", "workout"]);
  assert.equal(JSON.parse(raw).order[1], "skin");
  assert.deepEqual(JSON.parse(raw).hidden, ["skin"]);
});

test("the planning window is written as a pair and stays at least an hour long", () => {
  const result = editSettings({}, { plan_day_end_minutes: 1200 });
  assert.ok("fields" in result);
  assert.deepEqual(JSON.parse(joinPreference("dayframe-ai-prefs-v1", result.fields)!), { dayStart: 540, dayEnd: 1200 });
  assert.deepEqual(editSettings({}, { plan_day_end_minutes: 560 }), { problem: { name: "plan_day_end_minutes", reason: "window" } });
});

test("settings are read with a version and only the changed fields are written, one revision up", async () => {
  const backend = await parityBackend({ metadata: { df1_today_sort: at("00000004:aaaaaaaa", "smart"), full_name: "Owner" } });
  const read = await backend.ok("get_personal_record", { area: "settings" });
  assert.equal(read.settings.today_sort, "smart");
  assert.deepEqual(read.takes.today_sort, SETTING_TAKES.today_sort);
  assert.deepEqual(Object.keys(read.phone_only).sort(), Object.keys(PHONE_ONLY_SETTINGS).sort());
  const saved = await backend.ok("edit_item", { area: "settings", expected: read.version, settings: { today_sort: "manual", list_sort: "manual" } });
  assert.deepEqual(saved.changed, { today_sort: "manual" });
  assert.notEqual(saved.version, read.version);
  assert.equal(put(backend).length, 1);
  assert.deepEqual(Object.keys(put(backend)[0].body!.data), ["df1_today_sort"]);
  assert.match(backend.metadata.df1_today_sort, /^00000005:[0-9a-f]{8}\|manual$/);
  assert.equal(backend.metadata.full_name, "Owner");
  assert.equal((await backend.ok("get_personal_record", { area: "settings" })).version, saved.version);
});

test("a phone takes the change on its next sync and keeps its own unsent one", async () => {
  const backend = await parityBackend({ metadata: { df1_today_sort: at("00000001:aaaaaaaa", "smart") } });
  const { version } = await backend.ok("get_personal_record", { area: "settings" });
  await backend.ok("edit_item", { area: "settings", expected: version, settings: { today_sort: "manual" } });
  const phone: PreferenceState = { values: { df1_today_sort: "smart", df1_theme: "dark" }, revisions: { df1_today_sort: "00000001:aaaaaaaa" },
    pending: { df1_theme: "dark" }, migrating: false };
  const next = acceptPreferences(phone, backend.metadata, {});
  assert.equal(next.values.df1_today_sort, "manual");
  assert.deepEqual(next.pending, { df1_theme: "dark" });
});

test("a stale version is refused without a write, and a repeat after a lost reply answers as done", async () => {
  const backend = await parityBackend();
  const { version } = await backend.ok("get_personal_record", { area: "settings" });
  backend.metadata.df1_theme = at("00000001:bbbbbbbb", "dark");
  assert.match(await backend.refused("edit_item", { area: "settings", expected: version, settings: { today_view: "matrix" } }), /changed since/);
  assert.equal(put(backend).length, 0);

  const fresh = (await backend.ok("get_personal_record", { area: "settings" })).version;
  backend.hooks.lose = call => call.method === "PUT";
  const edit = { area: "settings", expected: fresh, settings: { today_view: "matrix" } };
  assert.deepEqual((await backend.ok("edit_item", edit)).changed, { today_view: "matrix" }, "the reply was lost but the write was not");
  assert.deepEqual((await backend.ok("edit_item", edit)).changed, {});
  assert.equal(put(backend).length, 1);
});

test("a write another device replaced at the same moment is reported, not claimed", async () => {
  const backend = await parityBackend();
  const { version } = await backend.ok("get_personal_record", { area: "settings" });
  backend.hooks.before = call => {
    if (call.method === "GET" && call.path === "/auth/v1/user" && put(backend).length) backend.metadata.df1_theme = at("00000001:ffffffff", "light");
  };
  assert.match(await backend.refused("edit_item", { area: "settings", expected: version, settings: { theme_mode: "dark" } }), /changed since/);
  assert.equal(seen(backend, "dayframe-theme"), "light");
});

test("what guards the owner, unknown names, unknown lists and a missing permission are refused", async () => {
  const backend = await parityBackend({ tables: { projects: [{ id: "cccccccc-cccc-4ccc-8ccc-000000000001", name: "업무" }] } });
  const { version } = await backend.ok("get_personal_record", { area: "settings" });
  const edit = (settings: object) => ({ area: "settings", expected: version, settings });
  for (const name of Object.keys(PHONE_ONLY_SETTINGS)) assert.match(await backend.refused("edit_item", edit({ [name]: "off" })), /on the phone/);
  assert.match(await backend.refused("edit_item", edit({ constructor: 1 })), /Unknown setting/);
  assert.match(await backend.refused("edit_item", edit({ quick_add_default_project: "gone" })), /list_projects/);
  assert.match(await backend.refused("edit_item", edit({ theme_mode: "sepia" })), /"dark"/);
  assert.match(await backend.refused("edit_item", edit({})), /Supply expected/);
  assert.match(await backend.refused("edit_item", { ...edit({ theme_mode: "dark" }), id: "x" }), /Supply only/);
  assert.equal(put(backend).length, 0);
  assert.deepEqual((await backend.ok("edit_item", edit({ quick_add_default_project: "cccccccc-cccc-4ccc-8ccc-000000000001" }))).changed,
    { quick_add_default_project: "cccccccc-cccc-4ccc-8ccc-000000000001" });

  const plain = await parityBackend({ personal: false });
  await plain.refused("get_personal_record", { area: "settings" });
  await plain.refused("edit_item", edit({ theme_mode: "dark" }));
  assert.equal(plain.writes().length, 0);
});

test("the date of a new task is kept with the profile and changed on its own", async () => {
  const backend = await parityBackend();
  const { version, settings } = await backend.ok("get_personal_record", { area: "settings" });
  assert.equal(settings.new_task_date, "today");
  assert.match(await backend.refused("edit_item", { area: "settings", expected: version, settings: { new_task_date: "none", theme_mode: "dark" } }), /of its own/);
  assert.match(await backend.refused("edit_item", { area: "settings", expected: "old", settings: { new_task_date: "none" } }), /changed since/);
  const saved = await backend.ok("edit_item", { area: "settings", expected: version, settings: { new_task_date: "none" } });
  assert.deepEqual(saved.changed, { new_task_date: "none" });
  const again = await backend.ok("get_personal_record", { area: "settings" });
  assert.deepEqual([again.settings.new_task_date, again.version], ["none", saved.version]);
});
