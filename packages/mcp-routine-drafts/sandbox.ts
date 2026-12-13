import { z } from "zod";

// Contract simulator only. No HTTP listener, token exchange, account store, device or production imports.
const read = "routine_drafts:read", save = "routine_drafts:save", archive = "routine_drafts:archive";
const uuid = z.uuidv4().toLowerCase();
const grantSchema = z.strictObject({
  owner: uuid, connection: uuid, client: z.enum(["chatgpt", "claude"]), epoch: z.int().positive(),
  expiresAtMs: z.int().positive(), revoked: z.literal(false), scopes: z.array(z.enum([read, save, archive])),
});
type Grant = z.infer<typeof grantSchema>;
const label = z.string().trim().normalize("NFC").min(1).max(80).refine(s => !/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(s));
const content = z.strictObject({
  name: label,
  weekdays: z.array(z.int().min(1).max(7)).min(1).max(7).refine(days => new Set(days).size === days.length)
    .describe("Proposed ISO weekdays, Monday 1 through Sunday 7. No schedule is set."),
  steps: z.array(z.strictObject({ title: label, minutes: z.int().min(1).max(480) })).min(1).max(12)
    .describe("Complete proposed sequence in order. No habit IDs, app launches, timers or alerts."),
});
const preview = content.partial().extend({
  action: z.enum(["create", "edit", "archive", "restore"]),
  draft_id: uuid.optional().describe("Required except on create. Use the ID, never the name."),
  expected_revision: z.int().positive().optional().describe("Required except on create. Refresh on conflict."),
});
const page = z.strictObject({ archived: z.boolean().optional(), after_id: uuid.optional() });
const receipt = z.strictObject({ preview_id: uuid.describe("Use only the exact preview reviewed on this connection.") });
type Draft = z.infer<typeof content> & { draft_id: string; revision: number; archived: boolean };
type Action = z.infer<typeof preview>["action"];
type Pending = {
  binding: string; expires: number; action: Action; draft: Draft; committed: boolean;
};

function spec(name: string, description: string, input: z.ZodType, scope: Grant["scopes"][number] = read) {
  const scopes: Grant["scopes"] = scope === read ? [read] : [read, scope];
  return {
    name, description, inputSchema: z.toJSONSchema(input, { io: "input" }),
    annotations: { readOnlyHint: scope === read, destructiveHint: false, openWorldHint: false,
      idempotentHint: name !== "preview_routine_draft" },
    _meta: { securitySchemes: [{ type: "oauth2", scopes }] },
  };
}
const specs = [
  spec("list_routine_drafts", "List up to 20 named routine drafts (루틴 초안). Use archived=true for archived drafts. No active routines.", page),
  spec("preview_routine_draft", "Preview only. Create needs name, weekdays and steps. Other actions need draft_id and expected_revision. Edit supplies only changed fields. Archive/restore take no changes. Show the result before saving.", preview),
  spec("save_routine_draft", "Save one reviewed create or edit as a draft only. Never activate, schedule, or create habits.", receipt, save),
  spec("archive_routine_draft", "Hide one reviewed draft reversibly. No habits, tasks or history are affected.", receipt, archive),
  spec("restore_routine_draft", "Restore one reviewed draft to the draft list. Never start a run.", receipt, archive),
];

const binding = (g: Grant) => JSON.stringify([g.owner, g.client, g.connection, g.epoch]);
const key = (name: string) => name.normalize("NFC").replace(/\s+/g, "").toLowerCase();
const describe = (draft: Draft) => ({ ...draft, total_minutes: draft.steps.reduce((n, s) => n + s.minutes, 0) });
const toolsFor = (grant: Grant) => specs.filter(tool =>
  tool._meta.securitySchemes[0].scopes.every(scope => grant.scopes.includes(scope)));
const commitTool = (action: Action) => action === "archive" ? "archive_routine_draft"
  : action === "restore" ? "restore_routine_draft" : "save_routine_draft";

class Rejected extends Error {}
function reject(reason: string): never { throw new Rejected(reason); }
function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) reject("INVALID_INPUT");
  return result.data;
}

