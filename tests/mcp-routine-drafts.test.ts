import assert from "node:assert/strict";
import { test } from "node:test";
import { createDraftSandbox } from "../packages/mcp-routine-drafts/sandbox.ts";

const read = "routine_drafts:read", save = "routine_drafts:save", archive = "routine_drafts:archive";
const template = {
  action: "create", name: "출근 전", weekdays: [1, 2, 3, 4, 5],
  steps: [{ title: "물 마시기", minutes: 2 }, { title: "스트레칭", minutes: 8 }, { title: "가방 챙기기", minutes: 5 }],
};
function setup() {
  let now = 1_800_000_000_000;
  const bind = createDraftSandbox(() => now);
  const owner = crypto.randomUUID();
  function open(client: string, account = owner) {
    const grant = {
      owner: account, connection: crypto.randomUUID(), client, epoch: 1, scopes: [read, save, archive],
      revoked: false, expiresAtMs: now + 1_000_000,
    };
    const host = bind(() => grant);
    const call = (name: string, args: unknown = {}) => {
      const result = host.callTool(name, args);
      const text = result.content[0].text;
      return result.isError ? { error: text } : JSON.parse(text);
    };
    const preview = (args: object) => call("preview_routine_draft", args);
    const commit = (p: { next_tool: string; preview_id: string }) => call(p.next_tool, { preview_id: p.preview_id });
    const list = (archived = false) => call("list_routine_drafts", { archived }).drafts;
    return { ...host, grant, call, preview, commit, list };
  }
  return { a: open("chatgpt"), b: open("claude"), stranger: open("chatgpt", crypto.randomUUID()),
    advance: (ms: number) => { now += ms; } };
}

test("a preview never activates anything, the other client sees only the saved draft, and removal is reversible", () => {
  const { a, b } = setup();
  const p = a.preview(template);
  assert.equal(p.saved, false);
  assert.equal(p.activated, false);
  assert.equal(p.before, null);
  assert.equal(p.after.total_minutes, 15);
  assert.deepEqual([a.list(), b.list()], [[], []]);
  const first = a.commit(p);
  assert.equal(first.saved_revision, 1);
  assert.deepEqual(b.list(), [p.after]);
  const { draft_id } = first;
  const edit = b.preview({ action: "edit", draft_id, expected_revision: 1,
    steps: [template.steps[0], { title: "스트레칭", minutes: 5 }, { title: "가방 챙기기", minutes: 8 }] });
  assert.deepEqual(edit.before, p.after);
  assert.deepEqual(a.list(), [p.after]);
  assert.equal(b.commit(edit).saved_revision, 2);
  assert.deepEqual(a.list(), [edit.after]);
  assert.deepEqual(edit.after.weekdays, template.weekdays);
  const hide = a.preview({ action: "archive", draft_id, expected_revision: 2 });
  assert.equal(a.commit(hide).saved_revision, 3);
  assert.deepEqual(b.list(), []);
  assert.deepEqual(b.list(true), [{ ...edit.after, revision: 3, archived: true }]);
  const undo = b.preview({ action: "restore", draft_id, expected_revision: 3 });
  assert.deepEqual(b.commit(undo), { action: "restore", draft_id, saved_revision: 4, replayed: false, activated: false });
  assert.deepEqual(a.list(), [{ ...edit.after, revision: 4 }]);
  assert.deepEqual(a.list(true), []);
  assert.equal(a.commit(hide).replayed, true);
  assert.deepEqual(a.list(), [{ ...edit.after, revision: 4 }]);
});

