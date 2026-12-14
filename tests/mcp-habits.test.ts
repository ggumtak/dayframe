import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { createScopedHabitMcp, type WithGrant } from "../packages/mcp-habits/handler.ts";
import { createHandler } from "../supabase/functions/api/handler.ts";
import { hashToken, tools } from "../supabase/functions/api/mcp.ts";
import { migrateTestDatabase } from "./helpers/database.ts";

const db = new PGlite();
before(() => migrateTestDatabase(db));
after(() => db.close());

const resource = "https://mock.invalid/functions/v1/api/mcp";
const id = "11111111-1111-4111-8111-111111111111";
const twin = "22222222-2222-4222-8222-222222222222";
const archived = "33333333-3333-4333-8333-333333333333";
const foreign = "44444444-4444-4444-8444-444444444444";
const scopes = ["habits:read", "habits:rename", "habits:archive", "habits:restore"];
type Target = { id: string; name: string; revision: string; archived: boolean };
const ref = (t: Target) => ({ habit_id: t.id, expected_revision: t.revision });

async function setup() {
  const owner = crypto.randomUUID(), other = crypto.randomUUID(), token = crypto.randomUUID();
  const hash = await hashToken(token);
  await db.query("insert into auth.users values ($1), ($2)", [owner, other]);
  await db.query(`insert into public.habits(user_id, id, name, cadence, target_count, timezone, start_date, archived_at)
    values ($1,$3,'물','daily',3,'Asia/Seoul','2020-01-01',null), ($1,$4,'물','daily',2,'UTC','2021-01-01',null),
    ($1,$5,'걷기','weekly',2,'UTC','2020-01-01',now()), ($2,$3,'물','daily',3,'Asia/Seoul','2020-01-01',null),
    ($2,$6,'Other','weekly',2,'UTC','2020-01-01',null)`, [owner, other, id, twin, archived, foreign]);
  await db.query("insert into habit_logs(user_id, habit_id, log_date, status, count) values ($1,$2,'2020-02-01','completed',2)", [owner, id]);
  await db.query(`insert into focus_sessions(user_id, habit_id, started_at, ended_at, status)
    values ($1,$2,'2020-02-01T01:00Z','2020-02-01T01:10Z','completed')`, [owner, id]);
  const grant = { id: crypto.randomUUID(), ownerId: owner, tokenHash: hash, resource, scopes: [...scopes],
    revoked: false, expiresAtMs: Date.now() + 60_000 };
  const state = { session: owner, grant, role: "authenticated", removed: false, rollback: false };
  const withGrant: WithGrant = async (digest, run) => {
    if (digest !== hash || state.removed) return null;
    return db.transaction(async tx => {
      await tx.exec(state.role === "authenticated" ? "set local role authenticated" : "set local role service_role");
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [state.session]);
      const response = await run(tx, state.grant);
      if (state.rollback) throw new Error("private error " + token);
      return response;
    });
  };
  const handler = createScopedHabitMcp(resource, withGrant);
  const post = (body: unknown, bearer: string = token, url = resource) => handler(new Request(url, {
    method: "POST", headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json",
      Accept: "application/json, text/event-stream" }, body: JSON.stringify(body),
  }));
  const rpc = (method: string, params?: unknown) => post({ jsonrpc: "2.0", id: 1, method, params });
  const call = async (name: string, args: unknown = {}) => {
    const response = await rpc("tools/call", { name, arguments: args });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    if (body.error) return { error: body.error.code };
    const text = body.result.content[0].text;
    return body.result.isError ? { error: text } : JSON.parse(text);
  };
  const list = async (status = "active"): Promise<Target[]> => (await call("list_habit_targets", { status })).habits;
  const snapshot = async () => (await db.query<{ habits: { user_id: string; id: string; name: string }[] }>(`select
    (select jsonb_agg(to_jsonb(h) order by user_id,id) from habits h where user_id in ($1,$2)) as habits,
    (select jsonb_agg(to_jsonb(l)) from habit_logs l where user_id=$1) as logs,
    (select jsonb_agg(to_jsonb(f)) from focus_sessions f where user_id=$1) as focus,
    (select jsonb_agg(to_jsonb(r) order by record_key) from dayframe_account_records r where user_id=$1) as records`,
  [owner, other])).rows[0];
  return { owner, other, token, state, handler, post, rpc, call, list, snapshot };
}

