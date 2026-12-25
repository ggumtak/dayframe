import assert from "node:assert/strict";
import { test } from "node:test";
import { saveNote } from "../apps/mobile/src/features/tasks/noteSave.ts";
import { createHandler } from "../supabase/functions/api/handler.ts";
import { parityBackend } from "./parityBackend.ts";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const task_id = id(1);
const task = (more: object = {}) => ({
  id: task_id, kind: "focus", title: "장보기", notes: null as string | null, priority: 4, position: 1024, project_id: null, section_id: null, parent_task_id: null,
  due_at: null as string | null, all_day: false, timezone: "Asia/Seoul", recurrence_rule: null, recurrence_mode: "schedule", recurrence_anchor_at: null,
  recurrence_local_time: null, occurrence_at: null, duration_minutes: null, completed_at: null, updated_at: "2026-12-01T00:00:00.000Z", ...more,
});

async function setup(notes: string | null, more: object = {}) {
  const b = await parityBackend({ personal: false, tables: { tasks: [task({ notes, ...more })] } });
  const row = () => b.tables.tasks[0];
  const update = (args: object) => b.ok("update_task", { task_id, ...args });
  /** The answer to a refused note, after checking that the call changed nothing at all. */
  const refused = async (args: object) => {
    const before = structuredClone(b.tables), writes = b.writes().length;
    const text = await b.refused("update_task", { task_id, ...args });
    assert.deepEqual(b.tables, before);
    assert.equal(b.writes().length, writes);
    return text;
  };
  const revision = async () => (await b.ok("list_tasks", { view: "all" })).tasks[0].notes_revision as string;
  /** The owner's phone writes just before this server's own nth save of the note arrives. */
  const between = (change: (n: number) => object | undefined) => {
    let n = 0;
    b.hooks.before = call => {
      if (call.method !== "PATCH" || !("notes" in call.body!)) return;
      const now = change(++n);
      if (now) Object.assign(row(), now, { updated_at: new Date(Date.parse(String(row().updated_at)) + 1000).toISOString() });
    };
    return () => n;
  };
  return { b, row, update, refused, revision, between };
}

const text = "우유 🥛\r\n빵\n달걀 👩‍🍳";

test("a note is replaced or cleared only with the revision of the stored text", async () => {
  const { row, update, refused, revision } = await setup(text);
  const first = await revision();
  assert.match(first, /^n[0-9a-f]{16}$/);
  // The text is enough for an assistant that still holds the old list of tools.
  for (const args of [{ notes: "새 글" }, { notes: "" }, { notes: "새 글", notes_revision: "" }]) {
    const answer = JSON.parse(await refused(args));
    assert.deepEqual([answer.notes, answer.notes_revision], [text, first]);
    assert.match(answer.error, /^Nothing was saved\..*needs notes_revision.*append_notes.*even if your tool list/s);
  }
  const { updated } = await update({ notes: text + "\n버터", notes_revision: first });
  assert.equal(row().notes, text + "\n버터");
  assert.deepEqual([updated.notes, updated.notes_revision], [row().notes, await revision()]);

  const stale = JSON.parse(await refused({ notes: "", notes_revision: first }));
  assert.match(stale.error, /changed after you read it/);
  assert.equal(stale.notes, row().notes);
  assert.equal("notes" in (await update({ notes: "", notes_revision: stale.notes_revision })).updated, false);
  assert.equal(row().notes, null);

  // Nothing is there to lose now, but a text read before is not put back unasked.
  assert.match(JSON.parse(await refused({ notes: text, notes_revision: first })).error, /cleared after you read it/);
  await update({ notes: text });
  assert.equal(row().notes, text);
});

test("the revision follows the text alone, and history gives it too", async () => {
  const { b, row, update, revision } = await setup(text);
  const first = await revision();
  assert.equal((await update({ title: "마트", schedule: "내일" })).updated.notes_revision, first);
  await update({ notes: "하나", notes_revision: first });
  Object.assign(row(), { completed_at: "2026-12-02T00:00:00Z" });
  b.tables.task_completions.push({ id: id(9), result: { task: task({ notes: text }), completed_at: "2026-12-01T00:00:00Z", occurrence_due_at: null } });
  const [done] = (await b.ok("list_history", { area: "completed" })).items;
  assert.equal(done.notes, "하나");
  assert.equal((await b.ok("list_history", { area: "completions" })).items[0].task.notes_revision, first);
  await update({ notes: "둘", notes_revision: done.notes_revision });
  assert.equal(row().notes, "둘");
});

