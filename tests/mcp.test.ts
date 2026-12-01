import { test } from "node:test";
import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { createHandler } from "../supabase/functions/api/handler.ts";
import { connectionUrl, hashToken, tools } from "../supabase/functions/api/mcp.ts";

const upstream = "https://project.supabase.invalid";
const defaultOwner = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "A".repeat(43);
const taskId = "33333333-3333-4333-8333-333333333333";
const projectId = "11111111-1111-4111-8111-111111111111";
const newHabitId = "55555555-5555-4555-8555-555555555555";

/** A stand-in for Supabase Auth and PostgREST that records every data request the tools make. */
async function backend(options: {
  tasks?: object[]; habits?: object[]; logs?: object[]; owner?: string; newTaskDate?: "today" | "none";
  /** The account's private records by key, and how many writes lose to the app saving first. */
  records?: Record<string, unknown>; lostWrites?: number;
} = {}) {
  const owner = options.owner ?? defaultOwner;
  const records = new Map(Object.entries(options.records ?? {}).map(([key, payload]) => [key, { revision: 3, payload }]));
  let lostWrites = options.lostWrites ?? 0;
  const hash = await hashToken(token);
  const calls: Array<{ method: string; path: string; query: URLSearchParams; body?: Record<string, unknown>; bearer: string }> = [];
  let links = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const bearer = (headers.get("Authorization") ?? "").replace("Bearer ", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const path = url.pathname;
    if (path === "/rest/v1/mcp_connections" && bearer === "service-key") {
      if (method === "PATCH") return new Response(null, { status: 204 });
      return Response.json(url.searchParams.get("token_hash") === "eq." + hash ? [{ id: "c1", user_id: owner }] : []);
    }
    if (path === "/auth/v1/admin/users/" + owner && bearer === "service-key") return Response.json({ email: "me@example.com" });
    // Like Supabase Auth, each new sign-in link replaces the one before it.
    if (path === "/auth/v1/admin/generate_link" && bearer === "service-key") {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return Response.json({ hashed_token: "hashed-" + ++links, verification_type: "magiclink" });
    }
    if (path === "/auth/v1/verify") {
      return body.token_hash === "hashed-" + links ? Response.json({ access_token: "owner-session", expires_in: 3600 }) : Response.json({}, { status: 403 });
    }
    if (path === "/auth/v1/user") return bearer === "owner-session" ? Response.json({ id: owner }) : Response.json({}, { status: 401 });
    assert.equal(bearer, "owner-session", "data requests must run as the connection's owner, never as the service role");
    calls.push({ method, path, query: url.searchParams, body, bearer });
    if (path === "/rest/v1/dayframe_account_records") {
      assert.equal(headers.get("apikey"), "anon-key");
      const key = (url.searchParams.get("record_key") ?? "eq." + body?.record_key).slice(3);
      const row = records.get(key);
      if (method === "GET") return Response.json(row ? [row] : []);
      if (lostWrites > 0) {
        // The app saved the record a moment earlier: nothing matches the revision that was read.
        lostWrites--;
        records.set(key, { revision: (row?.revision ?? 0) + 1, payload: row?.payload ?? {} });
        return method === "POST" ? Response.json({}, { status: 409 }) : Response.json([]);
      }
      if (method === "POST") {
        if (row) return Response.json({}, { status: 409 });
        assert.deepEqual([body.user_id, body.revision], [owner, 1]);
        records.set(key, { revision: 1, payload: body.payload });
        return Response.json([body], { status: 201 });
      }
      if (!row || url.searchParams.get("revision") !== "eq." + row.revision) return Response.json([]);
      assert.equal(body.revision, row.revision + 1);
      records.set(key, { revision: body.revision, payload: body.payload });
      return Response.json([body]);
    }
    if (path === "/rest/v1/habits" && method === "POST") return Response.json([{ id: newHabitId, target_count: 1, archived_at: null, ...body }]);
    if (path === "/rest/v1/users") return Response.json([{ id: owner, timezone: "Asia/Seoul", new_task_date: options.newTaskDate ?? "today" }]);
    if (path === "/rest/v1/projects") return Response.json(method === "POST" ? [{ id: projectId, ...body }] : []);
    if (path === "/rest/v1/tasks" && method === "POST") {
      return Response.json([{ id: taskId, project_id: null, parent_task_id: null, notes: null, recurrence_rule: null, timezone: "Asia/Seoul", ...body }]);
    }
    if (path === "/rest/v1/tasks" && method === "DELETE") return new Response(null, { status: 204 });
    if (path === "/rest/v1/tasks") return Response.json(options.tasks ?? []);
    if (path === "/rest/v1/habits") return Response.json(options.habits ?? []);
    if (path === "/rest/v1/rpc/habit_stats") return Response.json([{ current_period_count: 0, current_streak: 0, longest_streak: 0 }]);
    if (path === "/rest/v1/habit_logs" && method === "POST") return Response.json([body]);
    if (path === "/rest/v1/habit_logs") return Response.json(options.logs ?? []);
    return Response.json([]);
  };
  const handler = createHandler({ url: upstream, key: "anon-key", serviceKey: "service-key", fetch: fetcher });
  let nextId = 1;
  const rpc = async (method: string, params?: object, path = token) => {
    const response = await handler(new Request("https://edge.invalid/functions/v1/api/mcp/" + path, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    }));
    return { status: response.status, body: response.status === 200 ? await response.json() : null };
  };
  const call = async (name: string, args: object = {}) => {
    const { body } = await rpc("tools/call", { name, arguments: args });
    return { isError: body.result.isError === true, text: body.result.content[0].text as string };
  };
  return { handler, calls, rpc, call, links: () => links, record: (key: string) => records.get(key) };
}