test("two identical names require the exact owner, grant, ID and row revision", async () => {
  const { list, call, state, owner, other, snapshot } = await setup();
  const [first, second] = await list();
  assert.deepEqual([first.id, second.id, first.name, second.name], [id, twin, "물", "물"]);
  assert.notEqual(first.revision, second.revision);
  assert.deepEqual(Object.keys(first).sort(), ["archived", "id", "name", "revision"]);
  const before = await snapshot();
  const attempt = (habit_id: string) => call("update_habit", { ...ref(first), habit_id, name: "대신" });
  const conflict = (await attempt(twin)).error;
  assert.match(conflict, /unavailable or changed/);
  assert.equal((await attempt(foreign)).error, conflict);
  const previous = state.grant;
  state.grant = { ...previous, id: crypto.randomUUID() };
  assert.equal((await attempt(id)).error, conflict);
  state.grant = { ...previous, ownerId: other };
  state.session = other;
  assert.deepEqual((await list()).map(h => h.id), [id, foreign]);
  assert.equal((await attempt(id)).error, conflict);
  state.grant = previous;
  state.session = owner;
  assert.deepEqual(await snapshot(), before);
});

test("rename, archive and restore are single-row changes, preserve history and reject stale retries", async () => {
  const { owner, call, list, snapshot } = await setup();
  await db.query(`insert into dayframe_account_records(user_id, record_key, revision, payload)
      values ($1,'dayframe-habit-meta-v1',1,$2)`, [owner, { [id]: { emoji: "💧", weekdays: [1, 3], days: ["work"] } }]);
  const before = await snapshot();
  const [first] = await list();
  const name = "물 한 잔 🫗 ' & #?";
  const rename = { ...ref(first), name: "  " + name + " " };
  const changed = await call("update_habit", rename);
  assert.equal(changed.changed, true);
  assert.equal(changed.habit.name, name);
  assert.notEqual(changed.habit.revision, first.revision);
  assert.match((await call("update_habit", rename)).error, /changed/);
  const hidden = await call("archive_habit", ref(changed.habit));
  assert.equal(hidden.habit.archived, true);
  assert.equal((await list()).some(h => h.id === id), false);
  assert.deepEqual((await list("archived")).map(h => h.id), [id, archived]);
  assert.match((await call("archive_habit", ref(changed.habit))).error, /changed/);
  assert.deepEqual(await call("archive_habit", ref(hidden.habit)), { changed: false, habit: hidden.habit });
  const restored = await call("restore_habit", ref(hidden.habit));
  assert.equal(restored.habit.archived, false);
  assert.notEqual(restored.habit.revision, changed.habit.revision);
  assert.match((await call("restore_habit", ref(hidden.habit))).error, /changed/);
  assert.deepEqual(await call("restore_habit", ref(restored.habit)), { changed: false, habit: restored.habit });
  assert.deepEqual(await call("update_habit", { ...ref(restored.habit), name }), { changed: false, habit: restored.habit });
  const expected = structuredClone(before);
  expected.habits.find(h => h.id === id && h.user_id === owner)!.name = name;
  assert.deepEqual(await snapshot(), expected);
});

test("an untrusted, expired, crossed or revoked grant cannot reuse even an already listed target", async () => {
  const { token, state, rpc, post, list, snapshot, other } = await setup();
  const before = await snapshot();
  const params = { name: "update_habit", arguments: { ...ref((await list())[0]), name: "새 이름" } };
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
  const valid = { ...state.grant };
  for (const bearer of ["", "short", crypto.randomUUID()]) assert.equal((await post(message, bearer)).status, 401);
  assert.equal((await post(message, token, resource + "/" + token)).status, 404);
  assert.equal((await post(message, token, resource + "?scope=habits:rename")).status, 404);
  for (const invalid of [
    { revoked: true }, { expiresAtMs: Date.now() - 1 }, { ownerId: other }, { resource: "https://other.invalid/api/mcp" },
    { id: "wrong" }, { tokenHash: "f".repeat(64) }, { scopes: ["*"] }, { scopes: "habits:read" }, { revoked: undefined },
  ]) {
    Object.assign(state.grant, valid, invalid);
    assert.equal((await rpc("tools/call", params)).status, 401);
  }
  state.grant = valid;
  state.role = "service_role";
  assert.equal((await rpc("tools/call", params)).status, 401);
  state.role = "authenticated";
  state.removed = true;
  assert.equal((await rpc("tools/call", params)).status, 401);
  assert.equal((await rpc("tools/list")).status, 401);
  assert.deepEqual(await snapshot(), before);
});

