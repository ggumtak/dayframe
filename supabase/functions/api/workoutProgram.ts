import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import { monthKey, readWorkout } from "../../../packages/shared/workout.ts";
import { editLog, matchRegular, moveProgram, programPosition, regularLog, type SetPatch, startProgramLog } from "../../../packages/shared/workoutActions.ts";
import {
  bytesOf, dayKey, type DayRef, encodeProgramPage, indexKey, type Item, logKey, maxKey, type OneRM, type ProgramIndex,
  programKeyKind, programLimits, programPrefix, type ProgramRows, type ProgramTemplate, type Readiness,
  readinessKey, readProgramPage, type SessionExtra, type SessionLog, templateKey,
} from "../../../packages/shared/workoutProgram.ts";
import { activateProgram, emptyIndex } from "../../../packages/shared/workoutProgress.ts";
import { importProgram } from "./workoutImport.ts";
import type { Supabase } from "./http.ts";

// All requests, including reads, go through requirePersonal in mcp.ts. Never
// interpolate user input, validator issues or a storage exception into errors.
export class ProgramFailure extends Error {
  constructor(message = "Invalid, conflicting or changed workout data. Read the program and record revisions again.") { super(message); }
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new ProgramFailure();
}
const id = z.string().min(1).max(512);
const program_id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const block = z.int().min(1).max(3);
const day = z.strictObject({ block, week: z.int().min(1).max(4), day: z.int().min(1).max(6) });
const name = z.string().min(1).max(programLimits.name);
const date = z.iso.date();
const revision = z.int().nonnegative().lt(Number.MAX_SAFE_INTEGER);
const score = z.int().min(1).max(10).optional();
const kg = z.number().positive().max(2000).optional();
const slot = { block: z.int().nonnegative(), exercise: z.int().nonnegative(), name };
const kind = z.enum(["work", "top", "backoff", "warmup"]).optional();
const rpe = z.number().min(1).max(10).multipleOf(0.5).nullable().optional();
const set = { set: z.int().positive().max(programLimits.sets), rpe, kind };
const result = { ...set, kg: z.string().max(16).optional(), reps: z.string().max(9).optional(),
  seconds: z.int().positive().max(86400).optional() };
const cursor = { program_id, cursor_id: id };
// Publish the shape in tools/list, but inspect the original template with
// the shared page validator so a bad item doesn't hide the other days.
const text = z.string().min(1).max(programLimits.text);
const count = z.int().min(1).max(9999);
const group = z.strictObject({
  id, kind: kind.unwrap(), sets: set.set,
  reps: z.union([count, z.strictObject({ min: count, max: count }), z.strictObject({ seconds: result.seconds.unwrap() })]).nullable(),
  targetRpe: rpe.unwrap(), restSeconds: z.int().min(0).max(86400).optional(),
  amrap: z.literal(true).optional(), perSide: z.literal(true).optional(), targetRir: z.number().min(0).max(10).multipleOf(0.5).optional(),
  rawReps: text.optional(), rawRpe: text.optional(), rawLabel: text.optional(),
  rawRest: text.optional().describe("Checked against restSeconds. Only the seconds are stored."),
});
const { $schema: _dialect, ...shape } = z.toJSONSchema(z.strictObject({
  version: z.literal(1), id: program_id, name, importedAt: z.int().nonnegative().describe("Unix milliseconds"),
  home: z.strictObject({ goals: text.optional(), nutritionTargets: text.optional() }).optional(),
  days: z.array(day.extend({
    optional: z.boolean(),
    items: z.array(z.union([
      z.strictObject({ id, type: z.literal("exercise"), name, groups: z.array(group).min(1).max(programLimits.sets), note: text.optional() }),
      z.strictObject({ id, type: z.enum(["note", "guidance", "choice"]), text }),
    ])).min(1).max(programLimits.items),
  })).min(48).max(72),
}), { io: "input" });
const template = z.unknown().meta(shape);
export const programInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("import"), template, activate: z.boolean().optional(), preview_only: z.boolean().optional() }),
  z.strictObject({ action: z.literal("activate"), program_id: program_id.nullable().describe("null returns to split routines") }),
  z.strictObject({ action: z.literal("jump"), ...cursor, day }),
  z.strictObject({ action: z.literal("advance"), ...cursor, session_id: id, log_revision: revision }),
  z.strictObject({ action: z.literal("readiness"), date, bodyweightKg: kg, overall: score, sleep: score,
    nutrition: score, motivation: score, confidence: score, stress: score, fatigue: score }),
  z.strictObject({ action: z.literal("max"), date, benchKg: kg, squatKg: kg, deadliftKg: kg }),
  z.strictObject({ action: z.literal("record"), ...cursor, index_revision: revision, date, ...slot, ...result }),
  z.strictObject({ action: z.literal("set"), program_id, session_id: id, ...slot, ...result }),
  z.strictObject({ action: z.literal("memo"), program_id, session_id: id, ...slot, memo: z.string().min(1).max(200) }),
  z.strictObject({ action: z.literal("routine_set"), date, session_id: id, month_revision: revision, ...slot, ...set }),
]);
export type ImportInput = Extract<z.infer<typeof programInput>, { action: "import" }>;