test("a refused note leaves the date, list, tags, kind and details as they were", async () => {
  const { b, row, refused, update, revision } = await setup("약속", { due_at: "2030-01-01T00:00:00Z", recurrence_rule: "FREQ=DAILY" });
  const rest = { schedule: "2030-01-05", project: "새 목록", add_tags: ["새 태그"], kind: "check", title: "새 이름", reminder: 5, position: "top" };
  for (const note of [{ notes: "약속 3시" }, { notes: "약속 3시", notes_revision: "n0" }, { append_notes: "x".repeat(10_000) }, { append_notes: "우산", notes_revision: "n0" }]) {
    await refused({ ...rest, ...note });
  }
  assert.equal(b.records.size, 0);
  const { updated } = await update({ ...rest, notes: "약속 3시", notes_revision: await revision() });
  assert.deepEqual([updated.notes, updated.title, updated.project, updated.due.slice(0, 10), updated.tags], ["약속 3시", "새 이름", "새 목록", "2030-01-05", ["새 태그"]]);
  assert.equal(row().recurrence_rule, "FREQ=DAILY");
});

test("input that is refused anyway is refused before the note is saved", async () => {
  const { b, refused, update } = await setup("약속", { due_at: "2030-01-01T00:00:00Z", recurrence_rule: "FREQ=DAILY" });
  const list = { id: id(90), name: "업무", position: 1 }, sub = task({ id: id(2), parent_task_id: task_id, notes: "처음" });
  b.tables.projects.push(list);
  b.tables.tasks.push(sub, task({ id: id(3), project_id: list.id, position: 2_147_483_647 }));
  for (const [more, reason] of [
    [{ project: "가".repeat(121) }, /120 characters/], [{ project: "가\0" }, /project holds/], [{ project: "가\ud83d" }, /project holds/],
    [{ title: "가\0" }, /title holds/], [{ title: "가\ud83d" }, /title holds/], [{ add_tags: ["가", "나\0"] }, /add_tags holds/],
    [{ task_id: sub.id, project: "업무" }, /subtask/], [{ task_id: sub.id, project: "새 목록" }, /subtask/],
    [{ project: "업무", position: "bottom" }, /position/],
  ] as const) {
    for (const note of [{ append_notes: "우산" }, {}]) {
      const answer = await refused({ ...note, ...more });
      assert.match(answer, reason);
      assert.match(answer, /Nothing was saved\.$/);
    }
  }
  for (const more of [
    { title: " " }, { title: "x".repeat(501) }, { priority: 5 }, { kind: "x" }, { add_tags: ["x".repeat(121)] }, { add_tags: "x" }, { remove_tags: ["없음"] },
    { schedule: "언젠가" }, { schedule: "내일 30시간" }, { schedule: "내일 3000분" }, { schedule: "내일 0분" }, { skip_occurrence: "2030-01-02" },
    { recurrence_mode: "x" }, { clear_schedule: true, recurrence_mode: "completion" }, { section: "없음" }, { duration_minutes: 1441 }, { reminder: -1 },
    { start_after: { task_id } }, { start_after: "x" }, { app: "x" }, { position: "x" }, { position: { after: id(9) } },
  ]) await refused({ append_notes: "우산", ...more });
  // Moving a subtask to no list was never an error.
  await update({ task_id: sub.id, append_notes: "우산", project: "" });
  assert.equal(b.tables.tasks[1].notes, "처음\n우산");
});

