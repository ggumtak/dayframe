import { equalData } from "../../../packages/shared/dayChanges.ts";
import { plannedLog } from "../../../packages/shared/workoutActions.ts";
import { compact, durationSeconds, groupKind, plannedDay, prescription } from "../../../packages/shared/workoutPlan.ts";
import {
  byteLimit, bytesOf, encodeProgramDraft, encodeProgramPage, type ExerciseGroups, indexKey, inspectTemplate, logKey,
  type PlanCounts, type ProgramDay, type ProgramIndex, programKeyKind, programLimits, type ProgramTemplate,
  readProgramPage, templateKey,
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
const maxStored = 20;

type Problem = { path: string; message: string };
const maxProblems = 50;
const mismatch = "The phone cannot match this text. First correct the structured target from the workbook (e.g. 3x8 → sets:3, reps:8), then omit the raw field.";

function guidance(name: string) {
  const label = compact(name).replace(/^[a-z0-9][.)]/, "")
    .replace(/^\d+(?:minutes?|mins?|m|seconds?|secs?|s|분|초)|\(?\d+(?:minutes?|mins?|m|seconds?|secs?|s|분|초)\)?$/g, "");
  return /^(?:(?:low-?intensity|light)?cardio|treadmill|rest(?:day)?|stretch(?:ing)?|(?:options?|optional|choice)[a-z0-9]?|(?:저강도|가벼운)?유산소(?:운동)?|실내자전거|휴식일?|휴무|스트레칭|(?:선택사항|선택|옵션)[a-z0-9]?)$/.test(label);
}

// Measure the actual wire formats, including each copy of a group ID. Reserve
// a fixed 16 KiB for generated IDs, prior values and entered results so that
// preview and save agree regardless of the random IDs made during the check.
function generatedIds(exercises: ExerciseGroups[]) {
  return exercises.reduce((n, ex) => n + ex.id.length + ex.sets.reduce((m, s) => m + s.id.length, 0), 0);
}
function fits(encode: () => string, generated: number, limit: number) {
  try { return bytesOf(encode()) - generated + 16 * 1024 <= limit; }
  catch { return false; }
}
function daySize(id: string, day: ProgramDay) {
  const live = plannedDay(day, { id, day, expectedCursorId: "x".repeat(36) }, "2000-01-01", [], "x".repeat(programLimits.name));
  if (!live.exercises.length) return;
  const generated = live.draft.id.length + 2 * generatedIds(live.exercises);
  if (!fits(() => encodeProgramDraft(live), generated, programLimits.pageBytes))
    return "This running workout may exceed the phone's 256 KiB limit. Use shorter IDs without changing the plan.";
  // Recording may append to a page that is already almost half full.
  const log = plannedLog(day, live.program!, live.date, live.draft.start, live.draft.name);
  if (!fits(() => encodeProgramPage(logKey(log.start), { version: 1, rows: [log] }),
    log.id.length + generatedIds(log.blocks.flat()), programLimits.pageBytes / 2))
    return "The recorded workout may overflow a log page. Use shorter IDs without changing the plan.";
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
        const group = at + ".groups[" + k + "]";
        if ("rawRest" in g) {
          if (g.restSeconds === undefined || durationSeconds(g.rawRest as string, true) !== g.restSeconds)
            refuse(group + ".rawRest", mismatch);
          delete g.rawRest;
        }
        if (g.rawLabel && groupKind(g.rawLabel) !== g.kind) refuse(group + ".rawLabel", mismatch);
        if (!g.rawReps && !g.rawRpe) continue;
        const parsed = prescription(String(g.sets), g.rawReps ?? "", g.rawRpe ?? "")!;
        // The phone prefixes rawReps with sets ×. An independently readable
        // set count here would be displayed twice, even if the counts agree.
        if (g.rawReps && (/^\d+[x×](?:\d|amrap)/.test(compact(g.rawReps)) || !equalData(parsed.reps, g.reps) ||
          parsed.amrap !== g.amrap || parsed.perSide !== g.perSide || (parsed.rawReps && g.reps !== null)))
          refuse(group + ".rawReps", mismatch);
        if (g.rawRpe && (parsed.targetRpe !== g.targetRpe || parsed.targetRir !== g.targetRir))
          refuse(group + ".rawRpe", mismatch);
      }
    }
    if (!day.optional && !working) refuse(path + ".items", "A required day has no working set.");
    const issue = daySize(plan.id, day);
    if (issue) refuse(path, issue);
  }
}