test("a connection URL is the only credential and unknown ones are refused without a sign-in challenge", async () => {
  const { handler, rpc } = await backend();
  assert.equal((await rpc("ping", undefined, "B".repeat(43))).status, 404);
  assert.equal((await rpc("ping")).status, 200);
  const get = await handler(new Request("https://edge.invalid/functions/v1/api/mcp/" + token));
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("allow"), "POST, OPTIONS");
  const unconfigured = createHandler({ url: upstream, key: "anon-key", fetch: async () => Response.json([]) });
  const response = await unconfigured(new Request("https://edge.invalid/api/mcp/" + token, { method: "POST", body: "{}" }));
  assert.equal(response.status, 503);
});

test("protocol handshake, tool listing, notifications and batches", async () => {
  const { handler, rpc } = await backend();
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.body.result.protocolVersion, "2025-06-18");
  assert.deepEqual(init.body.result.capabilities, { tools: { listChanged: false } });
  assert.equal(init.body.result.serverInfo.name, "dayframe");
  assert.equal((await rpc("initialize", { protocolVersion: "1999-01-01" })).body.result.protocolVersion, "2025-11-25");

  const listed = (await rpc("tools/list")).body.result.tools as Array<{ name: string; inputSchema: { type: string }; annotations: Record<string, boolean> }>;
  assert.deepEqual(listed.map((tool) => tool.name), tools.map((tool) => tool.name));
  assert.ok(listed.every((tool) => tool.inputSchema.type === "object" && !("run" in tool)));
  assert.deepEqual(listed.filter((tool) => tool.annotations.destructiveHint).map((tool) => tool.name), ["delete_task", "remove_habit"]);
  assert.deepEqual(listed.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name), ["list_tasks", "list_projects", "list_habits"]);

  const post = (body: unknown) => handler(new Request("https://edge.invalid/functions/v1/api/mcp/" + token, { method: "POST", body: JSON.stringify(body) }));
  assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const batch = await (await post([{ jsonrpc: "2.0", id: "a", method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: "b", method: "resources/list" }])).json();
  assert.deepEqual(batch, [{ jsonrpc: "2.0", id: "a", result: {} }, { jsonrpc: "2.0", id: "b", error: { code: -32601, message: "Method not found" } }]);
  const malformed = await handler(new Request("https://edge.invalid/functions/v1/api/mcp/" + token, { method: "POST", body: "{" }));
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, -32700);
  assert.equal((await rpc("tools/call", { name: "drop_database" })).body.error.code, -32602);
});