const view = z.discriminatedUnion("view", [
  z.strictObject({ view: z.literal("programs") }),
  z.strictObject({ view: z.literal("day"), program_id: program_id.optional(), day: day.optional() }),
]);
const personal = z.discriminatedUnion("area", [
  z.strictObject({ area: z.literal("workout_program"), program_id: program_id.optional(), block: block.optional(),
    name: name.optional(), offset: z.int().nonnegative().optional() }),
  z.strictObject({ area: z.literal("workout_readiness"), date }),
  z.strictObject({ area: z.literal("workout_1rm") }),
  z.strictObject({ area: z.literal("workout_sets"), date }),
]);
export const programAreas = personal.options.map(o => o.shape.area.value);
export const programViewSchema = z.toJSONSchema(z.strictObject({
  view: z.enum(["programs", "day"]).optional(), program_id: program_id.optional(), day: day.optional(),
}), { io: "input" }).properties;
type Row = { revision: number; payload: unknown };
type Book = Map<string, Row>;
function rev(book: Book, key: string) { return book.get(key)?.revision ?? 0; }

// Only explicit program requests enumerate shards. Page the opaque values in
// key order so PostgREST's row cap cannot silently omit the last log page.
// A write counts the complete namespace for the same byte cap as the phone.
async function pages(db: Supabase, prefix = programPrefix): Promise<Book> {
  const book: Book = new Map();
  let total = 0;
  for (;;) {
    const rows = await db.rest<(Row & { record_key: string })[]>("dayframe_account_records", {
      select: "record_key,revision,payload", record_key: "like." + prefix + "*",
      order: "record_key.asc", offset: String(book.size), limit: "32",
    });
    for (const row of rows) {
      const key = row.record_key;
      check(key.startsWith(prefix) && programKeyKind(key) && !book.has(key) &&
        Number.isSafeInteger(row.revision) && row.revision > 0 && typeof row.payload === "string");
      total += bytesOf(row.payload);
      if (total > programLimits.accountBytes) throw new ProgramFailure("Workout account byte limit exceeded.");
      if (book.size >= programLimits.pages) throw new ProgramFailure("Workout page limit exceeded.");
      book.set(key, row);
    }
    if (rows.length < 32) return book;
  }
}

// Imports count every key, including templates the phone hasn't listed yet.
// The service may cap a page below the requested size. Don't fetch history
// just to discover how many pages exist.
async function programKeys(db: Supabase) {
  const keys = new Set<string>();
  for (;;) {
    const rows = await db.rest<{ record_key: string }[]>("dayframe_account_records", {
      select: "record_key", record_key: "like." + programPrefix + "*",
      order: "record_key.asc", offset: String(keys.size), limit: "256",
    });
    if (!rows.length) return keys;
    for (const { record_key } of rows) {
      check(programKeyKind(record_key) && !keys.has(record_key));
      keys.add(record_key);
      if (keys.size > programLimits.pages) throw new ProgramFailure("Workout page limit exceeded.");
    }
  }
}

