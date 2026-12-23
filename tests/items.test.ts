import assert from "node:assert/strict";
import { test } from "node:test";
import { parityBackend, type Tables } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const tables = (): Tables => ({
  projects: [1, 2, 3, 4].map(n => ({ id: id(n), name: "목록 " + n, position: n * 1024 })),
  sections: [{ id: id(11), name: "가", project_id: id(1), position: 0 }, { id: id(12), name: "나", project_id: id(1), position: 0 },
    { id: id(13), name: "다", project_id: id(1), position: 0 }, { id: id(14), name: "라", project_id: id(2), position: 0 }],
  tags: [{ id: id(21), name: "외출" }, { id: id(22), name: "__df_checkonly" }],
  tasks: [{ id: id(31), title: "장보기", project_id: id(1), section_id: id(11), completed_at: null, position: 0 }],
  task_tags: [{ id: "l1", task_id: id(31), tag_id: id(21) }, { id: "l2", task_id: id(32), tag_id: id(21) }, { id: "l3", task_id: id(31), tag_id: id(22) }],
});
const meta = "dayframe-project-meta-v1", filters = "dayframe-saved-filters-v1", templates = "dayframe-checklist-templates";
const filter = (n: string, more: object = {}) => ({ id: n, name: n, icon: "star", query: "@" + n, quickFilters: [], includeCompleted: false, pinned: false, ...more });
const byPosition = (rows: Record<string, unknown>[]) => [...rows].sort((a, b) => (a.position as number) - (b.position as number)).map(row => row.id);

test("a list's look changes only what was sent and reads back under the same names", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  b.records.set(meta, { revision: 4, payload: { [id(1)]: { color: "#1F9D63", icon: "home", future: 1 }, [id(2)]: { color: "#3574F0", icon: "hash" } } });
  assert.deepEqual(await b.ok("edit_item", { area: "project_meta", id: id(1), color: "purple", pinned: true }),
    { id: id(1), color: "purple", icon: "home", check_only_default: false, pinned: true });
  assert.deepEqual(b.records.get(meta)!.payload, { [id(1)]: { color: "#7C5CFF", icon: "home", future: 1, pinned: true }, [id(2)]: { color: "#3574F0", icon: "hash" } });
  const rows = (await b.ok("list_projects")).projectRows;
  assert.deepEqual([rows[0].color, rows[0].pinned, rows[1].color, rows[2].color], ["purple", true, "blue", undefined]);
  const before = b.writes().length;
  for (const wrong of [{ color: "red" }, { icon: "skull" }, { pinned: "yes" }, {}, { pinned: true, name: "x" }]) {
    await b.refused("edit_item", { area: "project_meta", id: id(1), ...wrong });
  }
  await b.refused("edit_item", { area: "project_meta", id: id(99), pinned: true });
  assert.equal(b.writes().length, before);
});

test("lists move inside the pinned or the other group, sections inside their list", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  b.records.set(meta, { revision: 1, payload: { [id(4)]: { pinned: true } } });
  const move = (area: string, n: number, position: unknown) => b.ok("edit_item", { area, id: id(n), position });
  assert.deepEqual((await move("projects", 3, { before: id(2) })).order, ["목록 1", "목록 3", "목록 2"]);
  assert.equal(b.writes().length, 1);
  assert.equal((await move("projects", 3, { before: id(2) })).changed, false);
  assert.equal(b.writes().length, 1);
  await b.refused("edit_item", { area: "projects", id: id(3), position: { after: id(4) } });
  await b.refused("edit_item", { area: "sections", id: id(11), position: { after: id(14) } });
  await b.refused("edit_item", { area: "tags", id: id(21), position: "top" });
  await b.refused("edit_item", { area: "projects", id: id(3), position: "first" });
  // Sections made before positions were kept all stand at 0 and are sorted by name.
  await move("sections", 13, "top");
  assert.deepEqual(byPosition(b.tables.sections.filter(row => row.project_id === id(1))), [id(13), id(11), id(12)]);
  assert.equal(b.tables.sections[3].position, 0);
});

