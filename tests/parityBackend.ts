import assert from "node:assert/strict";
import { createHandler } from "../supabase/functions/api/handler.ts";
import { routinesKey, workoutBackupKey } from "../packages/shared/workout.ts";
import { hashToken } from "../supabase/functions/api/mcp.ts";

// A small stateful stand-in for Supabase, for tools that write several records or the account's settings. Unlike the
// one in mcp.test.ts it keeps what was written, lets a test act as a second device between two requests (`before`) and
// can drop the reply of a request that was applied (`lose`).
const upstream = "https://project.supabase.invalid";
const token = "B".repeat(43);
let owners = 0;

type Row = Record<string, unknown> & { id: string };
type Call = { method: string; path: string; query: URLSearchParams; body?: Record<string, any> };
export type Tables = Partial<Record<"tasks" | "habits" | "projects" | "sections" | "tags" | "task_tags" | "focus_sessions" | "task_completions", Row[]>>;

export async function parityBackend(options: { personal?: boolean; tables?: Tables; metadata?: Record<string, unknown> } = {}) {
  // Sessions are cached per owner inside the API module, so each test gets its own.
  const owner = "bbbbbbbb-bbbb-4bbb-8bbb-" + String(++owners).padStart(12, "0");
  const hash = await hashToken(token);
  const records = new Map<string, { revision: number; payload: any }>();
  const tables: Required<Tables> = { tasks: [], habits: [], projects: [], sections: [], tags: [], task_tags: [], focus_sessions: [], task_completions: [], ...options.tables };
  const metadata: Record<string, any> = { ...options.metadata };
  const profile = { id: owner, timezone: "Asia/Seoul", new_task_date: "today" };
  const calls: Call[] = [];
  const hooks: { before?(call: Call): void; lose?(call: Call): boolean; encode?(json: string): string } = {};

  const exchange = (changes: { key: string; revision: number; value: unknown }[]) => {
    for (const { key, revision, value } of changes) {
      if ((records.get(key)?.revision ?? 0) === revision) records.set(key, { revision: revision + 1, payload: structuredClone(value) });
    }
  };
  const answer = ({ method, path, query, body }: Call): Response => {
    if (path === "/auth/v1/user") {
      if (method === "PUT") Object.assign(metadata, body!.data);
      return Response.json({ id: owner, user_metadata: structuredClone(metadata) });
    }
    if (path === "/rest/v1/dayframe_account_records") {
      const filter = query.get("record_key")!;
      const keys = filter.startsWith("in.(") ? filter.slice(4, -1).split(",") : [filter.slice(3)];
      return Response.json(keys.filter(key => records.has(key)).map(record_key => ({ record_key, ...records.get(record_key) })));
    }
    if (path === "/rest/v1/rpc/dayframe_exchange_records") {
      exchange(body!.changes);
      const rows = [...records].map(([record_key, row]) => ({ record_key, ...row })).sort((a, b) => a.record_key < b.record_key ? -1 : 1);
      // The phone names what it knows. The connector asks for the one record it wrote.
      if (!query.has("record_key")) return Response.json(rows.filter(row => row.revision !== (body!.known[row.record_key] ?? 0)).slice(0, 48));
      assert.equal(body!.changes.length, 1);
      assert.equal(query.get("record_key"), "eq." + body!.changes[0].key);
      return Response.json(rows.filter(row => row.record_key === body!.changes[0].key));
    }
    // As in migrations/20261219000000_save_workout_routines.sql: the page and its backup together, or neither.
    if (path === "/rest/v1/rpc/dayframe_save_workout_routines") {
      const { expected, page } = body!, current = records.get(routinesKey);
      if (expected !== (current?.revision ?? 0)) return Response.json({ code: "PT409", message: "Workout routines changed" }, { status: 409 });
      exchange([{ key: routinesKey, revision: expected, value: page },
        { key: workoutBackupKey, revision: records.get(workoutBackupKey)?.revision ?? 0,
          value: { version: 1, revision: expected, previous: current?.payload ?? { version: 1, rows: [] } } }]);
      return Response.json(expected + 1);
    }
    if (path === "/rest/v1/rpc/dayframe_save_day_types") {
      const updates = body!.updates as { key: string; revision: number; value: unknown }[];
      if (updates.some(u => (records.get(u.key)?.revision ?? 0) !== u.revision)) return Response.json({ code: "PT409" }, { status: 409 });
      for (const u of updates) records.set(u.key, { revision: u.revision + 1, payload: structuredClone(u.value) });
      return Response.json(true);
    }
    if (path === "/rest/v1/rpc/create_tasks_with_kind") {
      const rows = body!.p_tasks as Row[];
      tables.tasks.push(...structuredClone(rows));
      return Response.json(rows);
    }
    // As in migrations/20261128000100_complete_task_completed_at.sql, without the rules on the next date.
    if (path === "/rest/v1/rpc/complete_task") {
      const { p_task, p_request, p_revision, p_next_due } = body!;
      const previous = tables.task_completions.find(row => row.request_id === p_request);
      if (previous) return Response.json(previous.result);
      const row = tables.tasks.find(item => item.id === p_task);
      if (!row) return Response.json({ code: "PT404" }, { status: 404 });
      if (row.updated_at !== p_revision || row.completed_at) return Response.json({ code: "PT409" }, { status: 409 });
      const occurrence_due_at = row.due_at, completed_at = new Date().toISOString();
      Object.assign(row, p_next_due ? { due_at: p_next_due } : { completed_at },
        { updated_at: new Date(Date.parse(String(row.updated_at)) + 1000).toISOString() });
      const result = structuredClone({ task: row, completed_at, occurrence_due_at });
      tables.task_completions.push({ id: p_request, request_id: p_request, task_id: p_task, result });
      return Response.json(result);
    }
    if (path === "/rest/v1/rpc/habit_stats") return Response.json([{ current_period_count: 0, current_streak: 0, longest_streak: 0 }]);
    if (path === "/rest/v1/users") {
      if (method === "PATCH") Object.assign(profile, body);
      return Response.json([profile]);
    }
    const name = path.split("/").at(-1) === "tasks_with_kind" ? "tasks" : path.split("/").at(-1) as keyof Tables;
    const table = tables[name];
    if (!table) return Response.json([]);
    const matches = (row: Row) => [...query].every(([key, value]) => {
      if (value.startsWith("eq.")) return String(row[key]) === value.slice(3);
      if (value.startsWith("neq.")) return String(row[key]) !== value.slice(4);
      if (value === "not.is.null") return row[key] != null;
      return value !== "is.null" || row[key] == null;
    });
    const found = table.filter(matches);
    if (method === "DELETE") tables[name] = table.filter(row => !found.includes(row));
    if (method === "POST") {
      const row = { id: crypto.randomUUID(), ...structuredClone(body) };
      table.push(row);
      return Response.json([row]);
    }
    if (method === "PATCH") for (const row of found) {
      Object.assign(row, body);
      // As the trigger on tasks does, whatever the write changed.
      if (name === "tasks" && row.updated_at) row.updated_at = new Date(Date.parse(String(row.updated_at)) + 1).toISOString();
    }
    const offset = Number(query.get("offset")), limit = Number(query.get("limit")) || Infinity;
    return Response.json(structuredClone(method === "GET" ? found.slice(offset, offset + limit) : found));
  };

  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const bearer = (new Headers(init?.headers).get("Authorization") ?? "").replace("Bearer ", "");
    const call: Call = { method: init?.method ?? "GET", path: url.pathname, query: url.searchParams,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) };
    if (bearer === "service-key" || call.path === "/auth/v1/verify") {
      if (call.path.endsWith("mcp_connections")) return Response.json(
        call.method === "GET" && call.query.get("token_hash") === "eq." + hash ? [{ id: "c", user_id: owner, personal_records: options.personal ?? true }] : []);
      if (call.path.endsWith("generate_link")) return Response.json({ hashed_token: "h", verification_type: "magiclink" });
      if (call.path === "/auth/v1/verify") return Response.json({ access_token: "session", expires_in: 3600 });
      return Response.json({ email: "me@example.com" });
    }
    assert.equal(bearer, "session");
    hooks.before?.(call);
    calls.push(call);
    const response = answer(call);
    return hooks.lose?.(call) ? Response.json({}, { status: 503 }) : response;
  };
  const handler = createHandler({ url: upstream, key: "anon", serviceKey: "service-key", fetch: fetcher });
  const call = async (name: string, args: object = {}) => {
    const response = await handler(new Request("https://edge.invalid/functions/v1/api/mcp/" + token, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: (hooks.encode ?? String)(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })),
    }));
    const { result } = await response.json();
    const text = result.content[0].text as string;
    return { isError: result.isError === true, text, value: result.isError ? undefined : JSON.parse(text) };
  };
  const ok = async (name: string, args: object = {}) => {
    const { isError, text, value } = await call(name, args);
    assert.ok(!isError, text);
    return value;
  };
  const refused = async (name: string, args: object = {}) => {
    const { isError, text } = await call(name, args);
    assert.ok(isError, "expected a refusal: " + text);
    return text;
  };
  const writes = () => calls.filter(c => c.path.includes("/rpc/") || (c.method !== "GET" && !c.path.includes("/rpc/")));
  return { call, ok, refused, records, tables, metadata, calls, writes, hooks, owner, fetch: fetcher };
}
