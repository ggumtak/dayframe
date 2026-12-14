import { z } from "zod";
import { habitPatch, uuid } from "../../supabase/functions/api/validation.ts";

/** One short, authenticated PostgreSQL transaction supplied by the trusted grant adapter. */
export interface OwnerTransaction {
  query<T>(sql: string, params: unknown[]): Promise<{ rows: T[] }>;
}

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const grantSchema = z.strictObject({
  id: uuid, ownerId: uuid, resource: z.string(), tokenHash: digest,
  scopes: z.array(z.enum(["habits:read", "habits:rename", "habits:archive", "habits:restore"])),
  expiresAtMs: z.int().positive(), revoked: z.literal(false),
});
type Grant = z.infer<typeof grantSchema>;
type Scope = Grant["scopes"][number];

const page = z.strictObject({
  status: z.enum(["active", "archived"]).nullish().describe("Defaults to active. Use archived to find a habit to restore."),
  after_id: uuid.nullish().describe("Copy next_after_id for another page of the same status."),
});
const target = z.strictObject({
  habit_id: uuid.describe("Exact ID from list_habit_targets. Ask which one if names overlap."),
  expected_revision: digest.describe("Copy the same row's revision. Refresh and ask again on conflict."),
});
const rename = target.extend({
  name: habitPatch.shape.name.unwrap().refine(value => !/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value)),
});

type Habit = { id: string; name: string; archived: boolean; revision: string };
const pageSize = 50;
export class HabitInputError extends Error {}

// No habit.updated_at exists. This short-lived compare-and-set token includes the PostgreSQL
// row version, owner, grant and exact target. It is neither authorization nor a deletion receipt.
const projection = `h.id, h.name, h.archived_at is not null as archived,
  encode(sha256(convert_to(jsonb_build_array($1::uuid, $2::uuid, h.id, h.xmin::text,
    extract(epoch from h.created_at), h.name, extract(epoch from h.archived_at))::text, 'UTF8')), 'hex') as revision`;
const owner = "h.user_id = $1::uuid and h.user_id = (select auth.uid()) and current_user = 'authenticated'";

async function list(tx: OwnerTransaction, grant: Grant, input: z.infer<typeof page>) {
  const { rows } = await tx.query<Habit>(`select ${projection} from public.habits h
    where ${owner} and (h.archived_at is not null) = $3::boolean
      and ($4::uuid is null or h.id > $4::uuid)
    order by h.id limit ${pageSize + 1}`, [grant.ownerId, grant.id, input.status === "archived", input.after_id ?? null]);
  return { habits: rows.slice(0, pageSize), next_after_id: rows.length > pageSize ? rows[pageSize - 1].id : null };
}

// Standalone habits only. Let mobile repair chains and handle app launches, rotations and alerts.
// Only a boolean crosses this boundary. Never return, merge or replace a mobile record.
// An ID anywhere in a related payload is enough to defer to the app, including newer link
// formats. At most five rows are inspected. Only the habit's own passive metadata is exempt.
async function requireStandalone(tx: OwnerTransaction, grant: Grant, id: string) {
  // Serialize with dayframe_exchange_records. Read after obtaining its lock at READ COMMITTED.
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1::text, 0))", [grant.ownerId]);
  const { rows } = await tx.query<{ linked: boolean }>(`select exists (
    select 1 from public.dayframe_account_records
    where user_id = $1::uuid and user_id = (select auth.uid()) and payload is not null
      and record_key in ('dayframe-habit-meta-v1', 'dayframe-task-links-v1', 'dayframe-pomodoro-progress-v1',
        'dayframe-pomodoro-rotations-v1', 'dayframe-reminder-overrides')
      and case
        when record_key = 'dayframe-pomodoro-rotations-v1' then
          jsonb_typeof(payload) <> 'array' or strpos(lower(payload::text), $2::text) > 0
        when jsonb_typeof(payload) <> 'object' then true
        when record_key = 'dayframe-habit-meta-v1' then case
          when jsonb_typeof(payload -> $2::text) <> 'object' then true
          else (payload -> $2::text) - array['timeOfDay','days','weekdays','emoji','color','quote'] <> '{}'::jsonb
            or strpos(lower((payload - $2::text)::text), $2::text) > 0 end
        else strpos(lower(payload::text), $2::text) > 0 end
  ) or exists (
    select 1 from public.focus_sessions where user_id = $1::uuid and user_id = (select auth.uid())
      and habit_id = $2::uuid and status = 'running'
  ) as linked`, [grant.ownerId, id]);
  if (rows[0]?.linked !== false) throw new HabitInputError("Use Dayframe to change a linked or running habit.");
}

