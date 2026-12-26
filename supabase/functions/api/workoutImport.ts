import { equalData } from "../../../packages/shared/dayChanges.ts";
import {
  byteLimit, bytesOf, encodeProgramPage, indexKey, inspectTemplate, type PlanCounts, type ProgramIndex,
  programKeyKind, programLimits, type ProgramTemplate, readProgramPage, templateKey,
} from "../../../packages/shared/workoutProgram.ts";
import { emptyIndex, registerProgram } from "../../../packages/shared/workoutProgress.ts";
import type { ImportInput as Input } from "./workoutProgram.ts";

type Row = { revision: number; payload: unknown };
type Exchange = {
  read(key: string): Promise<Row | undefined>;
  save(key: string, revision: number, raw: string | null): Promise<boolean>;
  fail(message: string): never;
};

// Fixed owner-only keys, outside the phone's page namespace. No per-request
// keys, no visible partial templates. Only the upload contains plan data.
const uploadKey = "dayframe-mcp-workout-upload-v1";
const claimKey = "dayframe-mcp-workout-save-v1";
const changed = "Index revision changed. Read get_workout_routines view programs and reconcile before retrying.";
const full = "Limit of " + programLimits.templates + " workout programs reached. Nothing was deleted. Activate an existing program instead.";
const uploadChanged = "Upload changed. Use the last upload_revision, the same template header and the next day offset.";
type Claim = { version: 1; revision: number; program_id: string; activate: boolean; upload_revision?: number; started: number };
type Upload = { version: 1; total_days: number; offset: number; upload_revision?: number; template: ProgramTemplate };
function stored<T extends Claim | Upload>(row: Row | undefined, valid: (value: T) => boolean, db: Exchange) {
  if (!row || row.payload === null) return;
  try {
    if (typeof row.payload === "string") {
      const value = JSON.parse(row.payload) as T;
      if (value.version === 1 && valid(value)) return value;
    }
  } catch { /* Never include the rejected input in a tool error. */ }
  return db.fail("Unreadable workout transfer. Do not overwrite.");
}
function draft(value: Upload) {
  inspectTemplate(value.template, () => { throw new Error(); }, true);
  return Number.isInteger(value.total_days) && value.total_days >= 48 && value.total_days <= 72 &&
    Number.isInteger(value.offset) && value.offset >= 0 && value.offset < value.template.days.length &&
    (value.upload_revision === undefined || (Number.isSafeInteger(value.upload_revision) && value.upload_revision > 0)) &&
    value.template.days.length <= value.total_days && bytesOf(JSON.stringify(value.template)) <= programLimits.templateBytes;
}
function claim(value: Claim) {
  return Number.isSafeInteger(value.revision) && value.revision >= 0 && Number.isSafeInteger(value.started) &&
    typeof value.activate === "boolean" && typeof value.program_id === "string" && programKeyKind(templateKey(value.program_id)) === "template" &&
    (value.upload_revision === undefined || (Number.isSafeInteger(value.upload_revision) && value.upload_revision > 0));
}

// Only compare submitted data. Never send a stored template back in a refusal.
function samePart(plan: ProgramTemplate, part: ProgramTemplate, offset: number) {
  return equalData({ ...plan, days: plan.days.slice(offset) }, part);
}
const directions = /^(?:(?:low[- ]intensity\s+)?cardio|rest|stretch(?:ing)?|options?|optional|choice)\b|^(?:저강도\s*)?유산소|^(?:휴식|휴무|스트레칭|선택|옵션)/i;

