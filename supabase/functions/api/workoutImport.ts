import { equalData } from "../../../packages/shared/dayChanges.ts";
import { compact, plannedDay, prescription } from "../../../packages/shared/workoutPlan.ts";
import {
  byteLimit, bytesOf, encodeProgramDraft, encodeProgramPage, indexKey, inspectTemplate, type PlanCounts, type ProgramIndex,
  programKeyKind, programLimits, type ProgramTemplate, readProgramPage, templateKey,
} from "../../../packages/shared/workoutProgram.ts";
import { emptyIndex, registerProgram } from "../../../packages/shared/workoutProgress.ts";
import type { ImportInput } from "./workoutProgram.ts";

type Row = { revision: number; payload: unknown };
type Exchange = {
  read(keys: string[]): Promise<ReadonlyMap<string, Row>>;
  keys(): Promise<ReadonlySet<string>>;
  save(key: string, revision: number, raw: string): Promise<boolean>;
  fail(message: string): never;
};

const layout = "Only 3 blocks of 4 weeks with working sets on days 1–4 fit. Optional days 5–6 may be omitted. "
  + "If the sheet differs or labels disagree with position, stop and ask the user. Never copy weeks or add exercises.";
const changed = "Index revision changed. Read get_workout_routines view programs, reconcile and resend the original plan unchanged.";
const saveKey = "dayframe-mcp-workout-save-v1";
const maxStored = programLimits.templates - 2;
type Receipt = { id: string; previousActiveId: string | null; activate: boolean; indexRevision: number };

// One bounded compare-and-set record, with no workbook contents. The last
// ID owns the next insert until it appears in the index, across phone edits
// and timeouts. Earlier IDs retain the answer to a lost switch reply.
function receipts(row: Row | undefined, db: Exchange): Receipt[] {
  if (!row) return [];
  const id = (v: unknown) => typeof v === "string" && programKeyKind(templateKey(v)) === "template";
  try {
    const list = typeof row.payload === "string" && row.payload.length <= 2048 && JSON.parse(row.payload);
    if (Array.isArray(list) && list.length <= maxStored && list.every(r =>
      id(r?.id) && Object.keys(r).length === 4 && Number.isSafeInteger(r.indexRevision) && r.indexRevision >= 0 &&
      (r.previousActiveId === null || id(r.previousActiveId)) && typeof r.activate === "boolean")) return list;
  } catch { /* Never echo stored data. */ }
  return db.fail("Unreadable workout save record. Do not overwrite.");
}

type Problem = { path: string; message: string };
const maxProblems = 50;

function guidance(name: string) {
  const label = compact(name).replace(/^[a-z0-9][.)]/, "")
    .replace(/^\d+(?:minutes?|mins?|m|seconds?|secs?|s|분|초)|\(?\d+(?:minutes?|mins?|m|seconds?|secs?|s|분|초)\)?$/g, "");
  return /^(?:(?:low-?intensity|light)?cardio|treadmill|rest(?:day)?|stretch(?:ing)?|(?:options?|optional|choice)[a-z0-9]?|(?:저강도|가벼운)?유산소(?:운동)?|실내자전거|휴식일?|휴무|스트레칭|(?:선택사항|선택|옵션)[a-z0-9]?)$/.test(label);
}