test("a filter edit keeps every other filter, including one saved in between and one it cannot read", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  const strange = { id: "new-kind", rule: 1 };
  b.records.set(filters, { revision: 1, payload: [filter("a", { extra: 1 }), strange] });
  let raced = false;
  b.hooks.before = call => {
    if (raced || !call.path.endsWith("exchange_records")) return;
    raced = true;
    b.records.set(filters, { revision: 2, payload: [filter("a", { extra: 1 }), strange, filter("b")] });
  };
  await b.ok("edit_item", { area: "filters", id: "a", expected: "a", pinned: true });
  assert.deepEqual(b.records.get(filters)!.payload, [filter("a", { extra: 1, pinned: true }), strange, filter("b")]);
  const { filter: added } = await b.ok("edit_item", { area: "filters", name: "급한 일", quick_filters: ["p1", "today"] });
  assert.deepEqual([added.query, added.quick_filters, added.pinned], ["", ["p1", "today"], true]);
  assert.deepEqual((await b.ok("list_projects", { view: "filters" })).filters.map((row: { name: string }) => row.name), ["a", "b", "급한 일"]);
  const before = b.writes().length;
  for (const wrong of [{ name: "급한 일", query: "x" }, { name: "빈 필터" }, { name: "x", quick_filters: ["soon"] }, { id: "a", expected: "z", pinned: false },
    { id: "a", pinned: false }, { id: "a", expected: "a", query: "" }, { id: "zz", expected: "a", pinned: false }]) {
    await b.refused("edit_item", { area: "filters", ...wrong });
  }
  assert.equal(b.writes().length, before);
});

test("an account that never saved filters starts from the ones the app shows, and an unreadable record is left alone", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  await b.ok("edit_item", { area: "filters", name: "업무", query: "#업무" });
  assert.deepEqual(b.records.get(filters)!.payload.map((row: { name: string }) => row.name), ["가장 중요한 일", "이번 주 일정", "오래 미룬 일", "업무"]);
  b.records.set(filters, { revision: 5, payload: { odd: true } });
  await b.refused("edit_item", { area: "filters", name: "둘", query: "x" });
  assert.deepEqual(b.records.get(filters), { revision: 5, payload: { odd: true } });
});

test("a template is added in front once, also when the first reply was lost", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  const old = { id: "custom-1", title: "캠핑", icon: "sun", items: ["텐트"], builtin: false };
  b.records.set(templates, { revision: 1, payload: [old] });
  const add = { area: "templates", name: "출장", items: ["노트북", " 충전기 "], priority: 2, duration_minutes: 30, tags: ["외출"], notes: "전날 밤" };
  b.hooks.lose = call => call.path.endsWith("exchange_records");
  await b.ok("edit_item", add);
  b.hooks.lose = undefined;
  assert.match(await b.refused("edit_item", add), /exists/);
  const saved = b.records.get(templates)!.payload;
  assert.deepEqual([saved.length, saved[0].title, saved[0].items, saved[0].defaultDurationMinutes, saved[1]], [2, "출장", ["노트북", "충전기"], 30, old]);
  const shown = (await b.ok("list_projects", { view: "templates" })).templates;
  assert.deepEqual([shown[0].name, shown[0].duration_minutes, shown[1].items], ["출장", 30, ["텐트"]]);
  for (const wrong of [{ name: "x" }, { name: "x", items: [] }, { name: "x", items: [""] }, { name: "x", items: ["a"], tags: ["__df_checkonly"] }]) {
    await b.refused("edit_item", { area: "templates", ...wrong });
  }
});

test("a delete needs its preview's token and the exact name, and takes nothing else", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  b.records.set(filters, { revision: 1, payload: [filter("외출"), filter("외출준비"), filter("c", { query: '-@"외출" #업무' })] });
  b.records.set(templates, { revision: 1, payload: [{ id: "t1", title: "캠핑", items: ["텐트"] }, { id: "t2", title: "출장", items: ["표"] }] });
  const remove = async (area: string, key: string, name: string) => {
    const preview = await b.ok("delete_task", { area, id: key });
    assert.equal(preview.deleted, false);
    const confirm = { area, id: key, confirm_token: preview.confirm_token, confirm_delete: true };
    await b.refused("delete_task", { ...confirm, expected: name + "?" });
    assert.ok((await b.ok("delete_task", { ...confirm, expected: name, confirm_token: "0".repeat(16) })).refused);
    return { preview, run: () => b.ok("delete_task", { ...confirm, expected: name }) };
  };
  const section = await remove("sections", id(11), "가");
  assert.deepEqual([section.preview.item.list, section.preview.item.open_tasks], ["목록 1", 1]);
  const tag = await remove("tags", id(21), "외출");
  assert.deepEqual([tag.preview.item.tasks, tag.preview.item.filters_naming_it], [2, ["외출", "c"]]);
  const saved = await remove("filters", "외출", "외출");
  const template = await remove("templates", "t1", "캠핑");
  assert.equal(b.writes().length, 0);
  for (const item of [section, tag, saved, template]) assert.ok((await item.run()).deleted);
  assert.deepEqual(b.tables.sections.map(row => row.id), [id(12), id(13), id(14)]);
  assert.deepEqual(b.tables.tags.map(row => row.id), [id(22)]);
  assert.equal(b.tables.tasks.length, 1);
  assert.deepEqual(b.records.get(filters)!.payload.map((row: { id: string }) => row.id), ["외출준비", "c"]);
  assert.deepEqual(b.records.get(templates)!.payload.map((row: { id: string }) => row.id), ["t2"]);
});