/** Models a single atomic transaction per synchronous call. Data lasts only for this instance. */
export function createDraftSandbox(now = Date.now) {
  const byOwner = new Map<string, Map<string, Draft>>();
  const previews = new Map<string, Pending>();

  function issue(grant: Grant, drafts: Map<string, Draft>, args: unknown) {
    const { action, draft_id, expected_revision, ...edits } = parse(preview, args);
    const before = draft_id ? drafts.get(draft_id) : undefined;
    const editing = Object.keys(edits).length > 0;
    if (action === "create") {
      if (draft_id || expected_revision) reject("INVALID_INPUT");
    } else {
      if (!draft_id || !expected_revision || (action === "edit") !== editing) reject("INVALID_INPUT");
      if (!before || before.revision !== expected_revision) reject("REFRESH_DRAFT");
      if (before.archived !== (action === "restore")) reject("INVALID_STATE");
    }
    const base = before ? { name: before.name, weekdays: before.weekdays, steps: before.steps } : {};
    const fields = parse(content, { ...base, ...edits });
    const draft: Draft = {
      ...fields, weekdays: [...fields.weekdays].sort((a, b) => a - b),
      draft_id: draft_id ?? crypto.randomUUID(), revision: (expected_revision ?? 0) + 1, archived: action === "archive",
    };
    // The schema fixes key order and the weekday order is canonical. Retrying identical content
    // after a lost response must not advance the revision and invalidate another client's preview.
    if (action === "edit" && before && before.name === draft.name &&
        before.weekdays.join() === draft.weekdays.join() && JSON.stringify(before.steps) === JSON.stringify(draft.steps)) {
      reject("NO_CHANGE");
    }
    checkName(drafts, draft);
    const tool = commitTool(action);
    const writable = toolsFor(grant).some(t => t.name === tool);
    const expires = Math.min(now() + 300_000, grant.expiresAtMs);
    const preview_id = writable ? crypto.randomUUID() : null;
    if (preview_id) previews.set(preview_id, { binding: binding(grant), expires, action, draft, committed: false });
    return { action, before: before ? describe(before) : null, after: describe(draft), preview_id,
      expires_at_ms: writable ? expires : null, next_tool: writable ? tool : null, saved: false, activated: false };
  }

  function checkName(drafts: Map<string, Draft>, next: Draft) {
    if (next.archived) return;
    for (const d of drafts.values()) {
      if (!d.archived && d.draft_id !== next.draft_id && key(d.name) === key(next.name)) reject("NAME_IN_USE");
    }
  }

  function execute(grant: Grant, name: string, args: unknown) {
    if (!toolsFor(grant).some(t => t.name === name)) reject("TOOL_UNAVAILABLE");
    const drafts = byOwner.get(grant.owner) ?? new Map<string, Draft>();
    const time = now();
    for (const [id, pending] of previews) if (pending.expires <= time) previews.delete(id);
    if (name === "list_routine_drafts") {
      const { archived = false, after_id = "" } = parse(page, args);
      const rows = [...drafts.values()].filter(d => d.archived === archived && d.draft_id > after_id)
        .sort((a, b) => a.draft_id < b.draft_id ? -1 : 1);
      return { drafts: rows.slice(0, 20).map(describe), next_after_id: rows.length > 20 ? rows[19].draft_id : null };
    }
    if (name === "preview_routine_draft") return issue(grant, drafts, args);

    const pending = previews.get(parse(receipt, args).preview_id);
    if (!pending || pending.binding !== binding(grant) || commitTool(pending.action) !== name) reject("PREVIEW_UNAVAILABLE");
    const { draft, action } = pending;
    const result = { action, draft_id: draft.draft_id, saved_revision: draft.revision, activated: false, replayed: pending.committed };
    if (pending.committed) return result; // Acknowledge the original revision without reapplying it.
    if ((drafts.get(draft.draft_id)?.revision ?? 0) !== draft.revision - 1) reject("REFRESH_DRAFT");
    checkName(drafts, draft);
    drafts.set(draft.draft_id, draft);
    byOwner.set(grant.owner, drafts);
    pending.committed = true;
    return result;
  }

  // Only the test host supplies this resolver. No tool accepts a grant, account ID or credential.
  return function bind(resolve: () => unknown) {
    function current(): Grant {
      const result = grantSchema.safeParse(resolve());
      if (!result.success || result.data.expiresAtMs <= now()) reject("NOT_AUTHORIZED");
      return result.data;
    }
    return {
      listTools: () => structuredClone(toolsFor(current())),
      callTool(name: string, args: unknown = {}) {
        try {
          const value = execute(current(), name, args);
          return { content: [{ type: "text", text: JSON.stringify(value) }] };
        } catch (error) {
          if (!(error instanceof Rejected)) throw error;
          return { isError: true, content: [{ type: "text", text: error.message }] };
        }
      },
    };
  };
}