test("add_task parses natural language, creates the project and stores the task as the owner", async () => {
  const { calls, call } = await backend();
  const result = await call("add_task", { text: "내일 저녁 7시 운동 #건강 p1", notes: "준비물: 운동화" });
  assert.equal(result.isError, false);
  const created = calls.find((item) => item.path === "/rest/v1/tasks" && item.method === "POST")!.body!;
  assert.equal(created.title, "운동");
  assert.equal(created.priority, 1);
  assert.equal(created.project_id, projectId);
  assert.equal(created.notes, "준비물: 운동화");
  assert.equal(created.position, 1024);
  const due = Temporal.Instant.from(created.due_at as string).toZonedDateTimeISO("Asia/Seoul");
  assert.equal(due.toPlainTime().toString(), "19:00:00");
  assert.equal(due.toPlainDate().toString(), Temporal.Now.plainDateISO("Asia/Seoul").add({ days: 1 }).toString());
  assert.deepEqual(calls.find((item) => item.path === "/rest/v1/projects" && item.method === "POST")!.body, { name: "건강" });
  const added = JSON.parse(result.text).added;
  assert.deepEqual([added.title, added.priority, added.project, added.status], ["운동", "p1", "건강", "upcoming"]);

  const timed = await call("add_task", { text: "내일 오후 2시 1시간 30분 동안 디자인 리뷰 완료 후 2주마다" });
  assert.equal(timed.isError, false);
  const timedBody = calls.filter((item) => item.path === "/rest/v1/tasks" && item.method === "POST").at(-1)!.body!;
  assert.equal(timedBody.duration_minutes, 90);
  assert.equal(timedBody.recurrence_mode, "completion");
  assert.equal(timedBody.recurrence_rule, "FREQ=WEEKLY;INTERVAL=2");
});

test("add_task puts an undated task on today unless the user keeps undated tasks in the list", async () => {
  const today = Temporal.Now.plainDateISO("Asia/Seoul");
  const onToday = await backend();
  await onToday.call("add_task", { text: "우유 사기" });
  const created = onToday.calls.find((item) => item.path === "/rest/v1/tasks" && item.method === "POST")!.body!;
  assert.equal(created.all_day, true);
  assert.equal(Temporal.Instant.from(created.due_at as string).toZonedDateTimeISO("Asia/Seoul").toPlainDate().toString(), today.toString());
  // A subtask follows its parent, and the "none" setting keeps the old behaviour.
  await onToday.call("add_task", { text: "우유 2개", parent_task_id: taskId });
  assert.equal(onToday.calls.filter((item) => item.path === "/rest/v1/tasks" && item.method === "POST")[1].body!.due_at, undefined);
  const inList = await backend({ newTaskDate: "none" });
  await inList.call("add_task", { text: "우유 사기" });
  assert.equal(inList.calls.find((item) => item.path === "/rest/v1/tasks" && item.method === "POST")!.body!.due_at, undefined);
});

test("tool failures are returned to the assistant as readable errors", async () => {
  const { calls, call } = await backend({ tasks: [{ id: taskId, title: "보고서", timezone: "Asia/Seoul" }] });
  const conflict = await call("add_task", { text: "내일 모레 운동" });
  assert.deepEqual(conflict, { isError: true, text: "Use one due date per task" });
  assert.equal((await call("add_task", {})).isError, true);
  assert.equal((await call("update_task", { task_id: taskId })).text, "Nothing to change: pass at least one field besides task_id");
  assert.equal((await call("complete_task", { task_id: "not-an-id" })).text, "task_id must be an ID returned by a list tool");
  assert.equal((await call("update_task", { task_id: taskId, schedule: "언젠가 한가할 때" })).isError, true);
  assert.equal(calls.some((item) => item.method !== "GET"), false);
});

test("list_tasks filters by view and delete_task removes the named task", async () => {
  const day = (offset: number) => Temporal.Now.plainDateISO("Asia/Seoul").add({ days: offset })
    .toZonedDateTime({ timeZone: "Asia/Seoul", plainTime: "09:00" }).toInstant().toString();
  const base = { project_id: null, parent_task_id: null, notes: null, recurrence_rule: null, timezone: "Asia/Seoul", all_day: false, priority: 4 };
  const { calls, call } = await backend({ tasks: [
    { ...base, id: taskId, title: "어제 일", due_at: day(-1) }, { ...base, id: "t2", title: "오늘 일", due_at: day(0), priority: 1 },
    { ...base, id: "t3", title: "다음 주", due_at: day(7) }, { ...base, id: "t4", title: "언젠가", due_at: null },
  ] });
  const titles = async (view?: string) => JSON.parse((await call("list_tasks", view ? { view } : {})).text).tasks.map((task: { title: string }) => task.title);
  assert.deepEqual(await titles(), ["어제 일", "오늘 일"]);
  assert.deepEqual(await titles("upcoming"), ["다음 주"]);
  assert.deepEqual(await titles("all"), ["어제 일", "오늘 일", "다음 주", "언젠가"]);
  const listed = JSON.parse((await call("list_tasks", { view: "overdue" })).text);
  assert.deepEqual([listed.total, listed.tasks[0].status, listed.tasks[0].due.slice(11)], [1, "overdue", "09:00"]);

  assert.equal((await call("delete_task", { task_id: taskId })).isError, false);
  const removed = calls.find((item) => item.method === "DELETE")!;
  assert.deepEqual([removed.path, removed.query.get("id")], ["/rest/v1/tasks", "eq." + taskId]);
});