test("a change after the preview, the hidden tag, a whole list and a mixed-up call delete nothing", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  b.records.set(filters, { revision: 1, payload: [filter("a")] });
  const { confirm_token } = await b.ok("delete_task", { area: "filters", id: "a" });
  b.records.set(filters, { revision: 2, payload: [filter("a", { query: "바뀜" })] });
  const confirm = { expected: "a", confirm_token, confirm_delete: true };
  assert.ok((await b.ok("delete_task", { area: "filters", id: "a", ...confirm })).refused);
  assert.ok(!(await b.refused("delete_task", { area: "tags", id: id(22) })).includes("checkonly"));
  assert.match(await b.refused("delete_task", { area: "projects", id: id(1), ...confirm }), /in the app/);
  await b.refused("delete_task", { area: "sections", id: id(11), task_id: id(31), ...confirm });
  await b.refused("delete_task", { id: id(11) });
  assert.equal(b.writes().length, 0);
});

test("a delete or an edit whose reply was lost is reported as done, not as failed", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  b.records.set(filters, { revision: 1, payload: [filter("a"), filter("b")] });
  let armed = false;
  b.hooks.lose = call => {
    const hit = armed && (call.method === "DELETE" || call.path.endsWith("exchange_records"));
    if (hit) armed = false;
    return hit;
  };
  for (const [area, item, name] of [["sections", id(11), "가"], ["tags", id(21), "외출"], ["filters", "a", "a"]]) {
    const { confirm_token } = await b.ok("delete_task", { area, id: item });
    armed = true;
    assert.equal((await b.ok("delete_task", { area, id: item, expected: name, confirm_token, confirm_delete: true })).deleted, name);
    assert.equal(armed, false);
  }
  assert.deepEqual(b.records.get(filters)!.payload.map((row: { id: string }) => row.id), ["b"]);
  armed = true;
  assert.equal((await b.ok("edit_item", { area: "project_meta", id: id(1), pinned: true })).pinned, true);
  assert.equal(b.records.get(meta)!.revision, 1);
});

test("a delete that never reached the server is still a failure", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  const { confirm_token } = await b.ok("delete_task", { area: "sections", id: id(11) });
  b.hooks.before = call => { if (call.method === "DELETE") throw new TypeError("offline"); };
  await b.refused("delete_task", { area: "sections", id: id(11), expected: "가", confirm_token, confirm_delete: true });
  assert.equal(b.tables.sections.length, 4);
});

test("a move that stops half way keeps the other sections in order, and a retry ends right", async () => {
  const rows = tables();
  rows.sections!.push({ id: id(15), name: "마", project_id: id(1), position: 0 });
  const b = await parityBackend({ personal: false, tables: rows });
  let patches = 0;
  b.hooks.before = call => { if (call.method === "PATCH" && ++patches === 3) throw new TypeError("offline"); };
  await b.refused("edit_item", { area: "sections", id: id(15), position: "top" });
  await b.ok("edit_item", { area: "sections", id: id(15), position: "top" });
  assert.deepEqual(byPosition(b.tables.sections.filter(row => row.project_id === id(1))), [id(15), id(11), id(12), id(13)]);
});

test("two entries under one ID are neither edited nor deleted", async () => {
  const b = await parityBackend({ personal: false, tables: tables() });
  const payload = [filter("a"), filter("a", { name: "다른 것" }), filter("b")];
  b.records.set(filters, { revision: 1, payload });
  assert.match(await b.refused("delete_task", { area: "filters", id: "a" }), /share this ID/);
  assert.match(await b.refused("edit_item", { area: "filters", id: "a", expected: "a", pinned: true }), /share this ID/);
  assert.deepEqual(b.records.get(filters)!.payload, payload);
});
