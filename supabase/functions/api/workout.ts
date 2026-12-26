import { z } from "zod";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import {
  restoreRotation, workoutBackupKey as backupKey, archive, clean, type Entry, exerciseInfo, type File as Page,
  lift, memoLimit, monthKey, openDraft, readWorkout, routinesKey, tipLimit, validKg, validReps, validWriting,
} from "../../../packages/shared/workout.ts";
import { setSessionMemo, setTip, splitOrders } from "../../../packages/shared/workoutWriting.ts";
import { ApiProblem, type Supabase } from "./http.ts";
import { programInput, ProgramFailure, writeProgram } from "./workoutProgram.ts";

const stale = "Revision changed. Call get_workout_routines again, reconcile edits and use its revision.";
export class InvalidWorkout extends Error {}

const text = z.string().refine(s => !s.includes("\0") && !/[\uD800-\uDFFF]/u.test(s), "Expected valid text without NUL");
const name = text.regex(/\S/, "Name must not be blank");
const exerciseName = name.refine(s => exerciseInfo(" " + s).name === " " + s, "Use the plain exercise name");
const exercise = z.strictObject({
  // exerciseInfo only splits after a nonempty name. Check offset zero too.
  name: exerciseName,
  note: text.optional(),
  sets: z.array(z.strictObject({
    kg: z.string().refine(validKg, "Use digits with at most one decimal point or an empty string").describe("Decimal string, empty for bodyweight"),
    reps: z.string().refine(validReps, "Use digits or an empty string").describe("Digits or an empty string"),
    seconds: z.int().min(0).max(86400).describe("Rest in seconds"),
  })).min(1, "Supply at least one set"),
});
const routine = z.strictObject({
  id: text.regex(/\S/).optional().describe("Reuse a current routine ID. Omit only for a new routine."),
  name,
  blocks: z.array(z.array(exercise).min(1, "Empty exercise group")).min(1, "Supply at least one exercise")
    .describe("Ordered groups. A single exercise stands alone, multiple exercises form a superset."),
});
const memo = z.strictObject({
  date: z.iso.date().describe("UTC date from the session's started_at, for the same workout_memos month"),
  session_id: name, block: z.int().nonnegative(), exercise: z.int().nonnegative(), name: exerciseName,
  text: text.max(memoLimit).regex(/\S/).refine(s => validWriting(s, "memo"), "Expected a single line"),
});
const tip = z.strictObject({ name: exerciseName, text: text.max(tipLimit).regex(/\S/) });
const input = z.strictObject({
  revision: z.int().nonnegative().lt(Number.MAX_SAFE_INTEGER).describe("Revision from the corresponding read. Memos and tips use get_personal_record."),
  routines: z.array(routine).optional(),
  restore_previous: z.literal(true).optional(),
  memo: memo.optional(),
  tip: tip.optional(),
  program: programInput.optional(),
});
// Reject unrelated fields without traversing a second, possibly malformed,
// routine tree. Only the fixed envelope is inspected here.
const programOnly = input.pick({ revision: true, program: true });
const { $schema: _dialect, ...schema } = z.toJSONSchema(input, { io: "input" });
const choices = ["routines", "restore_previous", "memo", "tip", "program"] as const;
export const workoutSchema = { ...schema, oneOf: choices.map(key => ({ required: [key] })) };

function readPage(value: unknown) {
  try {
    return readWorkout(routinesKey, value);
  } catch {
    throw new InvalidWorkout("Unreadable workout routines or unsupported version. Do not overwrite.");
  }
}

// Fetch the current and recovery pages in one snapshot. Never query monthly records.
async function load(db: Supabase) {
  type Row = { record_key: string; revision: number; payload: unknown };
  const rows = await db.rest<Row[]>("dayframe_account_records", {
    select: "record_key,revision,payload", record_key: "in.(" + routinesKey + "," + backupKey + ")",
  });
  const current = rows.find(r => r.record_key === routinesKey);
  const backup = rows.find(r => r.record_key === backupKey);
  if (rows.length !== [current, backup].filter(Boolean).length || rows.some(r => !Number.isSafeInteger(r.revision) || r.revision < 1)) {
    throw new InvalidWorkout("Could not verify the record revision. Do not overwrite.");
  }
  const revision = current?.revision ?? 0;
  const page = readPage(current ? current.payload : { version: 1, rows: [] });
  let previous;
  if (backup) {
    const saved = z.strictObject({ version: z.literal(1), revision: z.int().min(0).lt(revision), previous: z.unknown() })
      .safeParse(backup.payload);
    if (!saved.success) throw new InvalidWorkout("Invalid workout recovery record. Do not overwrite.");
    previous = { revision: saved.data.revision, page: readPage(saved.data.previous) };
  }
  return { revision, page, previous };
}