// Count unseen pages at their v1 limits. Only read payloads while the upper
// bound is too high. Listing an existing template needs just the index delta.
async function quota(db: Exchange, keys: ReadonlySet<string>, key: string, bytes: number, creating: boolean) {
  const others = [...keys].filter(k => k !== indexKey && k !== key);
  if (others.length + 2 > programLimits.pages - (creating ? 16 : 0))
    return creating ? "Workout page limit too close. Leave room for personal records." : "Workout page limit exceeded.";
  const limit = programLimits.accountBytes - (creating ? 4 * 1024 * 1024 : 0);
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
  if (bytes > limit) return creating ? "Workout account size too close to 16 MiB. Imports leave 4 MiB of room for personal records."
    : "Workout account would exceed 16 MiB.";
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
  let activeId: string | null | undefined;
  function result() {
    const showLayout = refused.some(r => r.path.startsWith("template.days") && !r.path.includes(".groups"));
    const issues = { refused, refused_total, ...(showLayout && { layout }), ...(activeId !== undefined && { activeId }) };
    if (refused_total && !input.preview_only) db.fail(JSON.stringify({ revision, ...issues }));
    const sum = (key: keyof PlanCounts) => per_day.reduce((n, d) => n + d[key], 0);
    const summary = { blocks: new Set(per_day.map(d => d.block)).size, weeks: new Set(per_day.map(d => d.block + "/" + d.week)).size,
      days: per_day.length, optional_days: per_day.filter(d => d.day >= 5).length, exercises: sum("exercises"), sets: sum("sets"),
      notes: sum("notes"), guidance: sum("guidance"), choices: sum("choices"), per_day };
    return { revision, valid: !refused_total, preview_only: true, summary, ...issues, warnings, warnings_total };
  }

  inspectTemplate(input.template, refuse, per_day, true);
  if (refused_total) return result();
  // The original request can be reused. Strip checked rawRest hints from a
  // private copy before comparing or encoding the immutable v1 page.
  const plan = structuredClone(input.template) as ProgramTemplate;
  checkDays(plan, refuse, warn);
  if (refused_total) return result();

  const key = templateKey(plan.id);
  let raw: string;
  try { raw = encodeProgramPage(key, plan); }
  catch {
    refuse("template", "The plan exceeds 524,288 UTF-8 bytes. Stop and ask the user. Do not drop data.");
    return result();
  }
  const book = await db.read([indexKey, key]);
  function page(k: string) {
    try { return readProgramPage(k, book.get(k)?.payload as string); }
    catch { return db.fail("Unreadable workout " + (k === indexKey ? "index" : "template") + ". Do not overwrite."); }
  }
  revision = book.get(indexKey)?.revision ?? 0;
  const index = book.has(indexKey) ? page(indexKey) as ProgramIndex : emptyIndex();
  activeId = index.activeId;
  const prior = book.get(key);
  if (prior && !equalData(page(key), plan)) {
    refuse("template.id", "This ID holds a different plan. Use a new ID.");
    return result();
  }
  if (index.programs.some(p => p.id === plan.id)) {
    // A lost reply must never replay a switch or reset progress.
    if (!prior || expected > revision) refuse("revision", changed);
    if (input.preview_only && !refused_total) warn("template.id", "Already listed. Use activate to switch to this program.");
    if (input.preview_only || refused_total) return result();
    return { revision, program_id: plan.id, activeId: index.activeId };
  }
  if (revision !== expected) refuse("revision", changed);
  if (activate && (index.otherActiveIds?.length || index.otherProgress?.some(p => p.id === index.activeId)))
    refuse("activate", "Resolve the program conflict on the phone first.");
  if (refused_total) return result();

  const keys = await db.keys();
  const count = [...keys].filter(k => programKeyKind(k) === "template").length;
  if (!prior && count >= maxStored)
    refuse("template", count + " stored templates including unlisted ones. MCP adds only below " + maxStored
      + ". Activate a listed program or use split routines.");
  if (keys.has(indexKey) !== book.has(indexKey) || keys.has(key) !== !!prior ||
    index.programs.some(p => !keys.has(templateKey(p.id)))) refuse("revision", changed);
  if (refused_total) return result();

  if (prior) raw = prior.payload as string;
  let next: ProgramIndex;
  let listing: string;
  try {
    next = registerProgram(index, plan, crypto.randomUUID(), activate, prior ? programLimits.templates : maxStored);
    listing = encodeProgramPage(indexKey, next);
  } catch {
    refuse("index", "The updated index would exceed its page limit.");
    return result();
  }
  const problem = await quota(db, keys, key, bytesOf(raw) + bytesOf(listing), !prior);
  if (problem) refuse("account", problem);
  if (input.preview_only || refused_total) return result();

  // A cut between these writes leaves only an immutable, unlisted template.
  if (!prior && !await db.save(key, 0, raw)) db.fail("Retry the same plan or use a new ID for a different plan.");
  if (!await db.save(indexKey, revision, listing)) db.fail(changed);
  return { revision: revision + 1, program_id: plan.id, activeId: next.activeId, ...(activate && { previousActiveId: index.activeId }) };
}