async function load(db: Supabase, ...keys: string[]): Promise<Book> {
  const rows = await db.rest<(Row & { record_key: string })[]>("dayframe_account_records", {
    select: "record_key,revision,payload", record_key: keys.length === 1 ? "eq." + keys[0] : "in.(" + keys.join(",") + ")",
  });
  const book: Book = new Map();
  for (const row of rows) {
    check(keys.includes(row.record_key) && !book.has(row.record_key) && Number.isSafeInteger(row.revision) && row.revision > 0);
    book.set(row.record_key, row);
  }
  return book;
}
async function one(db: Supabase, key: string) {
  return (await load(db, key)).get(key);
}

function page<T>(book: Book, key: string): T | undefined {
  const row = book.get(key);
  if (!row) return;
  check(typeof row.payload === "string");
  return readProgramPage(key, row.payload) as T;
}
function records<T extends Item>(book: Book, key: string) {
  const value = page<ProgramRows<T>>(book, key) ?? { version: 1, rows: [] };
  check(!value.conflicts?.length);
  return value.rows.filter((r): r is T => !("deleted" in r));
}
function logs<T extends SessionLog>(book: Book, regular = false) {
  return [...book.keys()].filter(k => programKeyKind(k) === (regular ? "extra" : "log"))
    .flatMap(key => records<T>(book, key).map(log => ({ key, log, revision: rev(book, key) })));
}
function findLog(book: Book, program: string, session: string) {
  const matches = logs<SessionLog>(book).filter(r => r.log.program?.id === program && r.log.id === session);
  check(matches.length === 1);
  return matches[0];
}
function destination(book: Book, time: number, regular = false) {
  for (let part = 0; part < programLimits.pages; part++) {
    const key = logKey(time, part, regular);
    const row = book.get(key);
    if (!row) return key;
    if (bytesOf(row.payload as string) < programLimits.pageBytes / 2 &&
        records(book, key).length < programLimits.rows) return key;
  }
  throw new ProgramFailure();
}
function selection(book: Book, id?: string) {
  const index = page<ProgramIndex>(book, indexKey) ?? emptyIndex();
  const selected = id ?? index.activeId;
  check(selected);
  const template = page<ProgramTemplate>(book, templateKey(selected));
  check(template);
  return { index, template, ...programPosition(index, template) };
}
export async function readProgram(db: Supabase, args: unknown) {
  const parsed = view.safeParse(args);
  check(parsed.success);
  const book = await load(db, indexKey);
  const index = page<ProgramIndex>(book, indexKey) ?? emptyIndex();
  const revision = rev(book, indexKey);
  if (parsed.data.view === "programs") return { revision, ...index };
  const id = parsed.data.program_id ?? index.activeId;
  check(id);
  const key = templateKey(id);
  const row = await one(db, key);
  check(row);
  book.set(key, row);
  const { template, cursor } = selection(book, id);
  const ref = parsed.data.day ?? cursor.next;
  const plan = ref && template.days.find(d => dayKey(d) === dayKey(ref as DayRef));
  check(!ref || plan);
  return { revision, program_id: id, cursor_id: cursor.cursorId, next: cursor.next, day: plan };
}

async function routineMonth(db: Supabase, day: string, book: Book) {
  const key = monthKey(Date.parse(day));
  const current = await one(db, key);
  const rows = current ? readWorkout(key, current.payload).rows : [];
  const extras = logs<SessionExtra>(book, true);
  return { revision: current?.revision ?? 0, rows: rows.flatMap(entry => {
    if ("deleted" in entry) return [];
    const saved = extras.filter(r => r.log.id === entry.id);
    check(saved.length <= 1);
    const extra = saved[0] && matchRegular(saved[0].log, entry);
    check(!saved.length || extra);
    const target = saved[0]?.key ?? destination(book, entry.start, true);
    return [{ entry, extra, target, revision: rev(book, target) }];
  }) };
}