const active = (row: Page["rows"][number]): row is Entry => !("deleted" in row);
function present(page: Page) {
  return page.rows.filter(active).map(({ id, name, blocks }) => ({
    id, name, blocks: blocks.map(group => group.map(([label, sets]) => {
      // Rotation access alone must never disclose session writing.
      const { name, note } = exerciseInfo(label);
      return { name, note, sets: sets.map(([kg, reps, seconds]) => ({ kg, reps, seconds })) };
    })),
  }));
}

export async function getWorkoutRoutines(db: Supabase) {
  const { revision, page, previous } = await load(db);
  return { revision, routines: present(page),
    previous: previous ? { revision: previous.revision, routines: present(previous.page) } : null };
}

function entries(page: Page, routines: z.infer<typeof routine>[]) {
  const remaining = new Set(page.rows.filter(active).map(r => r.id));
  const reserved = new Set([...page.rows.map(r => r.id), ...(page.orders?.flat() ?? [])]);
  return routines.map(({ id, name, blocks }, index) => {
    if (id === undefined) {
      do { id = crypto.randomUUID(); } while (reserved.has(id));
      reserved.add(id);
    } else if (!remaining.delete(id)) {
      throw new InvalidWorkout("routines[" + index + "].id must be a unique current ID from get_workout_routines. Omit it for a new routine.");
    }
    // Use the same archive operation as the editor, including note encoding,
    // decimal normalization and the routine-only timestamps/completion flags.
    return archive({ ...openDraft(null, false, []), id, name,
      blocks: blocks.map(group => group.map(ex => ({
        ...ex, id: crypto.randomUUID(), sets: ex.sets.map(set => lift(set)),
      }))),
    }, true, 0);
  });
}

const tombstone = ({ id }: { id: string }) => ({ id, deleted: true } as const);
function replace(page: Page, next: Entry[]) {
  const byId = new Map(next.map(row => [row.id, row]));
  // Keep deleted IDs in place for ordinary edits. The phone's three-way
  // merge compares the relative order of all previously known IDs.
  const rows = page.rows.map(row => byId.get(row.id) ?? tombstone(row));
  const existing = new Set(rows.map(row => row.id));
  rows.push(...next.filter(row => !existing.has(row.id)));
  const ordered = rows.filter(active).every((row, i) => row.id === next[i].id);
  return readPage({ ...page, rows: ordered ? rows : [...next, ...rows.filter(row => !active(row))] });
}

function restore(page: Page, previous?: Page) {
  if (!previous) throw new InvalidWorkout("There is no previous workout revision to restore.");
  try { return restoreRotation(page, previous); }
  catch { throw new InvalidWorkout("Unreadable workout recovery record."); }
}

