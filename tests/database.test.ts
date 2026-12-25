import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { isHiddenTag, CHECK_ONLY_TAG } from "../packages/shared/taskKind.ts";
import { readingKey, readReading } from "../packages/shared/reading.ts";
import { book, mark, plan } from "./readingFixtures.ts";

const db = new PGlite();
const alice = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const bob = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const project = "11111111-1111-4111-8111-111111111111";
const section = "22222222-2222-4222-8222-222222222222";
const task = "33333333-3333-4333-8333-333333333333";
const child = "44444444-4444-4444-8444-444444444444";
const habit = "55555555-5555-4555-8555-555555555555";
const weekHabit = "56555555-5555-4555-8555-555555555555";
const tag = "66666666-6666-4666-8666-666666666666";
const completeId = "77777777-7777-4777-8777-777777777777";
const recurring = "88888888-8888-4888-8888-888888888888";
const otherProject = "99999999-9999-4999-8999-999999999999";

async function as(role: "authenticated" | "anon" | "service_role", user = "") {
  await db.exec("reset role; set role " + role);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
}
async function count(table: string): Promise<number> {
  return (await db.query<{ count: number }>("select count(*)::integer from public." + table)).rows[0].count;
}
before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create schema storage;
    create table storage.buckets(id text primary key, name text not null, public boolean not null default false);
  `);
  // Every migration, in the order Supabase applies them.
  const migrations = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = await readFile(new URL(file, migrations), "utf8");
    await db.exec(sql);
    if (file >= "20261219010000" && file < "20261219040000") await db.exec(sql);
  }
  await db.query("insert into auth.users values ($1), ($2)", [alice, bob]);
});
after(() => db.close());

test("owner CRUD, nested tree, profile privacy and cross-owner constraints", async () => {
  await as("authenticated", alice);
  assert.equal(await count("users"), 1);
  await db.query("insert into projects(id,name) values ($1,'Work'),($2,'Second')", [project, otherProject]);
  await db.query("insert into sections(id,project_id,name) values ($1,$2,'Build')", [section, project]);
  await assert.rejects(db.query("insert into tasks(project_id,section_id,title) values ($1,$2,'bad')", [otherProject, section]),
    { code: "23503" });
  await db.query("insert into tasks(id,project_id,section_id,title) values ($1,$2,$3,'Goal')", [task, project, section]);
  await db.query("insert into tasks(id,parent_task_id,title) values ($1,$2,'Child')", [child, task]);
  await db.query("insert into tasks(parent_task_id,title) values ($1,'Grandchild')", [child]);
  assert.equal(await count("subtasks"), 2);
  await assert.rejects(db.query("update tasks set parent_task_id=$1 where id=$2", [child, task]), { code: "23514" });
  await db.query("insert into tags(id,name) values ($1,'Test')", [tag]);
  await db.query("insert into task_tags(task_id,tag_id) values ($1,$2)", [task, tag]);
  await db.query("insert into focus_sessions(task_id) values ($1)", [task]);

  await as("authenticated", bob);
  for (const table of ["projects", "sections", "tasks", "subtasks", "tags", "task_tags", "focus_sessions"]) {
    assert.equal(await count(table), 0, table);
  }
  assert.equal(await count("users"), 1);
  await assert.rejects(db.query("insert into tasks(user_id,title) values ($1,'Spoof')", [alice]), { code: "42501" });
  for (const query of [
    "insert into tasks(project_id,title) values ($1,'Foreign')",
    "insert into sections(project_id,name) values ($1,'Foreign')",
  ]) await assert.rejects(db.query(query, [project]), { code: "23503" });
  await assert.rejects(db.query("insert into tasks(parent_task_id,title) values ($1,'Foreign')", [task]), { code: "23503" });
  await assert.rejects(db.query("insert into task_tags(task_id,tag_id) values ($1,$2)", [task, tag]), { code: "23503" });
  await assert.rejects(db.query("insert into focus_sessions(task_id) values ($1)", [task]), { code: "23503" });
  await assert.rejects(db.query("select complete_task($1,$2,now())", [task, completeId]), { code: "PT404" });
  assert.equal((await db.query("delete from tasks where id=$1 returning id", [task])).rows.length, 0);
  await assert.rejects(db.query("insert into project_members(project_owner_id,project_id,user_id,role) values ($1,$2,$3,'editor')", [alice, project, bob]),
    { code: "42501" });
});

test("task completion is atomic, skips repeats on retry and uses optimistic revisions", async () => {
  await as("authenticated", alice);
  await db.query("insert into tasks(id,title,due_at,recurrence_rule) values ($1,'Daily','2001-01-01T10:00Z','FREQ=DAILY')", [recurring]);
  const anchor = "2001-01-01 10:00:00+00";
  const revision = (await db.query<{ rev: string }>("select updated_at::text as rev from tasks where id=$1", [recurring])).rows[0].rev;
  const first = await db.query("select complete_task($1,$2,$3,'2099-12-31T10:00Z') as result", [recurring, completeId, revision]);
  const retry = await db.query("select complete_task($1,$2,$3,null) as result", [recurring, completeId, revision]);
  assert.deepEqual(retry.rows, first.rows);
  assert.equal(await count("task_completions"), 1);
  const current = await db.query("select recurrence_anchor_at::text,due_at::text,completed_at from tasks where id=$1", [recurring]);
  assert.deepEqual(current.rows, [{ recurrence_anchor_at: anchor, due_at: "2099-12-31 10:00:00+00", completed_at: null }]);
  await assert.rejects(db.query("select complete_task($1,gen_random_uuid(),$2,'2100-01-01T10:00Z')", [recurring, revision]), { code: "PT409" });
  await assert.rejects(db.query("select complete_task($1,$2,$3)", [task, completeId, revision]), { code: "23505" });
  await assert.rejects(db.query("delete from task_completions"), { code: "42501" });
});

test("new tasks land on today by default, and the owner can keep them undated instead", async () => {
  await as("authenticated", alice);
  const setting = async () => (await db.query<{ value: string }>("select new_task_date as value from users")).rows;
  assert.deepEqual(await setting(), [{ value: "today" }]);
  await db.query("update users set new_task_date='none'");
  assert.deepEqual(await setting(), [{ value: "none" }]);
  await assert.rejects(db.query("update users set new_task_date='tomorrow'"), { code: "23514" });
  await db.query("update users set new_task_date='today'");
});

test("a moved occurrence remembers its slot until it is completed or the series changes", async () => {
  await as("authenticated", alice);
  await db.query("insert into tasks(title,due_at,recurrence_rule) values ('Weekly','2099-01-07T10:00Z','FREQ=WEEKLY')");
  const slot = async () => (await db.query<{ slot: string | null }>("select occurrence_at::text as slot from tasks where title='Weekly'")).rows[0].slot;
  // A one-time move keeps the anchor, so the slot it came from is kept as sent.
  await db.query("update tasks set due_at='2099-01-05T10:00Z', occurrence_at='2099-01-07T10:00Z' where title='Weekly'");
  assert.equal(await slot(), "2099-01-07 10:00:00+00");
  const { id, rev } = (await db.query<{ id: string; rev: string }>("select id, updated_at::text as rev from tasks where title='Weekly'")).rows[0];
  await db.query("select complete_task($1,gen_random_uuid(),$2,'2099-01-14T10:00Z')", [id, rev]);
  assert.equal(await slot(), null);
  await db.query("update tasks set due_at='2099-01-12T10:00Z', occurrence_at='2099-01-14T10:00Z' where title='Weekly'");
  // Editing the schedule itself re-anchors the series, which forgets the slot.
  await db.query("update tasks set due_at='2099-01-20T10:00Z', recurrence_anchor_at='2099-01-20T10:00Z' where title='Weekly'");
  assert.equal(await slot(), null);
  await db.query("update tasks set due_at='2099-01-19T10:00Z', occurrence_at='2099-01-20T10:00Z' where title='Weekly'");
  await db.query("update tasks set recurrence_rule=null where title='Weekly'");
  assert.equal(await slot(), null);
  await db.query("delete from tasks where title='Weekly'");
});

test("bulk rescheduling is owner-only, uses local dates, and retains anchor/time", async () => {
  await as("authenticated", bob);
  await db.query("insert into tasks(title,due_at) values ('Bob','2001-01-01T10:00Z')");
  await as("authenticated", alice);
  await db.query("insert into tasks(title,due_at,timezone,recurrence_rule) values ('Move','2001-01-01T10:00Z','Asia/Seoul','FREQ=DAILY')");
  assert.deepEqual((await db.query("select reschedule_overdue() as result")).rows, [{ result: { count: 1 } }]);
  assert.deepEqual((await db.query("select reschedule_overdue() as result")).rows, [{ result: { count: 0 } }]);
  const moved = await db.query(`select (due_at at time zone timezone)::date = (now() at time zone timezone)::date as today,
    (due_at at time zone timezone)::time::text as time, recurrence_anchor_at::text from tasks where title='Move'`);
  assert.deepEqual(moved.rows, [{ today: true, time: "19:00:00", recurrence_anchor_at: "2001-01-01 10:00:00+00" }]);
  await as("authenticated", bob);
  assert.deepEqual((await db.query("select due_at::text from tasks")).rows, [{ due_at: "2001-01-01 10:00:00+00" }]);
});

test("calendar repeat rules persist and a one-time move keeps the series anchor and time", async () => {
  await as("authenticated", alice);
  await db.query("insert into tasks(title,due_at,timezone,recurrence_rule) values ('Month end','2099-01-31T10:00Z','Asia/Seoul','FREQ=MONTHLY;BYMONTHDAY=-1')");
  await db.query("insert into tasks(title,due_at,recurrence_rule) values ('Annual','2099-01-31T10:00Z','FREQ=YEARLY;INTERVAL=2')");
  const moved = await db.query("update tasks set due_at='2099-02-01T10:00Z' where title='Month end' " +
    "returning due_at::text,recurrence_anchor_at::text,recurrence_local_time::text");
  assert.deepEqual(moved.rows, [{
    due_at: "2099-02-01 10:00:00+00", recurrence_anchor_at: "2099-01-31 10:00:00+00", recurrence_local_time: "19:00:00",
  }]);
  for (const rule of ["FREQ=YEARLY;BYDAY=MO", "FREQ=WEEKLY;BYMONTHDAY=-1", "FREQ=MONTHLY;INTERVAL=53"]) {
    await assert.rejects(db.query("update tasks set recurrence_rule=$1 where title='Month end'", [rule]), { code: "23514" });
  }
});

test("daily and weekly stats, freeze/skip, upsert and ownership of logs", async () => {
  await as("authenticated", alice);
  await db.query("insert into habits(id,name,cadence,target_count,timezone,start_date) values ($1,'Study','daily',2,'UTC','2020-01-01'),($2,'Train','weekly',3,'UTC','2020-01-01')",
    [habit, weekHabit]);
  await db.query(`insert into habit_logs(habit_id,log_date,status,count) values
    ($1,'2020-01-01','completed',2),($1,'2020-01-02','frozen',0),($1,'2020-01-03','completed',2),
    ($1,'2020-01-04','skipped',0),($1,'2020-01-05','completed',2),
    ($2,'2020-01-01','completed',1),($2,'2020-01-05','completed',2),($2,'2020-01-08','completed',1)
  `, [habit, weekHabit]);
  const daily = (await db.query<{ stats: unknown }>("select to_jsonb(s) as stats from habit_stats($1,'2020-01-05') s", [habit])).rows[0].stats;
  assert.deepEqual(daily, {
    as_of: "2020-01-05", current_streak: 1, longest_streak: 2, completed_periods: 3,
    evaluated_periods: 3, completion_rate: 1, current_period_count: 2,
  });
  const weekly = (await db.query<{ stats: unknown }>("select to_jsonb(s) as stats from habit_stats($1,'2020-01-08') s", [weekHabit])).rows[0].stats;
  assert.deepEqual(weekly, {
    as_of: "2020-01-08", current_streak: 1, longest_streak: 1, completed_periods: 1,
    evaluated_periods: 1, completion_rate: 1, current_period_count: 1,
  });
  await db.query(`insert into habit_logs(habit_id,log_date,status,count) values ($1,'2020-01-05','completed',2)
    on conflict (user_id,habit_id,log_date) do update set status=excluded.status,count=excluded.count`, [habit]);
  assert.equal(await count("habit_logs"), 8);
  await assert.rejects(db.query("insert into habit_logs(habit_id,log_date,status,count) values ($1,'2099-01-01','frozen',0)", [habit]), { code: "23514" });
  await assert.rejects(db.query("update habits set target_count=3 where id=$1", [habit]), { code: "23514" });
  await as("authenticated", bob);
  assert.equal(await count("habit_logs"), 0);
  await assert.rejects(db.query("select * from habit_stats($1)", [habit]), { code: "PT404" });
  await assert.rejects(db.query("insert into habit_logs(habit_id,log_date,status,count) values ($1,'2020-02-01','frozen',0)", [habit]), { code: "23503" });
});

test("focus running constraint, distinct users, and links survive deletion", async () => {
  await as("authenticated", alice);
  await assert.rejects(db.query("insert into focus_sessions default values"), { code: "23505" });
  await db.query("update focus_sessions set status='completed',ended_at=now()", []);
  await db.query("delete from sections where id=$1", [section]);
  assert.deepEqual((await db.query("select project_id,section_id from tasks where id=$1", [task])).rows,
    [{ project_id: project, section_id: null }]);
  await db.query("delete from tasks where id=$1", [task]);
  assert.equal(await count("subtasks"), 0);
  assert.deepEqual((await db.query("select task_id from focus_sessions")).rows, [{ task_id: null }]);
  await db.query("insert into focus_sessions default values");
  await as("authenticated", bob);
  await db.query("insert into focus_sessions default values");
  assert.equal(await count("focus_sessions"), 1);
});

test("release metadata exposes only published rows and prevents user writes", async () => {
  await as("service_role");
  await db.exec(`insert into app_releases(version_code,latest_version,min_supported_version,apk_download_url,published_at) values
    (1,'1.1.0','1.0.0','https://github.com/a/b/releases/download/v1.1.0/dayframe.apk',now()),
    (2,'1.2.0','1.0.0','https://github.com/a/b/releases/download/v1.2.0/dayframe.apk',null),
    (3,'1.3.0','1.0.0','https://github.com/a/b/releases/download/v1.3.0/dayframe.apk',now()+interval '1 day')`);
  await as("anon");
  assert.equal(await count("app_releases"), 1);
  await assert.rejects(db.query("select * from tasks"), { code: "42501" });
  await as("authenticated", alice);
  await assert.rejects(db.query("update app_releases set published_at=now()"), { code: "42501" });
});

test("over-the-air updates are readable and writable only by the service role, and stay consistent", async () => {
  const id = "0f8b7c1e-8d0a-4c55-9a43-5a3c2d1e0b9f";
  const manifest = (fields: object) => JSON.stringify({ id, createdAt: "2026-11-24T03:00:00.000Z", runtimeVersion: "abc123",
    launchAsset: {}, assets: [], metadata: {}, extra: {}, ...fields });
  const insert = "insert into app_updates(id, platform, runtime_version, manifest, signature, message) values ($1, 'android', 'abc123', $2, $3, $4)";
  for (const role of ["anon", "authenticated"] as const) {
    await as(role, alice);
    await assert.rejects(db.query("select id from app_updates"), { code: "42501" });
    await assert.rejects(db.query(insert, [id, manifest({}), null, ""]), { code: "42501" });
  }
  await as("service_role");
  // The stored manifest must describe the row it sits in.
  await assert.rejects(db.query(insert, [id, manifest({ id: "11111111-1111-4111-8111-111111111111" }), null, ""]), { code: "23514" });
  await assert.rejects(db.query(insert, [id, manifest({ runtimeVersion: "other" }), null, ""]), { code: "23514" });
  await assert.rejects(db.query(insert, [id, manifest({}), "sig\r\ninjected", ""]), { code: "23514" });
  await assert.rejects(db.query(insert, [id, "not json", null, ""]), { code: "22P02" });
  const signature = 'sig="abc=", keyid="dayframe-0123456789ab", alg="rsa-v1_5-sha256"';
  await db.query(insert, [id, manifest({}), signature, "빠른 추가 개선"]);
  const row = (await db.query<{ manifest: string; signature: string }>("select manifest, signature from app_updates")).rows[0];
  assert.equal(row.manifest, manifest({}), "manifest bytes are kept exactly as signed");
  assert.equal(row.signature, signature);
  await assert.rejects(db.query("update app_updates set message = 'x'"), { code: "42501" });
  await db.exec("reset role");
  assert.deepEqual((await db.query("select id, public from storage.buckets")).rows, [{ id: "app-updates", public: true }]);
});

test("AI connection tokens are write-only for their owner and readable only by the service role", async () => {
  const hash = "ab".repeat(32);
  await as("authenticated", alice);
  await db.query("insert into mcp_connections(user_id, label, token_hash) values ($1, 'Claude', $2)", [alice, hash]);
  const visible = await db.query<{ label: string }>("select id, label, created_at, last_used_at from mcp_connections");
  assert.deepEqual(visible.rows.map((row) => row.label), ["Claude"]);
  const id = (visible.rows[0] as { id?: string }).id;
  const grant = (enabled?: boolean) => db.query("select dayframe_personal_access($1,$2) as enabled", [id, enabled ?? null]);
  assert.deepEqual((await grant()).rows, [{ enabled: false }]);
  assert.deepEqual((await grant(true)).rows, [{ enabled: true }]);
  assert.deepEqual((await grant(false)).rows, [{ enabled: false }]);
  await assert.rejects(db.query("select token_hash from mcp_connections"), { code: "42501" });
  await assert.rejects(db.query("update mcp_connections set label = 'x'"), { code: "42501" });
  await assert.rejects(db.query("insert into mcp_connections(user_id, token_hash) values ($1, $2)", [bob, "cd".repeat(32)]), { code: "42501" });
  await assert.rejects(db.query("insert into mcp_connections(user_id, token_hash) values ($1, 'short')", [alice]), { code: "23514" });

  await as("authenticated", bob);
  await assert.rejects(grant(true), { code: "P0002" });
  assert.equal((await db.query("select id from mcp_connections")).rows.length, 0);
  assert.equal((await db.query("delete from mcp_connections returning id")).rows.length, 0);
  await as("anon");
  await assert.rejects(db.query("select id from mcp_connections"), { code: "42501" });

  await as("service_role");
  const found = await db.query<{ user_id: string }>("select id, user_id from mcp_connections where token_hash = $1", [hash]);
  assert.equal(found.rows[0].user_id, alice);
  await db.query("update mcp_connections set last_used_at = now() where token_hash = $1", [hash]);
  await as("authenticated", alice);
  assert.equal((await db.query("delete from mcp_connections returning id")).rows.length, 1);
});

test("duration_minutes and completion-based recurrence constraints, subtasks view, and early completion", async () => {
  await as("authenticated", alice);
  const compId = "12121212-1212-4121-8121-121212121212";
  const compReq = "34343434-3434-4343-8343-343434343434";
  // Insert task due far in the future with completion-based recurrence and 45m duration.
  await db.query(
    "insert into tasks(id,title,due_at,recurrence_rule,recurrence_mode,duration_minutes) values ($1,'Filter','2099-05-01T10:00Z','FREQ=DAILY;INTERVAL=3','completion',45)",
    [compId],
  );
  // Early completion: next occurrence is 3 days from now (well before 2099-05-01), allowed in completion mode!
  const rev = (await db.query<{ rev: string }>("select updated_at::text as rev from tasks where id=$1", [compId])).rows[0].rev;
  const earlyNext = new Date(Date.now() + 3 * 86_400_000).toISOString();
  await db.query("select complete_task($1,$2,$3,$4)", [compId, compReq, rev, earlyNext]);
  const after = await db.query<{ same_anchor: boolean; duration_minutes: number; recurrence_mode: string }>(
    "select due_at = recurrence_anchor_at as same_anchor, duration_minutes, recurrence_mode from tasks where id=$1",
    [compId],
  );
  assert.deepEqual(after.rows, [{ same_anchor: true, duration_minutes: 45, recurrence_mode: "completion" }]);

  // Clearing recurrence_rule automatically resets recurrence_mode back to 'schedule'.
  const cleared = await db.query<{ recurrence_mode: string }>(
    "update tasks set recurrence_rule=null where id=$1 returning recurrence_mode",
    [compId],
  );
  assert.deepEqual(cleared.rows, [{ recurrence_mode: "schedule" }]);

  // Duration bounds (1..1440) and subtasks view exposes new columns.
  await assert.rejects(db.query("update tasks set duration_minutes=0 where id=$1", [compId]), { code: "23514" });
  await assert.rejects(db.query("update tasks set duration_minutes=1441 where id=$1", [compId]), { code: "23514" });
  await db.query("insert into tasks(parent_task_id,title,duration_minutes) values ($1,'Sub',15)", [compId]);
  const sub = await db.query<{ duration_minutes: number; recurrence_mode: string }>(
    "select duration_minutes, recurrence_mode from subtasks where parent_task_id=$1",
    [compId],
  );
  assert.deepEqual(sub.rows, [{ duration_minutes: 15, recurrence_mode: "schedule" }]);
});

test("an archived habit can be restored, but its archive date cannot be rewritten", async () => {
  await as("authenticated", alice);
  const restored = "57555555-5555-4555-8555-555555555555";
  await db.query("insert into habits(id,name,cadence,timezone,start_date) values ($1,'Read','daily','UTC','2020-01-01')", [restored]);
  const archivedAt = async () => (await db.query<{ at: string | null }>("select archived_at::text as at from habits where id=$1", [restored])).rows[0].at;
  // The client's archive time is replaced by the server's.
  await db.query("update habits set archived_at='2000-01-01T00:00Z' where id=$1", [restored]);
  const first = await archivedAt();
  assert.notEqual(first, null);
  assert.notEqual(first, "2000-01-01 00:00:00+00");
  await assert.rejects(db.query("update habits set archived_at='2001-01-01T00:00Z' where id=$1", [restored]), { code: "23514" });
  // Renaming while archived keeps the date.
  await db.query("update habits set name='Reading' where id=$1", [restored]);
  assert.equal(await archivedAt(), first);
  await db.query("update habits set archived_at=null where id=$1", [restored]);
  assert.equal(await archivedAt(), null);
  await db.query("insert into habit_logs(habit_id,log_date,status,count) values ($1,(now() at time zone 'UTC')::date,'completed',1)", [restored]);
  await db.query("update habits set archived_at=now() where id=$1", [restored]);
  assert.notEqual(await archivedAt(), null);
  await assert.rejects(db.query("update habits set start_date='2020-01-02' where id=$1", [restored]), { code: "23514" });
});

test("an offline completion keeps its own time, kept between 30 days ago and now", async () => {
  await as("authenticated", alice);
  const completedAt = async (id: string, request: string, at: string | null) => {
    const rev = (await db.query<{ rev: string }>("select updated_at::text as rev from tasks where id=$1", [id])).rows[0].rev;
    const result = (await db.query<{ result: { completed_at: string } }>(
      "select complete_task($1,$2,$3,null,$4) as result", [id, request, rev, at])).rows[0].result;
    const stored = (await db.query<{ task: string; log: string }>(`select t.completed_at = $3::timestamptz as task,
      c.completed_at = $3::timestamptz as log from tasks t join task_completions c on c.task_id = t.id
      where t.id = $1 and c.request_id = $2`, [id, request, result.completed_at])).rows[0];
    assert.deepEqual(stored, { task: true, log: true });
    await db.query("update tasks set completed_at=null where id=$1", [id]);
    return Date.parse(result.completed_at);
  };
  const id = (await db.query<{ id: string }>("insert into tasks(title) values ('Offline') returning id")).rows[0].id;
  const hourAgo = Date.now() - 3_600_000;
  assert.equal(await completedAt(id, "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1", new Date(hourAgo).toISOString()), hourAgo);
  const future = await completedAt(id, "a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2", "2999-01-01T00:00Z");
  assert.ok(Math.abs(future - Date.now()) < 60_000, "a future time is kept at now");
  const old = await completedAt(id, "a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3", "2000-01-01T00:00Z");
  assert.ok(Math.abs(old - (Date.now() - 30 * 86_400_000)) < 60_000, "an older time is kept at 30 days ago");
  const now = await completedAt(id, "a4a4a4a4-a4a4-4a4a-8a4a-a4a4a4a4a4a4", null);
  assert.ok(Math.abs(now - Date.now()) < 60_000);
  // Old four-argument callers still resolve to the one function.
  assert.deepEqual((await db.query("select count(*)::int as n from pg_proc where proname='complete_task'")).rows, [{ n: 1 }]);
  // A completion-based repeat completed offline may come due again before now, but not before its completion.
  await db.query("update tasks set due_at=now(), recurrence_rule='FREQ=DAILY', recurrence_mode='completion' where id=$1", [id]);
  const rev = (await db.query<{ rev: string }>("select updated_at::text as rev from tasks where id=$1", [id])).rows[0].rev;
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  await assert.rejects(db.query("select complete_task($1,gen_random_uuid(),$2,$3,$4)",
    [id, rev, new Date(twoDaysAgo.getTime() - 60_000).toISOString(), twoDaysAgo.toISOString()]), { code: "23514" });
  await db.query("select complete_task($1,gen_random_uuid(),$2,$3,$4)",
    [id, rev, new Date(twoDaysAgo.getTime() + 86_400_000).toISOString(), twoDaysAgo.toISOString()]);
});

test("the record exchange takes schedule feedback far longer than one device part, whole", async () => {
  const key = "dayframe-schedule-feedback-v1/2026-12-23";
  const value = { content: "길게 쓴 글 🌙 ".repeat(100_000), otherTexts: Array.from({ length: 200 }, (_, i) => i + "글".repeat(500)) };
  await db.exec("begin");
  try {
    await as("authenticated", alice);
    const { rows } = await db.query<{ revision: number; payload: unknown }>(
      "select revision::integer, payload from dayframe_exchange_records('{}', $1) where record_key = $2",
      [JSON.stringify([{ key, revision: 0, value }]), key]);
    assert.deepEqual(rows, [{ revision: 1, payload: value }]);
  } finally {
    await db.exec("rollback");
  }
});

test("reading books and goals round-trip through the unmodified owner-only account exchange", async () => {
  const first = book(), goal = plan(3), logged = mark(first, "2028-04-02", 19);
  const key = readingKey(first);
  const exchange = async (changes: object[], known = {}) => (await db.query<{
    record_key: string; revision: number; payload: unknown;
  }>("select record_key, revision::integer, payload from dayframe_exchange_records($1, $2) order by record_key",
    [JSON.stringify(known), JSON.stringify(changes)])).rows;
  await db.exec("begin");
  try {
    await as("authenticated", alice);
    const saved = await exchange([first, goal].map(value => ({ key: readingKey(value), revision: 0, value })));
    assert.deepEqual(saved.map(r => readReading(r.record_key, r.payload)), [first, goal]);
    const known = Object.fromEntries(saved.map(r => [r.record_key, r.revision]));
    const changed = await exchange([{ key, revision: 1, value: logged }], known);
    assert.deepEqual(changed, [{ record_key: key, revision: 2, payload: logged }]);
    assert.deepEqual(await exchange([{ key, revision: 1, value: first }], known), changed);
    const stepKeys = ["dayframe-habit-step-checks-v1/2026-12-21", "dayframe-habit-steps-v1"];
    const stepRows = await exchange(stepKeys.map(key => ({ key, revision: 0, value: { v: 1, ops: {} } })), { ...known, [key]: 2 });
    assert.deepEqual(stepRows.map(r => r.record_key), stepKeys);
    assert.deepEqual(await exchange([{ key: stepKeys[0], revision: 0, value: null }], { ...known, [key]: 2 }), stepRows);
    await as("authenticated", bob);
    assert.deepEqual(await exchange([]), []);
  } finally {
    await db.exec("rollback");
  }
});

test("피부 document and daily checks use the existing owner-only revision exchange", async () => {
  const doc = "dayframe-skin-v1", day = "dayframe-skin-days-v1/2026-12-14";
  const exchange = async (changes: object[]) =>
    (await db.query<{ record_key: string; revision: number; payload: object }>(
      "select record_key, revision::integer, payload from dayframe_exchange_records('{}', $1::jsonb) order by record_key",
      [JSON.stringify(changes)])).rows;
  const value = { title: "  솜별 ☁️\r\n구름콩 " };
  const checks = { version: 1, exercise: false, checked: ["0:a"] };
  await as("authenticated", alice);
  const saved = await exchange([{ key: doc, revision: 0, value }, { key: day, revision: 0, value: checks }]);
  assert.deepEqual(saved, [{ record_key: day, revision: 1, payload: checks }, { record_key: doc, revision: 1, payload: value }]);
  assert.deepEqual(await exchange([{ key: doc, revision: 0, value: null }]), saved);
  await as("authenticated", bob);
  assert.deepEqual(await exchange([]), []);
  assert.equal(await count("dayframe_account_records"), 0);
  await as("authenticated", alice);
  const changed = await exchange([{ key: doc, revision: 1, value: { title: "달콩" } }]);
  assert.deepEqual(changed[0], saved[0]);
  assert.equal(changed[1].revision, 2);
});

test("workout saves share phone revisions and rotate the owner-only backup only on a winning write", async () => {
  const key = "dayframe-workout-v1", backup = "dayframe-workout-previous-v1";
  const empty = { version: 1, rows: [] };
  const page = { version: 1, rows: [{ id: "a", start: 0, end: 0, name: "A", blocks: [[["X", [["", "1", 0, false]]]]] }] };
  const removed = { version: 1, rows: [{ id: "a", deleted: true }] };
  const save = async (revision: number, value: object) =>
    (await db.query("select dayframe_save_workout_routines($1, $2)::integer as revision", [revision, JSON.stringify(value)])).rows;
  const phone = async (changes: object[] = []) =>
    (await db.query<{ record_key: string; revision: number; payload: unknown }>(
      "select record_key, revision::integer, payload from dayframe_exchange_records('{}', $1) order by record_key",
      [JSON.stringify(changes)])).rows;
  await as("anon");
  await assert.rejects(save(0, page), { code: "42501" });
  await as("authenticated", bob);
  assert.deepEqual(await save(0, page), [{ revision: 1 }]);
  const first = { record_key: backup, revision: 1, payload: { version: 1, revision: 0, previous: empty } };
  assert.deepEqual(await phone([{ key, revision: 0, value: empty }]), [first, { record_key: key, revision: 1, payload: page }]);
  await phone([{ key, revision: 1, value: removed }]);
  // Even identical content must not claim the phone's revision as an MCP success.
  await assert.rejects(save(1, removed), { code: "PT409" });
  assert.deepEqual(await phone(), [first, { record_key: key, revision: 2, payload: removed }]);
  assert.deepEqual(await save(2, page), [{ revision: 3 }]);
  await assert.rejects(save(2, page), { code: "PT409" });
  assert.deepEqual(await phone(), [
    { record_key: backup, revision: 2, payload: { version: 1, revision: 2, previous: removed } },
    { record_key: key, revision: 3, payload: page },
  ]);
  await as("authenticated", alice);
  assert.ok((await phone()).every(row => row.record_key !== key && row.record_key !== backup));
  await assert.rejects(save(3, empty), { code: "PT409" });
});

test("day changes roll back both assignments on a stale history and are owner scoped", async () => {
  const keys = ["dayframe-day-type-v1", "dayframe-habit-meta-v1", "dayframe-day-previous-v1"];
  const save = (last = 0) => db.query("select dayframe_save_day_types($1)", [JSON.stringify(
    keys.map((key, i) => ({ key, revision: i === 2 ? last : 0, value: {} })))]);
  await as("anon");
  await assert.rejects(save(), { code: "42501" });
  await as("authenticated", alice);
  await assert.rejects(save(1), { code: "PT409" });
  await save();
  await assert.rejects(save(), { code: "PT409" });
  await as("authenticated", bob);
  await save();
});

test("memo CAS rejects even an identical stale write and is isolated by owner", async () => {
  const save = () => db.query("select dayframe_save_weekly_memo($1,0,$2)", [
    "dayframe-mistake-weekly-memos-v1/2026-12-12", JSON.stringify({ content: "A" }),
  ]);
  for (const role of ["anon", "service_role"] as const) {
    await as(role, alice);
    await assert.rejects(save(), { code: "42501" });
  }
  await as("authenticated", alice);
  await save();
  await assert.rejects(save(), { code: "PT409" });
  await as("authenticated", bob);
  await save();
});

test("MCP recovery restores dates atomically and never replaces a subsequent log", async () => {
  const change = async (op: string, rev?: number, id?: string) => (await db.query<{ n: number }>(
    "select dayframe_mcp_change($1,$2,$3,'2026-01-01') n", [op, rev ?? null, id ?? null])).rows[0].n;
  for (const role of ["anon", "service_role"] as const) {
    await as(role, alice);
    await assert.rejects(change("overdue"), { code: "42501" });
  }
  await as("authenticated", alice);
  const { rows: [{ id }] } = await db.query<{ id: string }>(
    "insert into habits(name,cadence,timezone,start_date) values ('A','daily','UTC','2020-01-01') returning id");
  const log = (n: number) => db.query("insert into habit_logs(habit_id,log_date,status,count) values ($1,'2026-01-01','completed',$2)", [id, n]);
  const saved = async () => (await db.query<{count: number; created_at: Date}>("select count,created_at from habit_logs where habit_id=$1", [id])).rows;
  await log(3);
  const prior = await saved();
  assert.equal(await change("clear", undefined, id), 1);
  assert.equal(await change("clear", undefined, id), 0);
  assert.deepEqual(await saved(), []);
  await as("authenticated", bob);
  await assert.rejects(change("undo_clear", 1), { code: "PT409" });
  await as("authenticated", alice);
  assert.equal(await change("undo_clear", 1), 1);
  assert.deepEqual(await saved(), prior);
  await change("clear", undefined, id);
  await assert.rejects(change("undo_clear", 1), { code: "PT409" });
  await log(5);
  await assert.rejects(change("undo_clear", 3), { code: "PT409" });
  assert.equal((await saved())[0].count, 5);

  await db.exec("insert into tasks(title,due_at,all_day,timezone) values ('A','2020-01-01 09:30Z',false,'UTC'),('B','2020-01-02 00:00Z',true,'UTC')");
  const dates = async () => (await db.query("select id,due_at from tasks order by id")).rows;
  const before = await dates();
  const n = await change("overdue");
  assert.ok(n >= 2);
  assert.equal(await change("overdue"), 0);
  assert.notDeepEqual(await dates(), before);
  await assert.rejects(change("undo_overdue", 2), { code: "PT409" });
  assert.equal(await change("undo_overdue", 1), n);
  assert.deepEqual(await dates(), before);
  await change("overdue");
  await db.exec("update tasks set title='C' where title='A'");
  const moved = await dates();
  await assert.rejects(change("undo_overdue", 3), { code: "PT409" });
  assert.deepEqual(await dates(), moved);
});

test("an exceptionally large move stays available without publishing an oversized snapshot", async () => {
  await as("authenticated", bob);
  // Seed identical UTC fixtures without enumerating pg_timezone_names 4,001 times in WASM.
  // Restore the trigger before exercising the real owner RPC.
  await db.exec(`
    reset role;
    alter table tasks disable trigger tasks_timezone;
    set role authenticated;
    insert into tasks(title,due_at) select 'A','2020-01-01 09:30Z' from generate_series(1,4001);
    reset role;
    alter table tasks enable trigger tasks_timezone;
    set role authenticated;
  `);
  const { rows: [result] } = await db.query<{ moved: number }>("select dayframe_mcp_change('overdue') as moved");
  assert.ok(result.moved <= -4001);
  assert.equal(await count("tasks where title='A' and due_at = (current_timestamp at time zone 'UTC')::date + time '09:30'"), 4001);
  assert.equal(await count("dayframe_account_records where record_key='dayframe-overdue-previous-v1' and payload is null"), 1);
  await assert.rejects(db.query("select dayframe_mcp_change('undo_overdue',1)"), { code: "PT409" });
});

test("meditation habit credit is atomic, scoped and survives deletion and changed evidence", async () => {
  await as("authenticated", alice);
  const id = crypto.randomUUID();
  const date = "2025-12-16";
  await db.query("insert into habits(id,name,cadence,target_count,timezone,start_date) values ($1,'Meditate','daily',3,'Asia/Seoul',$2)", [id, date]);
  const sessions = Array.from({ length: 6 }, () => "4d454400-0000-8000-" + crypto.randomUUID().slice(19));
  for (const session of sessions) {
    await db.query("insert into focus_sessions(id,habit_id,started_at,ended_at,status) " +
      "values ($1,$2,'2025-12-15 16:00Z','2025-12-15 16:10Z','completed')", [session, id]);
  }
  const settle = async (i: number, observed = 0, created: string | null = null, day = date, zone = "Asia/Seoul", hour = 0) =>
    (await db.query<{ result: string }>("select settle_meditation_habit($1,$2,$3,$4,$5,$6,$7,true) as result",
      [sessions[i], id, day, hour, zone, observed, created])).rows[0].result;
  const logs = async () => (await db.query<{ count: number; created: string }>(
    "select count, created_at::text as created from habit_logs where habit_id=$1", [id])).rows;
  assert.equal(await settle(0, 0, null, "2025-12-15", "UTC"), "review");
  assert.equal(await settle(0, 0, null, date, "Asia/Seoul", 3), "review");
  assert.deepEqual(await logs(), []);
  assert.equal(await settle(0), "applied");
  const [initial] = await logs();
  assert.equal(await settle(0, 1, initial.created), "applied");
  assert.equal((await logs())[0].count, 1);
  assert.equal(await settle(1), "applied");
  assert.equal((await logs())[0].count, 2);
  assert.equal(await settle(2, 1, initial.created), "applied");
  assert.equal((await logs())[0].count, 3);
  assert.equal(await settle(3), "skipped");
  await db.query("delete from habit_logs where habit_id=$1", [id]);
  assert.equal(await settle(0), "applied");
  assert.equal(await settle(3), "skipped");
  assert.equal(await settle(4, 1, initial.created), "review");
  assert.equal(await settle(4), "review");
  assert.deepEqual(await logs(), []);
  await db.query("insert into habit_logs(habit_id,log_date,status,count) values ($1,$2,'frozen',0)", [id,date]);
  assert.equal(await settle(5), "skipped");
  assert.equal((await logs())[0].count, 0);
  await assert.rejects(db.query("delete from meditation_habit_outcomes"), { code: "42501" });
  await as("authenticated", bob);
  assert.equal(await settle(0), "review");
  await as("anon");
  await assert.rejects(settle(0), { code: "42501" });
});

test("meditation settlement only ever adds one, and every other row and column stays as it was", async () => {
  const day = "2025-12-10";
  const make = async (user: string, cadence = "daily", target = 3, start = day) => {
    await as("authenticated", user);
    const id = crypto.randomUUID();
    await db.query("insert into habits(id,name,cadence,target_count,timezone,start_date) values ($1,'M',$2,$3,'UTC',$4)", [id, cadence, target, start]);
    return id;
  };
  const sit = async (habit: string | null, status = "completed", at = day) => {
    const id = "4d454400-0000-8000-" + crypto.randomUUID().slice(19);
    await db.query("insert into focus_sessions(id,habit_id,started_at,ended_at,status) values ($1,$2,$3::timestamptz,$3::timestamptz + interval '10 minutes',$4)",
      [id, habit, at + " 08:00Z", status]);
    return id;
  };
  // Everything the function can reach, for both owners, exactly as stored.
  const everything = async () => {
    await db.exec("reset role");
    const rows: Record<string, string> = {};
    for (const table of ["habits", "habit_logs", "focus_sessions", "tasks", "task_completions", "users", "dayframe_account_records"]) {
      for (const { row } of (await db.query<{ row: string }>(`select to_jsonb(t)::text as row from ${table} t`)).rows) rows[table + row] = row;
    }
    return rows;
  };
  const settle = async (user: string, session: string, habit: string, options: { observed?: number; created?: string | null; ok?: boolean; date?: string } = {}) => {
    const before = await everything();
    await as("authenticated", user);
    let result: string;
    try {
      result = (await db.query<{ result: string }>("select settle_meditation_habit($1,$2,$3,0,'UTC',$4,$5,$6) as result",
        [session, habit, options.date ?? day, options.observed ?? 0, options.created ?? null, options.ok ?? true])).rows[0].result;
    } catch (error) { result = (error as { code: string }).code; }
    const after = await everything();
    const gone = Object.keys(before).filter(k => !(k in after)).map(k => JSON.parse(before[k]));
    const added = Object.keys(after).filter(k => !(k in before)).map(k => JSON.parse(after[k]));
    await as("authenticated", user);
    if (result !== "applied") assert.deepEqual([gone, added], [[], []], result);
    else if (!added.length) assert.deepEqual(gone, []); // A replay.
    else {
      assert.equal(added.length, 1);
      const { count, created_at, ...row } = added[0];
      assert.deepEqual(row, { user_id: user, habit_id: habit, log_date: day, status: "completed" });
      if (!gone.length) assert.equal(count, 1);
      else assert.deepEqual(gone, [{ ...row, created_at, count: count - 1 }]);
    }
    return result;
  };
  const log = async (habit: string, status: string, count: number) => (await db.query<{ created: string }>(
    "insert into habit_logs(habit_id,log_date,status,count) values ($1,$2,$3,$4) returning created_at::text as created", [habit, day, status, count])).rows[0].created;

  const other = await make(bob);
  await log(other, "completed", 2);
  const theirs = await sit(other);
  const mine = await make(alice);
  // Unseen manual counts, another owner's session or habit, a running or unlinked session: nothing moves.
  assert.equal(await settle(alice, theirs, other), "review");
  assert.equal(await settle(alice, theirs, mine), "review");
  assert.equal(await settle(alice, await sit(mine), other), "review");
  assert.equal(await settle(alice, await sit(null), mine), "review");
  assert.equal(await settle(alice, await sit(mine, "cancelled"), mine), "review");
  assert.equal(await settle(alice, await sit(mine), mine, { ok: false }), "skipped");
  const created = await log(mine, "completed", 1);
  assert.equal(await settle(alice, await sit(mine), mine), "review");
  const seen = await sit(mine);
  assert.equal(await settle(alice, seen, mine, { observed: 1, created }), "applied");
  assert.equal(await settle(alice, seen, mine, { observed: 2, created }), "applied");
  // The owner lowers it by hand afterwards. A late session never restores or overwrites that.
  await as("authenticated", alice);
  await db.query("update habit_logs set count=1 where habit_id=$1", [mine]);
  assert.equal(await settle(alice, await sit(mine), mine, { observed: 2, created }), "review");
  for (const [status, count] of [["skipped", 0], ["frozen", 0], ["completed", 3], ["completed", 9]] as const) {
    await db.query("update habit_logs set status=$2,count=$3 where habit_id=$1", [mine, status, count]);
    assert.equal(await settle(alice, await sit(mine), mine, { observed: 1, created }), "skipped", status + count);
  }
  // Weekly habits take one per day. Archived and not yet started habits take none.
  const weekly = await make(alice, "weekly", 5);
  assert.equal(await settle(alice, await sit(weekly), weekly), "applied");
  assert.equal(await settle(alice, await sit(weekly), weekly), "skipped");
  const old = await make(alice);
  await db.query("update habits set archived_at=now() where id=$1", [old]);
  assert.equal(await settle(alice, await sit(old), old), "skipped");
  const later = await make(alice, "daily", 1, "2025-12-11");
  assert.equal(await settle(alice, await sit(later), later), "skipped");
  // The existing habit_logs trigger still rules: a refused date rolls back the outcome with the log.
  const future = await make(alice), ahead = await sit(future, "completed", "2090-01-01");
  assert.equal(await settle(alice, ahead, future, { date: "2090-01-01" }), "23514");
  await db.exec("reset role");
  assert.equal(await count(`meditation_habit_outcomes where session_id='${ahead}'`), 0);

  // The migration and its documented rollback leave every existing row byte for byte the same.
  const sql = await readFile(new URL("../supabase/migrations/20261223010000_meditation_habit_outcomes.sql", import.meta.url), "utf8");
  const before = await everything();
  await db.exec(sql.split("-- Rollback")[1].split("\n").slice(1).map(line => line.replace(/^-- /, "")).join("\n"));
  assert.deepEqual((await db.query("select to_regclass('meditation_habit_outcomes') as t, to_regproc('settle_meditation_habit') as f")).rows, [{ t: null, f: null }]);
  assert.deepEqual(await everything(), before);
  await db.exec(sql);
  assert.deepEqual(await everything(), before);

  // A repeated run keeps recorded outcomes, so a replay still cannot credit twice, and it never waits long for a lock.
  assert.match(sql, /set local lock_timeout = '5s';\s+set local statement_timeout = '60s';/);
  const repeat = await make(alice), once = await sit(repeat);
  assert.equal(await settle(alice, once, repeat), "applied");
  const credited = await everything();
  await db.exec("begin;" + sql + "commit;");
  assert.deepEqual(await everything(), credited);
  assert.equal(await count(`meditation_habit_outcomes where session_id='${once}'`), 1);
  assert.equal(await settle(alice, once, repeat, { observed: 1 }), "applied");
  assert.deepEqual(await everything(), credited);
  await db.exec("reset role");
  assert.deepEqual((await db.query(`select has_table_privilege('authenticated','meditation_habit_outcomes','insert') as w,
    has_function_privilege('anon',oid,'execute') as f from pg_proc where proname='settle_meditation_habit'`)).rows, [{ w: false, f: false }]);
});

test("initial kind is atomic, scoped to owner and never replayed for a duplicate ID", async () => {
  await as("authenticated", alice);
  const id = crypto.randomUUID();
  const row = { id, title: "test", kind: "check" };
  const insert = (rows: object[]) => db.query("select * from create_tasks_with_kind($1)", [JSON.stringify(rows)]);
  const read = async () => (await db.query("select kind from tasks_with_kind where id=$1", [id])).rows;
  await assert.rejects(insert([row, { title: "", kind: "focus" }]), { code: "23514" });
  assert.deepEqual(await read(), []);
  await insert([row]);
  assert.deepEqual(await read(), [{ kind: "check" }]);
  await insert([{ title: "second", kind: "check" }]);
  await db.query("delete from task_tags where task_id=$1", [id]);
  await assert.rejects(insert([row]), { code: "23505" });
  assert.deepEqual(await read(), [{ kind: "focus" }]);
  await as("authenticated", bob);
  assert.deepEqual(await read(), []);
  await insert([row]);
  assert.deepEqual(await read(), [{ kind: "check" }]);
});

test("SQL and JS agree on reserved variants, including legacy raw imports and multiple marker IDs", async () => {
  await as("authenticated", bob);
  const variants = ["\t__DF_CHECKONLY\u00a0", "\ufeff__df_chec\u212aonly\u2029", "\u200b__df_checkonly",
    "not__df_checkonly", "__df_checkonly\nx", CHECK_ONLY_TAG, ...Array.from({ length: 11 }, (_, i) =>
      String.fromCharCode(0x2000 + i) + CHECK_ONLY_TAG)];
  for (const name of variants) {
    const result = await db.query("select is_check_only_tag($1) as hidden", [name]);
    assert.deepEqual(result.rows, [{ hidden: isHiddenTag(name) }]);
  }
  await db.exec("begin");
  try {
    await db.query("delete from tags where is_check_only_tag(name)");
    await db.query("insert into tags(name) values ($1)", [variants[0]]);
    await db.query("select * from create_tasks_with_kind($1)", [JSON.stringify([{ title: "variant", kind: "check" }])]);
    assert.equal(await count("tags where is_check_only_tag(name)"), 1);
    await db.query("insert into tags(name) values ($1)", [CHECK_ONLY_TAG]);
    assert.equal(await count("tasks_with_kind where title='variant' and kind='check'"), 1);
  } finally { await db.exec("rollback"); }
});

test("the kind migration changes no existing row or table, runs twice, and its rollback leaves the same data", async () => {
  await db.exec("reset role; begin");
  try {
    const sql = await readFile(new URL("../supabase/migrations/20261223000000_task_kind.sql", import.meta.url), "utf8");
    const rollback = sql.match(/^--   drop .*;/gm)!.map(line => line.slice(2)).join("\n");
    const snapshot = async () => (await db.query(`select
      (select jsonb_agg(to_jsonb(t)||jsonb_build_object('xmin',t.xmin::text) order by id) from public.tasks t) tasks,
      (select jsonb_agg(to_jsonb(t)||jsonb_build_object('xmin',t.xmin::text) order by id) from public.tags t) tags,
      (select jsonb_agg(to_jsonb(t)||jsonb_build_object('xmin',t.xmin::text) order by task_id,tag_id) from public.task_tags t) links,
      (select jsonb_agg(to_jsonb(c) order by table_name,ordinal_position) from information_schema.columns c
        where table_schema='public' and table_name<>'tasks_with_kind') columns,
      (select jsonb_agg(tgname order by tgname) from pg_trigger) triggers,
      (select jsonb_agg(policyname order by policyname) from pg_policies) policies`)).rows[0];
    const objects = async () => (await db.query(`select to_regprocedure('public.create_tasks_with_kind(jsonb)') a,
      to_regclass('public.tasks_with_kind') b, to_regclass('public.tags_check_only_owner') c,
      to_regprocedure('public.is_check_only_tag(text)') d`)).rows[0] as object;
    const before = await snapshot();
    await db.exec(rollback);
    assert.deepEqual(Object.values(await objects()), [null, null, null, null]);
    assert.deepEqual(await snapshot(), before);
    for (let run = 0; run < 2; run++) {
      await db.exec(sql);
      assert.deepEqual(await snapshot(), before);
    }
    assert.ok(Object.values(await objects()).every(Boolean));
    // Every column of the table is in the view, plus the kind.
    const names = async (table: string) => (await db.query<{ n: string }>(
      "select column_name n from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position", [table])).rows.map(row => row.n);
    assert.deepEqual(await names("tasks_with_kind"), [...await names("tasks"), "kind"]);
  } finally { await db.exec("rollback"); }
});

test("a deep joined open page probes task links by owner and marker or task, never by owner alone", async () => {
  const owner = crypto.randomUUID();
  await db.exec("reset role; begin");
  try {
    await db.query("insert into auth.users values ($1)", [owner]);
    await db.exec("alter table tasks disable trigger tasks_timezone");
    await as("authenticated", owner);
    await db.exec(`
      insert into tasks(id,title,position,completed_at)
        select md5('row'||n)::uuid,'synthetic',n,case when n>1500 then now() end from generate_series(1,9501) n;
      insert into tags(id,name)
        select md5('tag'||n)::uuid,case when n=0 then '__df_checkonly' else 'ordinary'||n end from generate_series(0,1500) n;
      insert into task_tags(task_id,tag_id)
        select md5('row'||n)::uuid, md5('tag'||(1+(n+k)%1500))::uuid
        from generate_series(1,9501) n cross join generate_series(1,3) k;
      insert into task_tags(task_id,tag_id)
        select md5('row'||n)::uuid,md5('tag0')::uuid from generate_series(8,9501,8) n;
      reset role; alter table tasks enable trigger tasks_timezone; analyze tasks; analyze tags; analyze task_tags;
    `);
    await as("authenticated", owner);
    const result = await db.query<{ "QUERY PLAN": string }>(`
      explain (analyze, costs off, timing off) select * from tasks_with_kind
      where completed_at is null order by position,id limit 101 offset 1000`);
    const plan = result.rows.map(row => row["QUERY PLAN"]).join("\n");
    assert.match(plan, /tags_check_only_owner/);
    assert.match(plan, /Index Cond: .*user_id = t.user_id.*task_id = t.id.*tag_id = ANY/);
    assert.doesNotMatch(plan, /Seq Scan on task_tags/);
  } finally { await db.exec("rollback"); }
});

test("step log insert preserves other writers and xmin blocks undo even after same-value manual upsert", async () => {
  await as("authenticated", alice);
  const id = crypto.randomUUID();
  await db.query("insert into habits(id,name,cadence,target_count,timezone,start_date) values ($1,'Test','daily',1,'UTC','2000-01-01')", [id]);
  const add = async () => (await db.query<{ xmin: string }>(
    "insert into habit_logs(habit_id,log_date,status,count) values ($1,'2000-01-02','completed',1) " +
    "on conflict(user_id,habit_id,log_date) do nothing returning created_at,xmin", [id])).rows;
  // Simulate a deployment where a requested receipt column cannot be resolved.
  await assert.rejects(db.query(
    "insert into habit_logs(habit_id,log_date,status,count) values ($1,'2000-01-02','completed',1) " +
    "on conflict(user_id,habit_id,log_date) do nothing returning created_at,missing_xmin", [id]), { code: "42703" });
  assert.equal((await db.query("select * from habit_logs where habit_id=$1", [id])).rows.length, 0);
  const [receipt] = await add();
  assert.deepEqual(await add(), []);
  await db.query("update habit_logs set count = 1 where habit_id=$1", [id]);
  assert.equal((await db.query("delete from habit_logs where habit_id=$1 and xmin=$2 returning *", [id, receipt.xmin])).rows.length, 0);
  for (const status of ["skipped", "frozen", "completed"]) {
    const count = status === "completed" ? 3 : 0;
    await db.query("update habit_logs set status=$2,count=$3 where habit_id=$1", [id, status, count]);
    assert.deepEqual(await add(), []);
    assert.deepEqual((await db.query("select status,count from habit_logs where habit_id=$1", [id])).rows, [{ status, count }]);
  }
});

test("a note saved only where updated_at still fits is refused after any other write, by its owner alone", async () => {
  await as("authenticated", alice);
  const id = "ab111111-1111-4111-8111-111111111111";
  // As the table API gives and takes it: JSON text with microseconds, compared as a timestamp.
  type Row = { id: string; notes: string | null; updated_at: string };
  const read = async () => (await db.query<{ row: Row }>("select to_jsonb(t) as row from tasks t where id=$1", [id])).rows[0].row;
  const save = async (notes: string, at: string) => (await db.query<{ row: Row }>(
    "update tasks t set notes=$1 where id=$2 and updated_at=$3::timestamptz returning to_jsonb(t) as row", [notes, id, at])).rows.map(r => r.row);
  await db.query("insert into tasks(id,title,notes,due_at,recurrence_rule) values ($1,'Note','a','2001-01-01T10:00Z','FREQ=DAILY')", [id]);
  const first = await read();
  assert.match(first.updated_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?\+00:00$/);
  const [saved] = await save("b", first.updated_at);
  assert.deepEqual([saved.notes, saved.updated_at], ["b", (await read()).updated_at]);
  assert.deepEqual(await save("c", first.updated_at), []);
  // The app's endpoint, the assistant and an order change write the same row, and each moves it on.
  for (const other of ["notes='d'", "title='Renamed'", "position=5", "due_at='2001-01-02T10:00Z'", "notes=notes"]) {
    const { updated_at } = await read();
    await db.query("update tasks set " + other + " where id=$1", [id]);
    assert.deepEqual(await save("lost", updated_at), [], other);
    assert.notEqual((await read()).updated_at, updated_at, other);
  }
  // A completed occurrence of a repeating task as well.
  const { updated_at } = await read();
  await db.query("select complete_task($1,$2,$3,$4)", [id, "ab222222-2222-4222-8222-222222222222", updated_at, "2099-01-01T10:00Z"]);
  assert.deepEqual(await save("lost", updated_at), []);
  // Nothing about the repeat changes with the note.
  const before = await read();
  const [after] = await save("e", before.updated_at);
  assert.deepEqual({ ...after, notes: before.notes, updated_at: before.updated_at }, before);
  await assert.rejects(save("x".repeat(10_001), after.updated_at), { code: "23514" });
  await as("authenticated", bob);
  assert.deepEqual(await save("spoof", after.updated_at), []);
  await as("anon");
  await assert.rejects(save("spoof", after.updated_at), { code: "42501" });
  await as("authenticated", alice);
  assert.equal((await read()).notes, "e");
});