export async function readProgramRecord(db: Supabase, args: unknown) {
  const parsed = personal.safeParse(args);
  check(parsed.success);
  const a = parsed.data;
  if (a.area === "workout_sets") {
    const book = await pages(db, logKey(Date.parse(a.date), 0, true).slice(0, -1));
    const month = await routineMonth(db, a.date, book);
    return { area: a.area, month_revision: month.revision, value: month.rows.map(({ entry, extra, revision }) => ({
      session_id: entry.id, started_at: new Date(entry.start).toISOString(), revision, name: entry.name,
      blocks: (extra ?? regularLog(entry, a.date)).blocks,
    })) };
  }
  if (a.area !== "workout_program") {
    const key = a.area === "workout_1rm" ? maxKey : readinessKey(a.date);
    const book = await load(db, key);
    const rows = records<Readiness | OneRM>(book, key);
    return { area: a.area, revision: rev(book, key), value: a.area === "workout_1rm" ? rows : rows.filter(r => r.date === a.date) };
  }
  const book = await pages(db, programPrefix + "log-");
  const index = await load(db, indexKey);
  const selected = a.program_id ?? page<ProgramIndex>(index, indexKey)?.activeId;
  check(selected);
  const { template, cursor } = selection(new Map([...index, ...await load(db, templateKey(selected))]), selected);
  const block = a.block ?? cursor.next?.block ?? 3;
  const rows = logs<SessionLog>(book).filter(({ log }) => log.program?.id === selected && log.program.day.block === block)
    .sort((a, b) => b.log.start - a.log.start);
  const offset = a.offset ?? 0;
  const value = rows.map(({ log, revision }) => ({
    session_id: log.id, revision, date: log.date, day: log.program!.day, cursor_id: log.program!.expectedCursorId,
    exercises: log.blocks.flatMap((group, block) => group.flatMap((ex, exercise) =>
      !a.name || a.name === ex.name ? [{ block, exercise, ...ex }] : [])),
  })).filter(row => row.exercises.length);
  const plans = template.days.filter(d => d.block === block).map(d => ({
    week: d.week, day: d.day, exercises: d.items.flatMap(i => i.type === "exercise" && (!a.name || i.name === a.name)
      ? [{ name: i.name, groups: i.groups }] : []),
  }));
  return { area: a.area, program_id: selected, block, plans, index_revision: rev(index, indexKey),
    cursor_id: cursor.cursorId, record_revision: rev(book, destination(book, Date.now())),
    value: value.slice(offset, offset + 12), next_offset: value.length > offset + 12 ? offset + 12 : null };
}

async function exchange(db: Supabase, key: string, expected: number, raw: string) {
  const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
    { known: {}, changes: [{ key, revision: expected, value: raw }] });
  const saved = rows[0] ?? await one(db, key);
  return saved?.revision === expected + 1 && saved.payload === raw;
}

async function write(db: Supabase, book: Book, key: string, expected: number, value: ProgramIndex | ProgramRows) {
  check(expected === rev(book, key));
  const raw = encodeProgramPage(key, value);
  let total = bytesOf(raw);
  for (const [k, row] of book) if (k !== key) total += bytesOf(row.payload as string);
  check(total <= programLimits.accountBytes && (book.has(key) || book.size < programLimits.pages));
  check(await exchange(db, key, expected, raw));
  return { revision: expected + 1 };
}

async function put(db: Supabase, book: Book, key: string, expected: number, item: Item, create: boolean) {
  const pageData = page<ProgramRows>(book, key) ?? { version: 1, rows: [] };
  check(!pageData.conflicts?.length && pageData.rows.some(r => r.id === item.id) !== create);
  const rows = create ? [...pageData.rows, item] : pageData.rows.map(r => r.id === item.id ? item : r);
  return { ...await write(db, book, key, expected, { ...pageData, rows }), id: item.id };
}

type Timezone = string | (() => Promise<string>);
async function localDate(db: Supabase, timezone: Timezone) {
  const zone = typeof timezone === "string" ? timezone : await timezone();
  const pref = (await db.user()).user_metadata?.df1_personal_prefs_v1_dayStartHour;
  const hour = typeof pref === "string" && /^[0-9a-f]{8}:[0-9a-f]{8}\|[0-5]$/.test(pref) ? Number(pref.slice(-1)) : 0;
  return (ms: number) => {
    const time = Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);
    return time.toPlainDate().subtract({ days: time.hour < hour ? 1 : 0 }).toString();
  };
}