type Change = { kind: "rename"; name: string } | { kind: "archive" | "restore" };
async function change(tx: OwnerTransaction, grant: Grant, input: z.infer<typeof target>, change: Change) {
  const params = [grant.ownerId, grant.id, input.habit_id];
  // Lock exactly one owner row until the update or conflict. No HTTP round trips inside this transaction.
  const { rows } = await tx.query<Habit>(`select ${projection} from public.habits h
    where ${owner} and h.id = $3::uuid for update`, params);
  const current = rows[0];
  if (rows.length !== 1 || current.revision !== input.expected_revision) {
    throw new HabitInputError("Habit unavailable or changed. Refresh list_habit_targets and confirm the target.");
  }
  if (change.kind === "rename" ? current.name === change.name : current.archived === (change.kind === "archive")) {
    return { changed: false, habit: current };
  }
  if (change.kind !== "rename") await requireStandalone(tx, grant, current.id);
  const set = change.kind === "rename" ? "name = $5::text"
    : change.kind === "archive" ? "archived_at = statement_timestamp()" : "archived_at = null";
  const result = await tx.query<Habit>(`update public.habits h set ${set}
    where ${owner} and h.id = $3::uuid and clock_timestamp() < to_timestamp($4::double precision / 1000)
    returning ${projection}`, [...params, grant.expiresAtMs, ...(change.kind === "rename" ? [change.name] : [])]);
  if (result.rows.length !== 1) throw new Error("Write unavailable");
  return { changed: true, habit: result.rows[0] };
}

function tool<T>(name: string, scope: Scope, description: string, schema: z.ZodType<T>,
  run: (tx: OwnerTransaction, grant: Grant, input: T) => Promise<unknown>) {
  const read = scope === "habits:read";
  return {
    scope,
    spec: {
      name, description, inputSchema: z.toJSONSchema(schema, { io: "input" }),
      annotations: { readOnlyHint: read, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async call(tx: OwnerTransaction, grant: Grant, args: unknown) {
      const parsed = schema.safeParse(args);
      if (!parsed.success) throw new HabitInputError("Check the exact ID, revision and allowed fields in tools/list.");
      return run(tx, grant, parsed.data);
    },
  };
}

const tools = [
  tool("list_habit_targets", "habits:read", "List up to 50 active or archived habits (습관) and their revisions. No logs.", page, list),
  tool("update_habit", "habits:rename", "Rename one habit (이름 변경). No changes to its schedule, goal or history.", rename,
    (tx, grant, input) => change(tx, grant, input, { kind: "rename", name: input.name })),
  tool("archive_habit", "habits:archive", "Hide one standalone habit (보관) and keep all history. Never delete.", target,
    (tx, grant, input) => change(tx, grant, input, { kind: "archive" })),
  tool("restore_habit", "habits:restore", "Restore one archived standalone habit (보관 해제) with the same ID and history.", target,
    (tx, grant, input) => change(tx, grant, input, { kind: "restore" })),
];

/** Authenticate before exposing the registry. Both discovery and invocation use the same allowlist. */
export async function openHabitService(tx: OwnerTransaction, raw: unknown, resource: string, tokenHash: string) {
  const parsed = grantSchema.safeParse(raw);
  if (!parsed.success || parsed.data.resource !== resource || parsed.data.tokenHash !== tokenHash ||
      parsed.data.expiresAtMs <= Date.now()) return null;
  const grant = parsed.data;
  const { rows } = await tx.query<{ verified: boolean }>(`select current_user = 'authenticated'
    and (select auth.uid()) = $1::uuid and row_security_active('public.habits')
    and row_security_active('public.dayframe_account_records') and row_security_active('public.focus_sessions')
    and clock_timestamp() < to_timestamp($2::double precision / 1000) as verified`, [grant.ownerId, grant.expiresAtMs]);
  if (rows[0]?.verified !== true) return null;
  const allowed = tools.filter(t => grant.scopes.includes("habits:read") && grant.scopes.includes(t.scope));
  return {
    definitions: allowed.map(t => t.spec),
    call(name: string, args: unknown) {
      return allowed.find(t => t.spec.name === name)?.call(tx, grant, args);
    },
  };
}