export async function importProgram(expected: number, input: Input, book: ReadonlyMap<string, Row>, db: Exchange) {
  const revision = book.get(indexKey)?.revision ?? 0;
  function readPage(key: string) {
    try { return readProgramPage(key, book.get(key)?.payload as string); }
    catch { return db.fail("Unreadable workout " + (key === indexKey ? "index" : "template") + ". Do not overwrite."); }
  }
  const index = book.has(indexKey) ? readPage(indexKey) as ProgramIndex : emptyIndex();
  const staging = input.action === "import_part";
  const activate = !staging && input.activate === true;
  const refused: { path: string; message: string }[] = [];
  const refuse = (path: string, message: string) => { refused.push({ path, message }); };
  const per_day: PlanCounts[] = [];
  const review = { days: per_day, isGuidance: (s: string) => directions.test(s.normalize("NFKC").trim()) };
  function result() {
    const sum = (key: keyof PlanCounts) => per_day.reduce((n, d) => n + d[key], 0);
    const summary = { blocks: new Set(per_day.map(d => d.block)).size, weeks: new Set(per_day.map(d => d.block + "/" + d.week)).size,
      days: per_day.length, optional_days: per_day.filter(d => d.day >= 5).length, exercises: sum("exercises"), sets: sum("sets"),
      notes: sum("notes"), guidance: sum("guidance"), choices: sum("choices"), per_day };
    const report = { revision, valid: !refused.length, preview_only: !!input.preview_only, summary, refused };
    if (refused.length && !input.preview_only) db.fail(JSON.stringify({ revision, refused }));
    return report;
  }

  if (!staging && (input.template === undefined ? !input.program_id || !input.upload_revision
    : input.program_id !== undefined || input.upload_revision !== undefined)) {
    refuse("program", "Supply either the whole template or both program_id and upload_revision for a completed upload.");
    return result();
  }
  const pending = staging || input.upload_revision ? await db.read(uploadKey) : undefined;
  const upload = stored(pending, draft, db);
  const previous = upload?.template;
  const marker = staging ? undefined : await db.read(claimKey);
  const last = stored(marker, claim, db);
  const replayId = last && last.revision === expected && last.activate === activate && (index.activeId === last.program_id) === activate &&
    last.upload_revision === input.upload_revision && revision === expected + 1 && index.programs.at(-1)?.id === last.program_id
    ? last.program_id : undefined;
  let value = input.template;
  if (staging) {
    inspectTemplate(value, refuse, true, review);
    if (refused.length) return result();
    per_day.length = 0;
    const part = value as ProgramTemplate;
    if (previous && upload?.total_days === input.total_days && input.offset === upload.offset &&
      input.upload_revision === upload.upload_revision && samePart(previous, part, input.offset) && expected === revision && !input.preview_only)
      return { revision, upload_revision: pending!.revision, received: previous.days.length, total_days: input.total_days };
    if (input.upload_revision !== (upload ? pending?.revision : undefined)) {
      refuse("upload_revision", upload ? uploadChanged + " To restart this upload explicitly, use offset 0 and upload_revision " + pending!.revision + "." : uploadChanged);
    } else if (input.offset) {
      if (!previous || previous.days.length !== input.offset) refuse("offset", "Use the received day count as the next offset.");
      else if (upload?.total_days !== input.total_days) refuse("total_days", "Keep the original total_days throughout the upload.");
      else if (!equalData({ ...previous, days: [] }, { ...part, days: [] }))
        refuse("template", "Upload changed. Repeat the original template header exactly.");
      else value = { ...previous, days: [...previous.days, ...part.days] };
    }
    if (input.offset + part.days.length > input.total_days) refuse("total_days", "This part exceeds the declared day count.");
  } else if (input.upload_revision) {
    if (replayId && replayId === input.program_id) {
      value = readPage(templateKey(replayId));
    } else if (!previous || pending?.revision !== input.upload_revision || previous.id !== input.program_id) {
      refuse("upload_revision", uploadChanged);
      return result();
    } else {
      value = previous;
      if (previous.days.length !== upload!.total_days) refuse("total_days", "Send all declared days before importing.");
    }
  }
  const plan = value as ProgramTemplate;
  const incomplete = staging && plan.days.length < input.total_days;
  inspectTemplate(value, refuse, incomplete, review);
  if (staging && 48 + per_day.filter(d => d.day >= 5).length > input.total_days)
    refuse("total_days", "Include all 48 required days in addition to the optional days.");
  if (!refused.length && bytesOf(JSON.stringify(plan)) > programLimits.templateBytes)
    refuse("template", "Template exceeds " + programLimits.templateBytes + " UTF-8 bytes.");
  if (refused.length) return result();
  const key = templateKey(plan.id);
  const prior = book.get(key);
  const same = !!prior && equalData(readPage(key), plan);
  async function finish(revision: number, activeId: string | null) {
    if (input.upload_revision && pending?.revision === input.upload_revision)
      await db.save(uploadKey, input.upload_revision, null).catch(() => false);
    return { revision, program_id: plan.id, activeId };
  }
  if (!staging && replayId === plan.id && same && !input.preview_only) return finish(revision, index.activeId);
  if (expected !== revision) refuse("revision", changed);
  if (index.programs.some(p => p.id === plan.id) || (prior && !same))
    refuse("template.id", "Program ID already exists. Use a new ID for a new plan or activate the existing program.");
  if (activate && index.otherActiveIds?.length) refuse("activate", "Resolve the conflicting active programs on the phone first.");
  const templates = [...book.keys()].filter(k => programKeyKind(k) === "template").length;
  if (index.programs.length >= programLimits.templates || templates + Number(!prior) > programLimits.templates) refuse("template", full);
  if (refused.length) return result();

  // Even a partial upload has to fit alongside the existing pages. Only
  // complete plans can advance to the shared registration and page encoder.
  const raw = incomplete ? JSON.stringify(plan) : encodeProgramPage(key, plan);
  const next = incomplete ? index : registerProgram(index, plan, crypto.randomUUID(), activate);
  let listing: string;
  try { listing = encodeProgramPage(indexKey, next); }
  catch {
    refuse("index", "The updated index would exceed its page limit.");
    return result();
  }
  const proposed = new Map(book).set(key, prior ?? { revision: 1, payload: raw })
    .set(indexKey, { revision: expected + 1, payload: listing });
  let bytes = 0;
  for (const [k, row] of proposed) {
    const size = bytesOf(row.payload as string);
    if (size > byteLimit(k)) refuse("account", "An existing workout page exceeds its byte limit.");
    bytes += size;
  }
  if (proposed.size > programLimits.pages) refuse("account", "Workout page limit reached.");
  if (bytes > programLimits.accountBytes) refuse("account", "Workout account byte limit exceeded.");
  if (staging) {
    if (input.preview_only || refused.length) return result();
    const upload = JSON.stringify({ version: 1, total_days: input.total_days, offset: input.offset, upload_revision: input.upload_revision, template: plan });
    const before = pending?.revision ?? 0;
    if (!await db.save(uploadKey, before, upload)) db.fail(uploadChanged);
    return { revision, upload_revision: before + 1, received: plan.days.length, total_days: input.total_days };
  }

  // The exchange compares keys independently. Reserve this index revision
  // before competing imports can both consume the last template slot. A lost
  // response can resume the same ID. Bound an abandoned reservation in time.
  const started = Date.now();
  if (last && last.revision >= expected && (last.program_id !== plan.id || last.activate !== activate ||
    last.upload_revision !== input.upload_revision) && started - last.started < 120_000)
    refuse("revision", "Another program import is in progress. Read view programs again before retrying.");
  if (input.preview_only || refused.length) return result();
  const intent = JSON.stringify({ version: 1, revision, program_id: plan.id, activate, upload_revision: input.upload_revision, started });
  if (!await db.save(claimKey, marker?.revision ?? 0, intent) || ((await db.read(indexKey))?.revision ?? 0) !== expected)
    db.fail(changed);
  if (input.upload_revision && (await db.read(uploadKey))?.revision !== input.upload_revision) db.fail(uploadChanged);
  // Same order as canSendProgramPage on the phone. A complete but unlisted
  // template is safe to reuse only when it is exactly the submitted one.
  if (!prior && !await db.save(key, 0, raw)) db.fail("Program template changed. Check the program ID and retry.");
  if (!await db.save(indexKey, expected, listing)) db.fail(changed);
  return finish(expected + 1, next.activeId);
}