test("previews are opaque, time limited and bound to the owner, client, connection, grant generation and operation", () => {
  const { a, b, stranger, advance } = setup();
  const p = a.preview(template);
  assert.equal(stranger.commit(p).error, "PREVIEW_UNAVAILABLE");
  assert.equal(b.commit(p).error, "PREVIEW_UNAVAILABLE");
  const original = { ...a.grant };
  for (const patch of [{ client: "claude" }, { connection: crypto.randomUUID() }, { epoch: 2 }, { owner: stranger.grant.owner }]) {
    Object.assign(a.grant, original, patch);
    assert.equal(a.commit(p).error, "PREVIEW_UNAVAILABLE");
  }
  Object.assign(a.grant, original);
  assert.equal(a.call("archive_routine_draft", { preview_id: p.preview_id }).error, "PREVIEW_UNAVAILABLE");
  assert.equal(a.call("save_routine_draft", { preview_id: p.preview_id, name: "미리보기와 다름" }).error, "INVALID_INPUT");
  advance(300_000);
  assert.equal(a.commit(p).error, "PREVIEW_UNAVAILABLE");
  assert.deepEqual(a.list(), []);
  const fresh = a.preview(template);
  fresh.after.name = "다른 이름";
  const created = a.commit(fresh);
  assert.equal(a.list()[0].name, template.name);
  assert.deepEqual(stranger.list(), []);
  assert.equal(stranger.preview({ action: "archive", draft_id: created.draft_id, expected_revision: 1 }).error, "REFRESH_DRAFT");
  assert.equal(stranger.commit(stranger.preview(template)).saved_revision, 1);
});

test("a disconnected, revoked, expired or downgraded grant cannot call a cached tool or reuse a preview", () => {
  const { a, b, advance } = setup();
  const p = a.preview(template);
  const all = [read, save, archive];
  a.grant.scopes = [read];
  assert.deepEqual(a.listTools().map(t => t.name), ["list_routine_drafts", "preview_routine_draft"]);
  assert.equal(a.preview(template).preview_id, null);
  assert.equal(a.commit(p).error, "TOOL_UNAVAILABLE");
  a.grant.scopes = [save, archive];
  assert.deepEqual(a.listTools(), []);
  assert.equal(a.commit(p).error, "TOOL_UNAVAILABLE");
  a.grant.scopes = all;
  a.grant.revoked = true;
  assert.throws(a.listTools, /NOT_AUTHORIZED/);
  assert.equal(a.commit(p).error, "NOT_AUTHORIZED");
  assert.deepEqual(b.list(), []);
  assert.equal(createDraftSandbox()(() => null).callTool("save_routine_draft").content[0].text, "NOT_AUTHORIZED");
  const next = b.preview(template);
  advance(1_000_001);
  assert.equal(b.commit(next).error, "NOT_AUTHORIZED");
});

test("revoking one connector preserves saved work and the other connector's independent consent", () => {
  const { a, b } = setup();
  const p = a.preview(template);
  const { draft_id } = a.commit(p);
  const intent = { action: "archive", draft_id, expected_revision: 1 };
  const pending = a.preview(intent);
  a.grant.revoked = true;
  assert.equal(a.commit(pending).error, "NOT_AUTHORIZED");
  assert.equal(a.commit(p).error, "NOT_AUTHORIZED");
  assert.equal(a.call("list_routine_drafts").error, "NOT_AUTHORIZED");
  assert.deepEqual(b.list(), [p.after]);
  assert.equal(b.commit(pending).error, "PREVIEW_UNAVAILABLE");
  assert.equal(b.commit(b.preview(intent)).saved_revision, 2);
  assert.equal(b.list(true)[0].draft_id, draft_id);
});

test("concurrent saves, normalized name collisions and stale offline changes never overwrite one another", () => {
  const { a, b } = setup();
  const p = a.preview(template);
  const competing = b.preview({ ...template, name: " 출근전 ".normalize("NFD") });
  const created = a.commit(p);
  const { draft_id } = created;
  assert.deepEqual(a.commit(p), { ...created, replayed: true });
  assert.equal(b.commit(competing).error, "NAME_IN_USE");
  assert.equal(b.preview(template).error, "NAME_IN_USE");
  const edit = { action: "edit", draft_id, expected_revision: 1 };
  assert.equal(b.preview({ ...edit, weekdays: [5, 4, 3, 2, 1], name: " 출근 전 " }).error, "NO_CHANGE");
  assert.equal(b.preview({ ...edit, action: "restore" }).error, "INVALID_STATE");
  const offlineCopy = { ...edit, name: "오프라인 편집" };
  const pending = b.preview(offlineCopy);
  const newer = a.preview({ ...edit, weekdays: [2, 4] });
  assert.equal(a.commit(newer).saved_revision, 2);
  assert.equal(b.commit(pending).error, "REFRESH_DRAFT");
  assert.equal(b.preview(offlineCopy).error, "REFRESH_DRAFT");
  assert.equal(offlineCopy.name, "오프라인 편집");
  assert.deepEqual(b.list(), [newer.after]);
  a.commit(a.preview({ action: "archive", draft_id, expected_revision: 2 }));
  assert.equal(b.preview({ ...edit, expected_revision: 3, name: "보관 중" }).error, "INVALID_STATE");
  const restore = b.preview({ action: "restore", draft_id, expected_revision: 3 });
  const replacement = a.commit(a.preview(template));
  assert.equal(b.commit(restore).error, "NAME_IN_USE");
  assert.equal(b.list(true)[0].draft_id, draft_id);
  assert.equal(b.list()[0].draft_id, replacement.draft_id);
});