test("text is added below what is stored, whole or not at all", async () => {
  const { row, update, refused } = await setup(null);
  await update({ append_notes: "하나" });
  await update({ append_notes: "둘 🥛\r\n셋" });
  assert.equal(row().notes, "하나\n둘 🥛\r\n셋");
  Object.assign(row(), { notes: text + "\n" });
  await update({ append_notes: "넷" });
  assert.equal(row().notes, text + "\n넷");

  Object.assign(row(), { notes: "가".repeat(9_990) });
  assert.match(await refused({ append_notes: "나".repeat(10) }), /10000.*9990.*Nothing was saved/);
  await update({ append_notes: "나".repeat(9) });
  assert.equal(String(row().notes).length, 10_000);
  assert.match(await refused({ append_notes: "나" }), /10000/);

  assert.match(await refused({ notes: "a", append_notes: "b" }), /not both/);
  assert.match(await refused({ append_notes: " \n" }), /empty/);
  for (const bad of [{ notes: 5 }, { append_notes: ["a"] }, { append_notes: "a", notes_revision: 5 }]) assert.match(await refused(bad), /must be text/);
  for (const bad of [{ append_notes: "가\0" }, { append_notes: "가\ud83d" }]) assert.match(await refused(bad), /cannot be saved/);
});

test("a write from the phone between the read and the save is never replaced", async () => {
  const replace = await setup("약속");
  const notes_revision = await replace.revision();
  let sent = replace.between(n => n === 1 ? { notes: "약속\n폰에서 쓴 글" } : undefined);
  const answer = JSON.parse(await replace.b.refused("update_task", { task_id, notes: "약속 3시", notes_revision, project: "새 목록", schedule: "내일" }));
  assert.equal(answer.notes, "약속\n폰에서 쓴 글");
  assert.deepEqual([replace.row().notes, replace.row().due_at, replace.b.tables.projects.length, sent()], ["약속\n폰에서 쓴 글", null, 0, 1]);

  // An empty note must still be empty.
  const empty = await setup(null);
  empty.between(n => n === 1 ? { notes: "폰에서 쓴 글" } : undefined);
  assert.equal(JSON.parse(await empty.b.refused("update_task", { task_id, notes: "약속" })).notes, "폰에서 쓴 글");
  assert.equal(empty.row().notes, "폰에서 쓴 글");

  // Added text goes below the phone's.
  const append = await setup("약속");
  append.between(n => n < 3 ? { notes: append.row().notes + "\n폰 " + n } : undefined);
  await append.update({ append_notes: "우산" });
  assert.equal(append.row().notes, "약속\n폰 1\n폰 2\n우산");
});

test("a write that leaves the note alone only makes the save look again, and it gives up without forcing", async () => {
  const { b, row, update, revision, between } = await setup("약속");
  const notes_revision = await revision();
  let sent = between(n => n < 3 ? { title: "폰에서 바꾼 이름 " + n } : undefined);
  await update({ notes: "약속 3시", notes_revision });
  assert.deepEqual([row().notes, row().title, sent()], ["약속 3시", "폰에서 바꾼 이름 2", 3]);

  sent = between(n => ({ position: n }));
  assert.match(await b.refused("update_task", { task_id, append_notes: "우산", title: "x" }), /keeps changing.*Nothing was saved/);
  assert.deepEqual([row().notes, sent()], ["약속 3시", 8]);
  for (const call of b.calls.filter(c => c.method === "PATCH" && "notes" in c.body!)) assert.match(call.query.get("updated_at")!, /^eq\.2026/);
});

test("the same call sent again after its answer was lost changes nothing twice", async () => {
  const { row, update, refused, revision } = await setup("약속");
  const notes_revision = await revision();
  for (let i = 0; i < 2; i++) await update({ notes: "약속 3시", notes_revision, title: "새 이름" });
  assert.equal(row().notes, "약속 3시");

  assert.equal("note" in await update({ append_notes: "우산\n장화\n" }), false);
  const again = await update({ append_notes: "우산\n장화\n", priority: 1 });
  assert.equal(row().notes, "약속 3시\n우산\n장화\n");
  assert.match(again.note, /not added again/);
  assert.equal(again.updated.priority, "p1");
  // Joined with other line ends by the phone since.
  Object.assign(row(), { notes: "약속 3시\r\n우산\r\n장화" });
  assert.match((await update({ append_notes: "우산\n장화\n" })).note, /not added again/);
  // Only the end of a word is no repeat, and whoever has seen the text may want it twice.
  await update({ append_notes: "화" });
  await update({ append_notes: "화", notes_revision: await revision() });
  assert.equal(row().notes, "약속 3시\r\n우산\r\n장화\n화\n화");
  // With the revision it was read at, a repeat is caught although the owner wrote below it.
  const before = await revision();
  await update({ append_notes: "모자", notes_revision: before });
  Object.assign(row(), { notes: row().notes + "\n폰" });
  assert.match(await refused({ append_notes: "모자", notes_revision: before }), /no longer the one/);
});