test("connections are created with a one-time URL, listed without secrets and capped", async () => {
  const stored: Array<Record<string, string>> = [];
  const handler = createHandler({ url: upstream, key: "anon-key", serviceKey: "service-key", fetch: async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/auth/v1/user") return Response.json({ id: defaultOwner });
    assert.equal(url.pathname, "/rest/v1/mcp_connections");
    if (init?.method === "POST") {
      assert.equal(url.searchParams.get("select"), "id,label,created_at,last_used_at");
      stored.push(JSON.parse(String(init.body)));
      return Response.json([{ id: "c" + stored.length, label: stored.at(-1)!.label ?? "AI", created_at: "2026-11-21T00:00:00+00:00", last_used_at: null }]);
    }
    assert.ok(!url.searchParams.get("select")!.includes("token_hash"));
    return Response.json(stored.map((_, index) => ({ id: "c" + index })));
  } });
  const request = (method: string, body?: object) => handler(new Request("https://edge.invalid/functions/v1/api/v1/mcp-connections", {
    method, headers: { Authorization: "Bearer session", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body && JSON.stringify(body),
  }));
  const created = await request("POST", { label: "Claude" });
  assert.equal(created.status, 201);
  const connection = await created.json();
  const secret = /^https:\/\/project\.supabase\.invalid\/functions\/v1\/api\/mcp\/([A-Za-z0-9_-]{43})$/.exec(connection.url)![1];
  assert.deepEqual(stored[0], { user_id: defaultOwner, token_hash: await hashToken(secret), label: "Claude" });
  assert.equal(JSON.stringify(connection).includes(stored[0].token_hash), false);
  for (let count = 1; count < 5; count++) assert.equal((await request("POST", {})).status, 201);
  assert.equal((await request("POST", {})).status, 409);
  assert.equal(new Set(stored.map((row) => row.token_hash)).size, 5);
  assert.equal((await request("POST", { label: "x", admin: true })).status, 400);
});

