import { z } from "zod";
import {
  archive, type Entry, exerciseInfo, type File as Page, lift, openDraft, readWorkout, routinesKey, validKg, validReps,
} from "../../../packages/shared/workout.ts";
import { ApiProblem, type Supabase } from "./http.ts";

const backupKey = "dayframe-workout-previous-v1";
const stale = "Revision changed. Call get_workout_routines again, reconcile edits and use its revision.";
export class InvalidWorkout extends Error {}

const text = z.string().refine(s => !s.includes("\0") && !/[\uD800-\uDFFF]/u.test(s), "Expected valid text without NUL");
const name = text.regex(/\S/, "Name must not be blank");
const exercise = z.strictObject({
  // exerciseInfo only splits after a nonempty name. Check offset zero too.
  name: name.refine(s => exerciseInfo(" " + s).name === " " + s, "Put 비고 in note, separate from the exercise name"),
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
const input = z.strictObject({
  revision: z.int().nonnegative().lt(Number.MAX_SAFE_INTEGER).describe("Current revision from get_workout_routines"),
  routines: z.array(routine).optional(),
  restore_previous: z.literal(true).optional(),
});
const { $schema: _dialect, ...schema } = z.toJSONSchema(input, { io: "input" });
export const workoutSchema = { ...schema, oneOf: [{ required: ["routines"] }, { required: ["restore_previous"] }] };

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
    id, name, blocks: blocks.map(group => group.map(([label, sets]) => ({
      ...exerciseInfo(label), sets: sets.map(([kg, reps, seconds]) => ({ kg, reps, seconds })),
    }))),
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
  // Restore even the old tombstone positions. IDs created since then must
  // remain retired, and the phone may have saved more alternate orders.
  const prior = new Set(previous.rows.map(r => r.id));
  const removed = page.rows.filter(r => !prior.has(r.id)).map(tombstone);
  return readPage({ ...page, rows: [...previous.rows, ...removed] });
}

export async function setWorkoutRoutines(db: Supabase, args: unknown) {
  const parsed = input.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new InvalidWorkout([issue.path.join("."), issue.message].filter(Boolean).join(" — "));
  }
  const { revision, routines, restore_previous } = parsed.data;
  if (!!routines === !!restore_previous) throw new InvalidWorkout("Supply revision and either routines or restore_previous set to true.");
  const current = await load(db);
  if (current.revision !== revision) throw new InvalidWorkout(stale);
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