// These checks are specific to new imports. Never narrow the v1 page reader.
function checkDays(plan: ProgramTemplate, refuse: (path: string, message: string) => void, warn: typeof refuse) {
  for (const [i, day] of plan.days.entries()) {
    const path = "template.days[" + i + "]";
    let working = false;
    for (const [j, item] of day.items.entries()) {
      if (item.type !== "exercise") continue;
      const at = path + ".items[" + j + "]";
      if (guidance(item.name)) warn(at + ".name", "This looks like guidance. Consider a note if it is not an exercise.");
      for (const [k, g] of item.groups.entries()) {
        if (g.kind !== "warmup") working = true;
        if (!g.rawReps && !g.rawRpe) continue;
        const parsed = prescription(String(g.sets), g.rawReps ?? "", g.rawRpe ?? "")!;
        const group = at + ".groups[" + k + "]";
        if (g.rawReps && (!equalData(parsed.reps, g.reps) || parsed.amrap !== g.amrap ||
          parsed.perSide !== g.perSide || (parsed.rawReps && g.reps !== null)))
          refuse(group + ".rawReps", "Displayed reps disagree with the set target. Check the sheet with the user.");
        if (g.rawRpe && (parsed.targetRpe !== g.targetRpe || parsed.targetRir !== g.targetRir))
          refuse(group + ".rawRpe", "Displayed effort disagrees with RPE or RIR. Check the sheet with the user.");
      }
    }
    if (!day.optional && !working) refuse(path + ".items", "A required day has no working set.");
    // Group IDs repeat per set. Device IDs occur twice (draft and metadata)
    // and vary in length. Budget 16 KiB for them and previous values so the
    // preview and save make the same decision.
    const live = plannedDay(day, { id: plan.id, day, expectedCursorId: "x".repeat(36) }, "2000-01-01", [], "x".repeat(programLimits.name));
    const generated = live.draft.id.length + 2 * live.exercises.reduce((n, ex) =>
      n + ex.id.length + ex.sets.reduce((m, s) => m + s.id.length, 0), 0);
    try {
      if (bytesOf(encodeProgramDraft(live)) - generated <= programLimits.pageBytes - 16 * 1024) continue;
    } catch { /* Oversized or unreadable by the phone. */ }
    refuse(path, "This running workout may exceed the phone's 256 KiB limit. Use shorter IDs without changing the plan.");
  }
}

// There is no byte-count column. Count unseen pages at their full v1 limits
// and measure batches only until we can prove there is 4 MiB of headroom.
async function quota(db: Exchange, keys: ReadonlySet<string>, key: string, bytes: number) {
  const others = [...keys].filter(k => k !== indexKey && k !== key);
  if (others.length + 2 > programLimits.pages - 16) return "Workout page limit too close. Leave room for personal records.";
  const limit = programLimits.accountBytes - 4 * 1024 * 1024;
  let remaining = others.reduce((n, k) => n + byteLimit(k), 0);
  while (bytes <= limit && bytes + remaining > limit) {
    const excess = bytes + remaining - limit;
    const batch = others.splice(0, Math.min(32, Math.ceil(excess / programLimits.pageBytes)));
    const rows = await db.read(batch);
    for (const k of batch) {
      const raw = rows.get(k)?.payload;
      if (typeof raw !== "string") return "Could not verify workout page sizes. Refresh and retry.";
      const size = bytesOf(raw);
      if (size > byteLimit(k)) return "An existing workout page exceeds its byte limit.";
      bytes += size;
      remaining -= byteLimit(k);
    }
  }
  if (bytes > limit) return "Workout account size too close to 16 MiB. Imports leave 4 MiB of room for personal records.";
}