test("scopes govern discovery and invocation, even for a known name and valid revision", async () => {
  const { state, rpc, call, list, snapshot } = await setup();
  const activeRef = ref((await list())[0]), archivedRef = ref((await list("archived"))[0]);
  const before = await snapshot();
  const writes = [
    ["update_habit", { ...activeRef, name: "new" }], ["archive_habit", activeRef], ["restore_habit", archivedRef],
  ] as const;
  for (const granted of [[], ["habits:read"], ["habits:rename"], ...scopes.slice(1).map(s => ["habits:read", s])]) {
    state.grant.scopes = granted;
    const names = granted.includes("habits:read")
      ? ["list_habit_targets", ...writes.filter((_, i) => granted.includes(scopes[i + 1])).map(([name]) => name)] : [];
    const listed = (await (await rpc("tools/list")).json()).result.tools;
    assert.deepEqual(listed.map((t: { name: string }) => t.name), names);
    for (const [name, args] of writes) {
      if (!names.includes(name)) assert.equal((await call(name, args)).error, -32602);
    }
    if (!names.length) assert.equal((await call("list_habit_targets")).error, -32602);
  }
  state.grant.scopes = scopes;
  for (const name of [...tools.map(t => t.name), "delete_habit", "delete_all", "update_routine", "add_plan"]) {
    assert.equal((await call(name, { ...activeRef, mode: "delete" })).error, -32602);
  }
  assert.deepEqual(await snapshot(), before);
});

test("malformed, ambiguous and extra inputs never change schedules, logs, identity or related objects", async () => {
  const { call, rpc, post, list, snapshot } = await setup();
  const ref1 = ref((await list())[0]);
  const good = { ...ref1, name: "수정" };
  const before = await snapshot();
  for (const invalid of [
    { name: "물" }, { habit_id: "물" }, { habit_id: id }, { ...good, habit_id: "" }, { ...good, habit_id: [id, twin] },
    { ...good, habit_id: "-".repeat(36) }, { ...good, habit_id: id + "/logs" }, { ...good, expected_revision: 1 },
    ...["", " ", null, 10, "가".repeat(121), "x\u0000", "\uD800"].map(name => ({ ...good, name })),
    ...Object.entries({ user_id: id, scope: "admin", cadence: "weekly", target_count: 2, timezone: "UTC",
      start_date: "2020-01-01", archive: false, archived_at: null, logs: [], days: [], weekdays: [1], after: id,
      history: null, mode: "delete", ids: [id], delete: true, plan: {}, routine: {} }).map(([k, v]) => ({ ...good, [k]: v })),
  ]) assert.match((await call("update_habit", invalid)).error, /allowed fields/);
  for (const name of ["archive_habit", "restore_habit"]) {
    assert.match((await call(name, { ...ref1, mode: "delete" })).error, /allowed fields/);
    assert.match((await call(name, { ...ref1, name: "new" })).error, /allowed fields/);
  }
  const params = { name: "update_habit", arguments: good };
  assert.equal((await (await rpc("tools/call", { ...params, scopes })).json()).error.code, -32602);
  const notice = { jsonrpc: "2.0", method: "tools/call", params };
  assert.equal((await post(notice)).status, 202);
  for (const message of [[{ ...notice, id: 1 }], { ...notice, id: null }, { ...notice, id: {} }, { ...notice, id: 1, result: {} }]) {
    assert.equal((await post(message)).status, 400);
  }
  assert.deepEqual(await snapshot(), before);
});