test("a save whose answer is lost inside the server is looked up, not repeated or called a failure", async () => {
  const { b, row, update } = await setup("약속");
  let lost = 0;
  const patched = (call: { method: string; body?: object }) => call.method === "PATCH" && "notes" in call.body!;
  b.hooks.lose = call => patched(call) && !lost++;
  await update({ append_notes: "우산", title: "새 이름" });
  assert.deepEqual([row().notes, row().title, lost], ["약속\n우산", "새 이름", 1]);

  // It never arrived: the answer says what is there and nothing else is saved.
  b.hooks.lose = undefined;
  b.hooks.before = call => { if (patched(call)) throw new TypeError("offline"); };
  const answer = JSON.parse(await b.refused("update_task", { task_id, append_notes: "장화", title: "또 새 이름" }));
  assert.match(answer.error, /not certain/);
  assert.deepEqual([answer.notes, row().title], ["약속\n우산", "새 이름"]);
});

test("when only the rest fails, the answer says that the note is saved", async () => {
  const { b, row } = await setup("약속");
  b.hooks.before = call => { if (call.method === "PATCH" && "title" in call.body!) throw new TypeError("offline"); };
  assert.match(await b.refused("update_task", { task_id, append_notes: "우산", title: "새 이름" }), /note is saved.*without notes or append_notes/);
  assert.deepEqual([row().notes, row().title], ["약속\n우산", "장보기"]);
});

test("an edit made offline in the app joins the text an assistant saved meanwhile", async () => {
  const from = "우유\n빵\n달걀";
  for (const [change, wanted] of [
    [{ append_notes: "사과" }, ["우유 2개", "빵", "달걀", "두부", "사과"]],
    [{ notes: "우유\n빵 (통밀)\n달걀" }, ["우유 2개", "빵 (통밀)", "달걀", "두부"]],
  ] as const) {
    const { row, update, revision } = await setup(from);
    await update({ ...change, ...("notes" in change ? { notes_revision: await revision() } : {}) });
    type Row = { notes: string | null; updated_at: string };
    const store = (notes: string | null) => structuredClone(Object.assign(row(), { notes, updated_at: "2026-12-09T00:00:00Z" })) as unknown as Row;
    await saveNote<Row>({
      read: async () => structuredClone(row()) as unknown as Row, current() {},
      write: async (notes, at) => row().updated_at === at ? store(notes) : undefined,
      force: () => assert.fail("saved without the condition"),
    }, from, "우유 2개\n빵\n달걀\n두부");
    assert.deepEqual(String(row().notes).split("\n").toSorted(), wanted.toSorted());
  }
});

test("the REST route still saves a note without any condition, as the app and other callers send it", async () => {
  const { b, row } = await setup("약속");
  const handler = createHandler({ url: "https://project.supabase.invalid", key: "anon", fetch: b.fetch });
  const patch = (body: object) => handler(new Request("https://edge.invalid/functions/v1/api/v1/tasks/" + task_id, {
    method: "PATCH", headers: { Authorization: "Bearer session", "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const saved = await patch({ notes: "새 글", title: "새 이름" });
  assert.equal(saved.status, 200);
  assert.deepEqual([row().notes, row().title, "notes_revision" in await saved.json()], ["새 글", "새 이름", false]);
  assert.deepEqual([...b.calls.findLast(c => c.method === "PATCH")!.query], [["id", "eq." + task_id]]);
  assert.equal((await patch({ notes: null })).status, 200);
  assert.equal((await patch({ notes: "a", notes_revision: "n0" })).status, 400);
  assert.equal(row().notes, null);
});