export async function importProgram(expected: number, input: ImportInput, db: Exchange) {
  const refused: Problem[] = [], warnings: Problem[] = [], per_day: PlanCounts[] = [];
  let refused_total = 0, warnings_total = 0;
  // Keep a single budget, giving blockers priority over advisory messages.
  function refuse(path: string, message: string) {
    if (++refused_total > maxProblems) return;
    if (refused.length + warnings.length === maxProblems) warnings.pop();
    refused.push({ path, message });
  }
  function warn(path: string, message: string) {
    warnings_total++;
    if (refused.length + warnings.length < maxProblems) warnings.push({ path, message });
  }
  const activate = input.activate === true;
  let revision = expected;
  function result() {
    const issues = { refused, refused_total, ...(refused_total && { layout }) };
    if (refused_total && !input.preview_only) db.fail(JSON.stringify({ revision, ...issues }));
    const sum = (key: keyof PlanCounts) => per_day.reduce((n, d) => n + d[key], 0);
    const summary = { blocks: new Set(per_day.map(d => d.block)).size, weeks: new Set(per_day.map(d => d.block + "/" + d.week)).size,
      days: per_day.length, optional_days: per_day.filter(d => d.day >= 5).length, exercises: sum("exercises"), sets: sum("sets"),
      notes: sum("notes"), guidance: sum("guidance"), choices: sum("choices"), per_day };
    return { revision, valid: !refused_total, preview_only: true, summary, ...issues, warnings, warnings_total };
  }

  inspectTemplate(input.template, refuse, per_day);
  if (refused_total) return result();
  const plan = input.template as ProgramTemplate;
  if (bytesOf(JSON.stringify(plan)) > programLimits.templateBytes)
    refuse("template", "The plan exceeds 524,288 UTF-8 bytes. Stop and ask the user. Do not drop data.");
  else checkDays(plan, refuse, warn);
  if (refused_total) return result();

  const key = templateKey(plan.id);
  const book = await db.read([indexKey, key, saveKey]);
  function page(k: string) {
    try { return readProgramPage(k, book.get(k)?.payload as string); }
    catch { return db.fail("Unreadable workout " + (k === indexKey ? "index" : "template") + ". Do not overwrite."); }
  }
  revision = book.get(indexKey)?.revision ?? 0;
  const index = book.has(indexKey) ? page(indexKey) as ProgramIndex : emptyIndex();
  const marker = book.get(saveKey);
  const saves = receipts(marker, db);
  const last = saves.at(-1);
  const listed = (id: string) => index.programs.some(p => p.id === id);
  const prior = book.get(key);
  const same = prior && equalData(page(key), plan);
  if (listed(plan.id)) {
    const saved = saves.find(r => r.id === plan.id);
    if (same && saved?.activate === activate && expected <= revision && !input.preview_only)
      return { revision, program_id: plan.id, activeId: index.activeId, previousActiveId: saved.previousActiveId };
    refuse("template.id", "Program ID already exists. Activate the listed program or use a new ID for a different plan.");
  } else if (prior && !same) {
    refuse("template.id", "This ID holds a different, unlisted plan. Resend the original plan unchanged with its original activate setting and the latest revision. Then preview the correction with a new ID if space permits.");
  }
  // A reply can be lost before or after the immutable template is created.
  // Compare any saved contents above, then append to the latest index. Never
  // switch over a different active selection without a fresh request.
  const resuming = last?.id === plan.id && last.activate === activate && !listed(plan.id);
  if (revision !== expected && !(resuming && expected === last.indexRevision && expected < revision &&
    (!activate || index.activeId === last.previousActiveId))) refuse("revision", changed);
  if (activate && (index.otherActiveIds?.length || index.otherProgress?.some(p => p.id === index.activeId)))
    refuse("activate", "Resolve the program conflict on the phone first.");
  if (refused_total) return result();

  const keys = await db.keys();
  const count = [...keys].filter(k => programKeyKind(k) === "template").length;
  if (!(resuming && prior) && count >= maxStored)
    refuse("template", count + " stored templates including unlisted ones. MCP can add only when at most " + (maxStored - 1)
      + " are stored. Activate an existing program or use split routines. Nothing was deleted.");
  if (last && !listed(last.id) && !resuming)
    refuse("template.id", "Another import is unfinished. Resend its original plan unchanged with the same activate setting and latest revision first.");
  if (keys.has(indexKey) !== book.has(indexKey) || keys.has(key) !== !!prior ||
    index.programs.some(p => !keys.has(templateKey(p.id)))) refuse("revision", changed);
  if (refused_total) return result();

  const raw = encodeProgramPage(key, plan);
  const next = registerProgram(index, plan, crypto.randomUUID(), activate);
  let listing: string;
  try { listing = encodeProgramPage(indexKey, next); }
  catch {
    refuse("index", "The updated index would exceed its page limit.");
    return result();
  }
  const problem = await quota(db, keys, key, bytesOf(prior ? prior.payload as string : raw) + bytesOf(listing));
  if (problem) refuse("account", problem);
  if (input.preview_only || refused_total) return result();

  const receipt = { id: plan.id, previousActiveId: index.activeId, activate, indexRevision: expected };
  const history = [...saves.filter(r => r.id !== plan.id), receipt];
  if (!equalData(saves, history) && !await db.save(saveKey, marker?.revision ?? 0, JSON.stringify(history))) db.fail(changed);
  // Same order as the phone: create once, verify, then list with a separate
  // index comparison. A failed comparison never overwrites a phone edit.
  if (!prior && !await db.save(key, 0, raw)) db.fail("Program template changed. Check the ID and retry the original plan.");
  if (!await db.save(indexKey, revision, listing)) db.fail(changed);
  return { revision: revision + 1, program_id: plan.id, activeId: next.activeId, previousActiveId: index.activeId };
}