test("serialized retries, edit-then-revert and adapter failures cannot overwrite a newer decision", async () => {
  const { owner, state, token, list, call, rpc, snapshot } = await setup();
  const first = (await list())[0];
  const params = { ...ref(first), name: "다음" };
  const before = await snapshot();
  state.rollback = true;
  const unavailable = await rpc("tools/call", { name: "update_habit", arguments: params });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.text()).includes(token), false);
  state.rollback = false;
  assert.deepEqual(await snapshot(), before);
  const results = await Promise.all([call("update_habit", params), call("archive_habit", ref(first))]);
  assert.equal(results.filter(r => r.changed).length, 1);
  assert.equal(results.filter(r => r.error).length, 1);
  await db.query("update habits set name=$1, archived_at=null where user_id=$2 and id=$3", [first.name, owner, id]);
  const fresh = (await list())[0];
  assert.notEqual(fresh.revision, first.revision);
  assert.match((await call("update_habit", params)).error, /changed/);
  assert.deepEqual(await snapshot(), before);
});

test("changing visibility checks the current synced graph and running focus without exposing or rewriting them", async () => {
  const { owner, other, list, call, snapshot } = await setup();
  const active = ref((await list())[0]), hidden = ref((await list("archived"))[0]);
  const record = async (key: string, payload: unknown, user = owner) =>
    db.query(`insert into dayframe_account_records(user_id,record_key,revision,payload) values ($1,$2,1,$3)
      on conflict (user_id,record_key) do update set payload=excluded.payload, revision=dayframe_account_records.revision+1`,
    [user, key, payload]);
  for (const [key, payload] of [
    ["dayframe-habit-meta-v1", { [id]: { after: twin } }],
    ["dayframe-habit-meta-v1", { [twin]: { after: id } }],
    ["dayframe-habit-meta-v1", { [id]: { app: "private-package" } }],
    ["dayframe-habit-meta-v1", { [id]: { futureLinkType: "unknown" } }],
    ["dayframe-habit-meta-v1", { [twin]: { pomodoro: { subjects: [{ habitId: id }] } } }],
    ["dayframe-habit-meta-v1", []],
    ["dayframe-habit-meta-v1", { [id]: [] }],
    ["dayframe-task-links-v1", { [twin]: { kind: "habit", id } }],
    ["dayframe-pomodoro-rotations-v1", [{ id: twin, items: [{ habitId: id }, { name: "private" }] }]],
    ["dayframe-pomodoro-progress-v1", { habits: { [id]: { completedSets: 1, totalSets: 3 } } }],
    ["dayframe-pomodoro-rotations-v1", {}],
    ["dayframe-reminder-overrides", { habits: { [id]: "19:00" } }],
  ] as const) {
    await record(key, payload);
    const before = await snapshot();
    const rejected = await call("archive_habit", active);
    assert.deepEqual(rejected, { error: "Use Dayframe to change a linked or running habit." });
    assert.deepEqual(await snapshot(), before);
    await record(key, null);
  }
  await record("dayframe-habit-meta-v1", { [archived]: { after: archived } });
  assert.match((await call("restore_habit", hidden)).error, /linked/);
  await record("dayframe-habit-meta-v1", null);
  await record("dayframe-habit-meta-v1", { [archived]: { after: twin } }, other);
  await db.query("insert into focus_sessions(user_id,habit_id) values ($1,$2)", [owner, id]);
  assert.match((await call("archive_habit", active)).error, /running/);
  assert.equal((await call("restore_habit", hidden)).changed, true);
});