test("invalid combinations, unknown fields, app links and destructive requests are rejected", () => {
  const { a } = setup();
  const fakeId = crypto.randomUUID();
  for (const input of [
    { action: "create" }, { ...template, draft_id: fakeId }, { ...template, expected_revision: 1 },
    { ...template, name: " " }, { ...template, weekdays: [0] }, { ...template, weekdays: [1, 1] },
    { ...template, steps: [] }, { ...template, steps: Array(13).fill(template.steps[0]) },
    { ...template, steps: [{ title: "유효하지 않음", minutes: -1 }] },
    ...["habit_id", "app", "after", "reminder", "target_count"].map(k => ({ ...template, steps: [{ ...template.steps[0], [k]: fakeId }] })),
    ...["owner", "grant", "connection", "activate", "run_now", "approved", "delete", "task_id", "record_key"].map(k => ({ ...template, [k]: true })),
    { action: "archive", name: "출근 전" }, { action: "archive", draft_id: "출근 전", expected_revision: 1 },
    { action: "edit", draft_id: fakeId }, { action: "edit", draft_id: fakeId, expected_revision: 0, name: "수정" },
    { action: "restore", draft_id: fakeId, expected_revision: 1, name: "수정" }, { ...template, action: "apply" },
  ]) assert.equal(a.preview(input).error, "INVALID_INPUT");
  for (const name of ["delete_routine", "delete_task", "add_habit", "apply_routine", "run_routine", "update_habit", "delete_all"]) {
    assert.equal(a.call(name, template).error, "TOOL_UNAVAILABLE");
  }
  assert.deepEqual(a.list(), []);
  assert.deepEqual(a.list(true), []);
});

test("tool metadata and server-side scope filtering agree, with bounded reads and no hidden write controls", () => {
  const { a } = setup();
  for (const spec of a.listTools()) {
    assert.equal(spec.inputSchema.type, "object");
    assert.equal(spec.inputSchema.additionalProperties, false);
    assert.equal(spec.annotations.openWorldHint, false);
    assert.equal(spec.annotations.destructiveHint, false);
    const scopes = spec._meta.securitySchemes[0].scopes;
    assert.ok(scopes.includes(read));
    assert.equal(spec.annotations.readOnlyHint, scopes.length === 1);
  }
  for (let i = 0; i < 21; i++) a.commit(a.preview({ ...template, name: "초안 " + i }));
  const first = a.call("list_routine_drafts");
  const last = a.call("list_routine_drafts", { after_id: first.next_after_id });
  assert.equal(first.drafts.length, 20);
  assert.equal(last.drafts.length, 1);
  assert.equal(last.next_after_id, null);
  assert.equal(new Set([...first.drafts, ...last.drafts].map(row => row.draft_id)).size, 21);
  const target = { action: "archive", draft_id: first.drafts[0].draft_id, expected_revision: 1 };
  const p = a.preview(target);
  a.grant.scopes = [read, save];
  assert.equal(a.commit(p).error, "TOOL_UNAVAILABLE");
  assert.equal(a.preview(target).preview_id, null);
  a.grant.scopes = [read, archive];
  assert.equal(a.preview(template).preview_id, null);
  assert.equal(a.commit(a.preview(target)).saved_revision, 2);
  assert.equal(a.list(true).length, 1);
});