test("parallel requests share one owner session instead of cancelling each other's sign-in links", async () => {
  // An owner no earlier test has opened a session for, as after a cold start.
  const { call, links } = await backend({ owner: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
  // list_tasks reads four collections at once; it is the first call an assistant makes after a cold start.
  assert.equal((await call("list_tasks")).isError, false);
  assert.equal(links(), 1);
  assert.equal((await call("list_projects")).isError, false);
  assert.equal(links(), 1);
});

test("tool arguments cannot steer a request to another route", async () => {
  const { calls, call } = await backend();
  const habit = "44444444-4444-4444-8444-444444444444";
  for (const date of ["..", "../../../tasks/" + taskId, "2026-11-21/../..", "2026-1-1", 20261121]) {
    const result = await call("log_habit", { habit_id: habit, status: "clear", date });
    assert.deepEqual([result.isError, result.text], [true, "date must be YYYY-MM-DD"]);
  }
  assert.equal((await call("log_habit", { habit_id: habit, date: "2026-02-30" })).isError, true);
  assert.equal((await call("delete_task", { task_id: "../" + "a".repeat(33) })).isError, true);
  assert.deepEqual(calls.filter((item) => item.method !== "GET"), []);
});

test("null optional arguments count as omitted, and misuse is reported instead of guessed", async () => {
  const task = {
    id: taskId, title: "보고서", priority: 4, project_id: null, parent_task_id: null, notes: null, due_at: null, all_day: false,
    recurrence_rule: null, timezone: "Asia/Seoul", position: 1024,
  };
  const { calls, call } = await backend({ tasks: [task] });
  assert.equal((await call("add_task", { text: "우유 사기", notes: null, parent_task_id: null })).isError, false);
  assert.equal((await call("list_tasks", { view: null, project: null, limit: null })).isError, false);
  assert.match((await call("list_tasks", { view: "someday" })).text, /view must be/);
  assert.match((await call("update_task", { task_id: taskId, schedule: "내일 p1 #업무" })).text, /only dates, times and repeats/);
  assert.equal(calls.some((item) => item.path === "/rest/v1/projects" && item.method === "POST"), false);
});

test("requests that are not JSON-RPC get an error, not silence", async () => {
  const { handler } = await backend();
  const post = (body: unknown) => handler(new Request("https://edge.invalid/functions/v1/api/mcp/" + token, { method: "POST", body: JSON.stringify(body) }));
  for (const body of [[], Array(21).fill({ jsonrpc: "2.0", id: 1, method: "ping" })]) assert.equal((await post(body)).status, 400);
  for (const body of [{ jsonrpc: "2.0" }, 5, null, [1]]) {
    const response = await post(body);
    const payload = await response.json();
    assert.equal((Array.isArray(payload) ? payload[0] : payload).error.code, -32600);
  }
  assert.equal((await post({ jsonrpc: "2.0", id: 7, result: {} })).status, 202);
});

test("hosted projects hand out the short functions address, and both forms reach the endpoint", async () => {
  assert.equal(connectionUrl("https://abcdefghijklmnopqrst.supabase.co/", "T"), "https://abcdefghijklmnopqrst.functions.supabase.co/api/mcp/T");
  assert.equal(connectionUrl("http://127.0.0.1:54321", "T"), "http://127.0.0.1:54321/functions/v1/api/mcp/T");
  const { handler } = await backend();
  for (const prefix of ["https://ref.functions.supabase.co/api/mcp/", "https://ref.supabase.co/functions/v1/api/mcp/"]) {
    const response = await handler(new Request(prefix + token, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }));
    assert.equal(response.status, 200);
  }
});

test("moving a repeating task by schedule moves one occurrence and keeps the repeat and its time", async () => {
  const tomorrow = Temporal.Now.plainDateISO("Asia/Seoul").add({ days: 1 });
  const due = Temporal.Now.plainDateISO("Asia/Seoul").toZonedDateTime({ timeZone: "Asia/Seoul", plainTime: "19:00" }).toInstant().toString();
  const base = { id: taskId, title: "운동", priority: 4, project_id: null, parent_task_id: null, notes: null, completed_at: null,
    timezone: "Asia/Seoul", position: 1024, recurrence_rule: "FREQ=WEEKLY", recurrence_anchor_at: due, occurrence_at: null };
  const patches = (calls: Array<{ method: string; path: string; body?: Record<string, unknown> }>) =>
    calls.filter((item) => item.path === "/rest/v1/tasks" && item.method === "PATCH").map((item) => item.body);
  const timed = { ...base, due_at: due, all_day: false, recurrence_local_time: "19:00:00" };

  const keepTime = await backend({ tasks: [timed] });
  assert.equal((await keepTime.call("update_task", { task_id: taskId, schedule: "내일" })).isError, false);
  const at19 = tomorrow.toZonedDateTime({ timeZone: "Asia/Seoul", plainTime: "19:00" }).toInstant().toString();
  assert.deepEqual(patches(keepTime.calls), [{ due_at: at19, occurrence_at: due }]);

  const newTime = await backend({ tasks: [timed] });
  assert.equal((await newTime.call("update_task", { task_id: taskId, schedule: "내일 오후 3시", priority: 1 })).isError, false);
  const at15 = tomorrow.toZonedDateTime({ timeZone: "Asia/Seoul", plainTime: "15:00" }).toInstant().toString();
  assert.deepEqual(patches(newTime.calls), [{ due_at: at15, occurrence_at: due }, { priority: 1 }]);

  // A new repeat replaces the series, as before.
  const series = await backend({ tasks: [timed] });
  await series.call("update_task", { task_id: taskId, schedule: "매일 오전 8시" });
  const replaced = patches(series.calls)[0]!;
  assert.equal(replaced.recurrence_rule, "FREQ=DAILY");
  assert.equal(replaced.recurrence_local_time, "08:00:00");

  // An all-day series moves by date only.
  const allDay = await backend({ tasks: [{ ...timed, all_day: true, recurrence_local_time: null }] });
  assert.equal((await allDay.call("update_task", { task_id: taskId, schedule: "내일 오후 3시" })).isError, true);
  assert.deepEqual(patches(allDay.calls), []);

  // A one-off task still takes the whole schedule.
  const once = await backend({ tasks: [{ ...timed, recurrence_rule: null, recurrence_anchor_at: null, recurrence_local_time: null }] });
  await once.call("update_task", { task_id: taskId, schedule: "내일" });
  assert.deepEqual(patches(once.calls), [{ due_at: tomorrow.toZonedDateTime({ timeZone: "Asia/Seoul" }).toInstant().toString(),
    all_day: true, recurrence_rule: null, recurrence_mode: "schedule", recurrence_anchor_at: tomorrow.toZonedDateTime({ timeZone: "Asia/Seoul" }).toInstant().toString() }]);
});

test("log_habit without a count adds one to the day's total instead of resetting it", async () => {
  const habitId = "44444444-4444-4444-8444-444444444444";
  const today = Temporal.Now.plainDateISO("Asia/Seoul").toString();
  const habit = { id: habitId, name: "물", cadence: "daily", target_count: 8, timezone: "Asia/Seoul", archived_at: null };
  const sent = (calls: Array<{ method: string; path: string; body?: Record<string, unknown> }>) =>
    calls.filter((item) => item.path === "/rest/v1/habit_logs" && item.method === "POST").map((item) => item.body!.count);
  const logged = await backend({ habits: [habit], logs: [{ habit_id: habitId, log_date: today, status: "completed", count: 3 }] });
  assert.equal(JSON.parse((await logged.call("log_habit", { habit_id: habitId })).text).count, 4);
  assert.equal((await logged.call("log_habit", { habit_id: habitId, count: 2 })).isError, false);
  assert.deepEqual(sent(logged.calls), [4, 2]);
  const yesterday = Temporal.PlainDate.from(today).subtract({ days: 1 }).toString();
  const fresh = await backend({ habits: [habit], logs: [{ habit_id: habitId, log_date: yesterday, status: "completed", count: 5 }] });
  await fresh.call("log_habit", { habit_id: habitId });
  const full = await backend({ habits: [habit], logs: [{ habit_id: habitId, log_date: today, status: "completed", count: 100 }] });
  await full.call("log_habit", { habit_id: habitId });
  const skipped = await backend({ habits: [habit], logs: [{ habit_id: habitId, log_date: today, status: "skipped", count: 0 }] });
  await skipped.call("log_habit", { habit_id: habitId });
  assert.deepEqual([...sent(fresh.calls), ...sent(full.calls), ...sent(skipped.calls)], [1, 100, 1]);
});

test("a routine is stored as habits that say which kinds of day they belong to", async () => {
  const older = "44444444-4444-4444-8444-444444444444";
  const habit = { id: older, name: "명상", cadence: "daily", target_count: 1, timezone: "Asia/Seoul", archived_at: null };
  const { call, record } = await backend({ habits: [habit], records: { "dayframe-habit-meta-v1": { [older]: { emoji: "🧘", days: "rest" } } } });

  const added = JSON.parse((await call("add_habit", { name: "발성 연습", days: ["duty", "work"], time_of_day: "morning", minutes: 25 })).text).added;
  assert.deepEqual([added.days, added.time_of_day, added.minutes], [["work", "duty"], "morning", 25]);
  // Any day at work is what versions before 24시간 근무 called "work"; the other habit's own look is untouched.
  assert.deepEqual(record("dayframe-habit-meta-v1"), { revision: 4, payload: {
    [older]: { emoji: "🧘", days: "rest" }, [newHabitId]: { days: "work", timeOfDay: "morning", minutes: 25 },
  } });
  // New habits go last, after the ones already there, so the steps of a routine keep the order they were added in.
  assert.deepEqual(record("dayframe-habit-order-v1"), { revision: 1, payload: [older, newHabitId] });

  // A mix the old field cannot say keeps the exact set next to its nearest old answer.
  const mixed = JSON.parse((await call("update_habit", { habit_id: older, days: ["work", "rest"] })).text).updated;
  assert.deepEqual(mixed.days, ["work", "rest"]);
  assert.deepEqual((record("dayframe-habit-meta-v1")!.payload as Record<string, unknown>)[older], { emoji: "🧘", kinds: ["work", "rest"] });
  const single = await call("update_habit", { habit_id: older, days: ["duty"], time_of_day: "any" });
  assert.deepEqual(JSON.parse(single.text).updated.days, ["duty"]);
  assert.deepEqual((record("dayframe-habit-meta-v1")!.payload as Record<string, unknown>)[older], { emoji: "🧘", days: "work", kinds: ["duty"] });
  // All three kinds, or none, is every day.
  assert.equal(JSON.parse((await call("update_habit", { habit_id: older, days: ["work", "duty", "rest"] })).text).updated.days, "every day");
  assert.deepEqual((record("dayframe-habit-meta-v1")!.payload as Record<string, unknown>)[older], { emoji: "🧘" });

  // A bad value is refused before anything is created.
  const refused = await backend();
  assert.equal((await refused.call("add_habit", { name: "운동", days: ["holiday"] })).isError, true);
  assert.equal((await refused.call("update_habit", { habit_id: older })).isError, true);
  assert.equal(refused.calls.filter((item) => item.method !== "GET").length, 0);
});

test("a record the app saved in between is read again instead of overwritten", async () => {
  const { call, record } = await backend({ lostWrites: 2, records: { "dayframe-habit-order-v1": ["a"] } });
  assert.equal((await call("add_habit", { name: "안키", days: ["rest"] })).isError, false);
  assert.deepEqual(record("dayframe-habit-order-v1")!.payload, ["a", newHabitId]);
  assert.deepEqual(record("dayframe-habit-meta-v1")!.payload, { [newHabitId]: { days: "rest" } });
  const busy = await backend({ lostWrites: 9 });
  const failed = await busy.call("set_day_type", { type: "rest" });
  assert.deepEqual([failed.isError, /try again/.test(failed.text)], [true, true]);
});

test("the kind of day decides which habits show today", async () => {
  const today = Temporal.Now.plainDateISO("Asia/Seoul");
  const [dutyOnly, restOnly, daily] = ["44444444-4444-4444-8444-444444444441", "44444444-4444-4444-8444-444444444442", "44444444-4444-4444-8444-444444444443"];
  const habit = (id: string, name: string) => ({ id, name, cadence: "daily", target_count: 1, timezone: "Asia/Seoul", archived_at: null });
  const { call, record } = await backend({
    habits: [habit(daily, "아침 안키"), habit(restOnly, "빨래"), habit(dutyOnly, "명상")],
    records: {
      "dayframe-habit-meta-v1": { [dutyOnly]: { days: "work", kinds: ["duty"] }, [restOnly]: { days: "rest" } },
      "dayframe-habit-order-v1": [dutyOnly, daily],
      "dayframe-day-type-v1": { kinds: { "2020-01-01": "work" }, auto: ["x|2020-01-01"] },
    },
  });
  assert.equal(JSON.parse((await call("set_day_type", { type: "duty" })).text).date, today.toString());
  assert.deepEqual(record("dayframe-day-type-v1")!.payload,
    { kinds: { "2020-01-01": "work", [today.toString()]: "duty" }, auto: ["x|2020-01-01"] });
  const listed = JSON.parse((await call("list_habits")).text);
  assert.equal(listed.day_type, "duty");
  // In the user's own order, then the rest as the app lists them.
  assert.deepEqual(listed.habits.map((item: { name: string; shows_today: boolean; days: unknown }) => [item.name, item.shows_today, item.days]),
    [["명상", true, ["duty"]], ["아침 안키", true, "every day"], ["빨래", false, ["rest"]]]);

  // The day after a 24시간 근무 is a day off unless the user says otherwise.
  const tomorrow = today.add({ days: 1 }).toString();
  assert.equal((await call("set_day_type", { type: "holiday" })).isError, true);
  assert.equal((await call("set_day_type", { type: "rest", date: "2026-02-30" })).isError, true);
  await call("set_day_type", { type: "work", date: tomorrow });
  assert.equal((record("dayframe-day-type-v1")!.payload as { kinds: Record<string, string> }).kinds[tomorrow], "work");

  // Deleting a habit takes what the app remembered about it along.
  await call("remove_habit", { habit_id: restOnly, mode: "delete" });
  assert.deepEqual(Object.keys(record("dayframe-habit-meta-v1")!.payload as object), [dutyOnly]);
});