test("scoped discovery uses standard envelopes, closed input schemas, bounded pages and no credentials or logs", async () => {
  const { owner, token, state, handler, rpc, call } = await setup();
  assert.equal((await handler(new Request(resource))).status, 405);
  const ping = (origin: string, version: string) => handler(new Request(resource, {
    method: "POST", headers: { Origin: origin, "MCP-Protocol-Version": version, "Content-Type": "application/json",
      Authorization: "Bearer " + token }, body: JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 0 }),
  }));
  assert.equal((await ping("https://other.invalid", "2025-11-25")).status, 403);
  assert.equal((await ping(new URL(resource).origin, "unknown")).status, 400);
  assert.deepEqual(await (await ping(new URL(resource).origin, "2025-11-25")).json(), { jsonrpc: "2.0", id: 0, result: {} });
  for (const version of ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]) {
    const response = await rpc("initialize", { protocolVersion: version, clientInfo: { name: "mock", version: "1" }, capabilities: {} });
    const { result } = await response.json();
    assert.equal(result.protocolVersion, version);
    assert.equal(result.serverInfo.version, "1.0.0");
    assert.deepEqual(result.capabilities, { tools: { listChanged: false } });
  }
  const response = await rpc("tools/list");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const specs = (await response.json()).result.tools;
  assert.deepEqual(specs.map((t: { name: string }) => t.name), ["list_habit_targets", "update_habit", "archive_habit", "restore_habit"]);
  for (const [i, spec] of specs.entries()) {
    const { inputSchema, annotations } = spec;
    assert.equal(inputSchema.type, "object");
    assert.equal(inputSchema.additionalProperties, false);
    assert.deepEqual(inputSchema.required ?? [], i === 0 ? [] : i === 1 ? ["habit_id", "expected_revision", "name"] : ["habit_id", "expected_revision"]);
    assert.deepEqual(annotations, { readOnlyHint: i === 0, idempotentHint: true, destructiveHint: false, openWorldHint: false });
    assert.deepEqual(Object.keys(spec).sort(), ["annotations", "description", "inputSchema", "name"]);
  }
  await db.query(`insert into habits(user_id, name, cadence, timezone, start_date)
    select $1, '새 습관 ' || n, 'daily', 'UTC', '2020-01-01' from generate_series(1,51) n`, [owner]);
  const first = await call("list_habit_targets", { status: null, after_id: null });
  const last = await call("list_habit_targets", { after_id: first.next_after_id });
  assert.equal(first.habits.length, 50);
  assert.equal(first.next_after_id, first.habits.at(-1).id);
  assert.equal(last.next_after_id, null);
  assert.equal(new Set([...first.habits, ...last.habits].map(t => t.id)).size, 53);
  for (const value of [owner, token, state.grant.tokenHash, state.grant.id, "habit_logs", "service_role"]) {
    assert.equal(JSON.stringify({ first, last, specs }).includes(value), false);
  }
});

test("the shipping API still exposes only the original connector contract, with no opt-in through headers or arguments", async () => {
  const expected = {
    add_habit: ["cadence?", "name", "target_count?"], add_task: ["notes?", "parent_task_id?", "text"],
    complete_task: ["task_id"], delete_task: ["task_id"], list_habits: [], list_projects: [],
    list_tasks: ["limit?", "project?", "view?"], log_habit: ["count?", "date?", "habit_id", "status?"],
    move_overdue_to_today: [], remove_habit: ["habit_id", "mode"], reopen_task: ["task_id"],
    update_task: ["clear_schedule?", "notes?", "priority?", "project?", "schedule?", "task_id", "title?"],
  };
  const token = crypto.randomUUID(), owner = crypto.randomUUID(), connection = crypto.randomUUID();
  const api = createHandler({ url: "https://mock.invalid", key: "mock", serviceKey: "mock-admin",
    fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/rest/v1/mcp_connections");
      if (init?.method === "PATCH") return new Response(null, { status: 204 });
      assert.equal(url.searchParams.get("token_hash"), "eq." + await hashToken(token));
      return Response.json([{ id: connection, user_id: owner }]);
    } });
  const request = (path: string, method: string, params: unknown) => api(new Request(path, {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "X-Scopes": scopes.join(" ") },
    body: JSON.stringify({ jsonrpc: "2.0", id: "a", method, params }),
  }));
  assert.equal((await request(resource, "tools/list", {})).status, 404);
  const legacy = resource + "/" + token;
  const listed = (await (await request(legacy, "tools/list", { scopes })).json()).result.tools;
  const signature = listed.map(({ name, inputSchema }: { name: string; inputSchema: { properties: object; required: string[] } }) =>
    [name, Object.keys(inputSchema.properties).sort().map(k => inputSchema.required.includes(k) ? k : k + "?")]);
  assert.deepEqual(Object.fromEntries(signature), expected);
  for (const name of ["list_habit_targets", "update_habit", "archive_habit", "restore_habit"]) {
    const response = await request(legacy, "tools/call", { name, arguments: { scopes } });
    assert.equal((await response.json()).error.code, -32602);
  }
});