// Personal writing only changes the specific validated page. Don't rotate a
// routine backup for a tip or submit a new session on a stale history edit.
async function saveWriting(db: Supabase, { revision, memo, tip }: z.infer<typeof input>) {
  const key = memo ? monthKey(Date.parse(memo.date)) : routinesKey;
  const changed = "Workout changed. Read get_personal_record again and reconcile the entry.";
  type Row = { revision: number; payload: unknown };
  async function current() {
    const rows = await db.rest<Row[]>("dayframe_account_records", { select: "revision,payload", record_key: "eq." + key });
    if (rows.length > 1 || (rows.length && (!Number.isSafeInteger(rows[0].revision) || rows[0].revision < 1))) {
      throw new InvalidWorkout(changed);
    }
    return rows[0] as Row | undefined;
  }
  const prior = await current();
  if ((prior?.revision ?? 0) !== revision) throw new InvalidWorkout(changed);
  let value: Page;
  try {
    const page = readWorkout(key, prior ? prior.payload : { version: 1, rows: [] });
    if (memo) {
      const entry = page.rows.find(r => r.id === memo.session_id);
      if (!entry || !active(entry) || new Date(entry.start).toISOString().slice(0, 10) !== memo.date) throw new InvalidWorkout(changed);
      const updated = setSessionMemo(entry, memo, memo.text);
      value = { ...page, rows: page.rows.map(row => row === entry ? updated : row) };
    } else if (tip) {
      if ((splitOrders(page.orders).tips.get(clean(tip.name))?.length ?? 0) > 1) {
        throw new InvalidWorkout("Resolve the conflicting tips in the app first.");
      }
      value = setTip(page, tip.name, tip.text);
    } else throw new InvalidWorkout(changed);
    readWorkout(key, value);
    if (equalData(page, value)) throw new InvalidWorkout("Unchanged workout writing.");
  } catch (error) {
    if (error instanceof InvalidWorkout) throw error;
    throw new InvalidWorkout("Check the v1 page and exact exercise from get_personal_record. Do not overwrite.");
  }
  const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
    { known: {}, changes: [{ key, revision, value }] });
  // The exchange can page past this key or return a competing writer's row.
  const saved = rows[0] ?? await current();
  if (saved?.revision !== revision + 1 || !equalData(saved.payload, value)) throw new InvalidWorkout(changed);
  return { revision: saved.revision };
}

export async function setWorkoutRoutines(db: Supabase, args: unknown, timezone?: string | (() => Promise<string>)) {
  const program = args && typeof args === "object" && "program" in args ? args.program : undefined;
  const importing = program && typeof program === "object" && "action" in program && program.action === "import";
  const parsed: ReturnType<typeof input.safeParse> = (importing ? programOnly : input).safeParse(args);
  if (!parsed.success) {
    if (args && typeof args === "object" && "program" in args) {
      if (importing) {
        // Zod messages can include unknown field names from the workbook.
        const hints: Record<string, string> = {
          revision: "Supply the nonnegative index revision from view programs.",
          activate: "Use true or false.", preview_only: "Use true or false.",
          template: "Supply the whole ProgramTemplate in one request.",
        };
        throw new ProgramFailure(JSON.stringify({ refused_total: parsed.error.issues.length, refused: parsed.error.issues.slice(0, 50).map(issue => ({
          path: issue.path.join(".") || "arguments", message: issue.code === "unrecognized_keys"
            ? "Unexpected field. Use only the fields for this action." : hints[String(issue.path.at(-1))] ?? "Invalid import argument.",
        })) }));
      }
      throw new ProgramFailure();
    }
    const issue = parsed.error.issues[0];
    throw new InvalidWorkout([issue.path.join("."), issue.message].filter(Boolean).join(" — "));
  }
  const { revision, routines, restore_previous } = parsed.data;
  if (choices.filter(key => parsed.data[key] !== undefined).length !== 1) {
    throw new InvalidWorkout("Supply revision and exactly one of routines, restore_previous, memo, tip or program.");
  }
  if (parsed.data.program) {
    if (!timezone) throw new ProgramFailure();
    return writeProgram(db, revision, parsed.data.program, timezone);
  }
  if (parsed.data.memo || parsed.data.tip) return saveWriting(db, parsed.data);
  const current = await load(db);
  if (current.revision !== revision) throw new InvalidWorkout(stale);
  if (restore_previous && current.previous && current.previous.revision !== revision - 1) {
    throw new InvalidWorkout("Routines changed since the backup. Review phone edits and reconcile manually.");
  }
  const page = routines ? replace(current.page, entries(current.page, routines)) : restore(current.page, current.previous?.page);
  try {
    const saved = await db.rest<number>("rpc/dayframe_save_workout_routines", {}, "POST", { expected: revision, page });
    if (saved !== revision + 1) throw new InvalidWorkout(stale);
    return { revision: saved };
  } catch (error) {
    if (error instanceof ApiProblem && error.status === 409) throw new InvalidWorkout(stale);
    throw error;
  }
}