export async function writeProgram(db: Supabase, expected: number, input: z.infer<typeof programInput>, zone: Timezone) {
  if (input.action === "import") {
    return importProgram(expected, input, {
      read: keys => load(db, ...keys),
      keys: () => programKeys(db),
      save: (key, revision, raw) => exchange(db, key, revision, raw),
      fail: message => { throw new ProgramFailure(message); },
    });
  }
  // A phone can move the cursor while the time zone request is in flight.
  if (input.action === "record" && typeof zone === "function") zone = await zone();
  const book = await pages(db);
  if (input.action === "readiness" || input.action === "max") {
    const { action, ...values } = input;
    const key = action === "max" ? maxKey : readinessKey(values.date);
    check(Object.keys(values).length > 1);
    return put(db, book, key, expected, { ...values, id: crypto.randomUUID() } as Readiness | OneRM, true);
  }
  if (input.action === "routine_set") {
    const month = await routineMonth(db, input.date, book);
    const row = month.rows.find(r => r.entry.id === input.session_id);
    check(row && month.revision === input.month_revision && (input.kind || input.rpe !== undefined));
    const log = row.extra ?? regularLog(row.entry, (await localDate(db, zone))(row.entry.start));
    const next = editLog(log, input.block, input.exercise, input.name, input as SetPatch);
    check("basis" in next && equalData(next.basis, row.entry));
    return put(db, book, row.target, expected, next, !row.extra);
  }
  if (input.action === "memo" || input.action === "set") {
    const { log, key } = findLog(book, input.program_id, input.session_id);
    const next = editLog(log, input.block, input.exercise, input.name, input as SetPatch);
    return put(db, book, key, expected, next, false);
  }
  if (input.action === "activate") {
    const index = page<ProgramIndex>(book, indexKey) ?? emptyIndex();
    const revision = rev(book, indexKey);
    if (input.program_id === index.activeId && expected <= revision && !index.otherActiveIds?.length)
      return { revision, activeId: index.activeId };
    if (expected !== revision) throw new ProgramFailure(JSON.stringify({
      revision, activeId: index.activeId, message: "Selection may have changed. Check view programs and let the owner choose.",
    }));
    check(!index.otherActiveIds?.length);
    const next = input.program_id === null
      ? activateProgram(index, null)
      : moveProgram(index, selection(book, input.program_id).template, { action: "activate" });
    return { ...await write(db, book, indexKey, expected, next), activeId: next.activeId,
      ...(next.activeId !== index.activeId && { previousActiveId: index.activeId }) };
  }
  const { template, index, cursor } = selection(book, input.program_id);
  check(input.cursor_id === cursor.cursorId);
  if (input.action === "record") {
    const dateOf = await localDate(db, zone);
    const now = Date.now();
    check(input.index_revision === rev(book, indexKey) && input.date === dateOf(now) && (input.reps || input.seconds));
    if (cursor.lastSessionId) {
      const last = findLog(book, template.id, cursor.lastSessionId).log;
      check(last.date !== input.date && dateOf(last.end) !== input.date);
    }
    check(!logs<SessionLog>(book).some(({ log }) => log.program?.id === template.id &&
      log.program.expectedCursorId === cursor.cursorId));
    check(cursor.next);
    const log = startProgramLog(index, template, input.date, now, "B" + cursor.next.block + " W" + cursor.next.week + "D" + cursor.next.day);
    const next = editLog(log, input.block, input.exercise, input.name, input as SetPatch);
    return put(db, book, destination(book, now), expected, next, true);
  }
  let next: ProgramIndex;
  if (input.action === "advance") {
    const row = findLog(book, template.id, input.session_id);
    check(row.revision === input.log_revision);
    next = moveProgram(index, template, { action: "advance", log: row.log });
  } else {
    next = moveProgram(index, template, { action: "jump", day: input.day as DayRef });
  }
  return write(db, book, indexKey, expected, next);
}
