import { Temporal } from "@js-temporal/polyfill";
import { readSettings } from "../../../packages/shared/accountSettings.ts";
import type { List, Wish } from "../../../packages/shared/bucket.ts";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import {
  addMistakeEntry, deleteMistakeEntry, joinDiaryText, linkMistakeTask, MAX_COMMITMENT_CHARS, MAX_DIARY_CHARS, MAX_FIX_PLAN_CHARS,
  MAX_MISTAKE_RAW_CHARS, type MistakeStoreState, setWeeklyCommitment, updateMistakeFixPlan, updateMistakeRawText,
} from "../../../packages/shared/diary.ts";
import {
  addDays, type Commitment, emptyPage, type Entry, type Item, type Link, NAME_LIMIT, type Page, type Practice, practicesKey,
  readPage, UNIT_LIMIT, weekOf, weeksKey,
} from "../../../packages/shared/growth.ts";
import {
  activeResolution, activeResolutionKey, type Insight, MAX_INSIGHT_CHARS, nextSelection, parseSelection, patchInsight,
} from "../../../packages/shared/insights.ts";
import { type Area, personalKey, personalValue, RecordError } from "../../../packages/shared/personalRecords.ts";
import { decodeRemote, safeFields } from "../../../packages/shared/preferenceFields.ts";
import { parseRecordDate, reviewSaturdayKey } from "../../../packages/shared/recordDate.ts";
import { checksKey, emptyChecks, mark, plan, readChecks, readFile, skinDay, skinKey } from "../../../packages/shared/skincare.ts";
import type { Habit, Task } from "../../../packages/shared/types.ts";
import {
  editPledge, editPractice, editSession, newPledge, newPractice, newSession, type PracticePatch, putItem, type SessionPatch, wholeText,
} from "../../../packages/shared/writingEdits.ts";
import { changedNote, ConfirmFailure, confirmHint, confirmToken, deleteStep, requireExpected } from "./deleteConfirmation.ts";
import type { Supabase } from "./http.ts";
import { logicalDay } from "./personalEdits.ts";
import { editRecord, isObject, type Read, type Row } from "./records.ts";

// The owner's private writing: 관찰일기, 깨달음/다짐, 실수노트, 버킷리스트, 성장 and skin checks. mcp.ts asks for the personal
// permission before it calls anything here. Text is saved whole or refused. A change to something that exists needs the
// revision it was read at, so words written on another device meanwhile are never replaced unseen. A new entry needs none:
// it lands on the newest record, and the same words sent again after a lost reply are found instead of saved twice.
type Args = Record<string, unknown>;
export interface WritingAccess {
  records<T>(run: (db: Supabase) => Promise<T>): Promise<T>;
  timezone(): Promise<string>;
  habits(): Promise<Habit[]>;
  /** Refuses an ID that is not a task. */
  task(id: string): Promise<Task>;
  dayStart(db: Supabase): Promise<number>;
}

export const writingAreas = ["thought", "insights", "mistakes", "bucket", "practices", "practice_day", "practice_week", "skin_checks"] as const;
type WritingArea = typeof writingAreas[number];
export const isWritingArea = (area: unknown): area is WritingArea => writingAreas.some(name => name === area);
export const writingActions = ["append", "replace"] as const;
/** Practices are archived, as in the app, never deleted. */
export const writingDeletes = ["thought", "insights", "mistakes", "bucket", "practice_day", "practice_week"] as const;
type DeleteArea = typeof writingDeletes[number];
export const isWritingDelete = (area: unknown): area is DeleteArea => writingDeletes.some(name => name === area);

const clearable = ["fix_plan", "task", "weekly_commitment", "goal", "unit", "target_date", "bucket_id", "link", "did", "next", "minutes", "value", "result"] as const;
const line = { type: "string" };
export const writingProperties = {
  insight_kind: { type: "string", enum: ["insight", "resolve"], description: "깨달음 or 다짐" },
  active: { type: "boolean", description: "insights: this 다짐 is 하루의 다짐" },
  fix_plan: { ...line, maxLength: MAX_FIX_PLAN_CHARS },
  reviewed: { type: "boolean" },
  weekly_commitment: { ...line, maxLength: MAX_COMMITMENT_CHARS },
  task_id: { ...line, description: "Task ID to link" },
  done: { type: "boolean" },
  goal: line,
  target_date: { ...line, description: "YYYY-MM-DD" },
  unit: { ...line, maxLength: UNIT_LIMIT },
  bucket_id: { ...line, description: "Bucket list wish the practice belongs to" },
  state: { type: "string", enum: ["active", "paused", "archived"] },
  practice_id: line,
  did: line,
  next: line,
  minutes: { type: "integer", minimum: 1, maximum: 1440 },
  value: { ...line, description: "Measured number as text, with unit" },
  result: { type: "string", enum: ["done", "some", "closed"] },
  half: { type: "string", enum: ["morning", "evening"] },
  exercise: { type: "boolean" },
  clear: { type: "array", items: { type: "string", enum: [...clearable] }, minItems: 1, description: "Fields to empty. null never clears" },
};
export const writingHelp = "The owner's writing needs the personal permission, an explicit request and the owner's own words. Text is saved whole or refused with its limit. "
  + "Anything with an id also takes revision from get_personal_record; a new entry takes no id and no revision. "
  + "After a lost reply send the same call again: within 10 minutes the same diary text at the end of the day, mistake or session is not added twice, later it is a new entry. "
  + "thought (관찰일기): date (today or earlier) and content (up to " + MAX_DIARY_CHARS + "); action append (default) adds below what is there, replace needs revision and keeps the earlier text under 다른 기록. "
  + "insights: content and insight_kind, optional pinned; with id any of them. id with active alone sets or clears 하루의 다짐. "
  + "mistakes (실수노트): content, optional date; with id any of content, fix_plan, reviewed, task_id. date, revision and weekly_commitment set the week's 다짐. "
  + "bucket: name; with id name and/or done, or position without revision. "
  + "practices: name, optional goal, target_date, unit, bucket_id, pinned, habit_id or task_id; with id also state (archived is the app's delete). "
  + "practice_day: date, practice_id and did, minutes or value with unit, optional next; with date and id any of them. "
  + "practice_week: date in this or next week, practice_id, content, optional habit_id or task_id; one per week. With id, date is the week read, and also result. "
  + "skin_checks: date = today, step_id from get_skincare_routine, half and checked; or date and exercise. ";
export const writingDeleteHelp = "Writing (personal permission) is erased for good: thought by area and date, insights, mistakes and bucket by area and id, "
  + "practice_day and practice_week by area, date and id. The preview's expected is what to repeat, and its warning says what goes along. ";

const stale = "Changed on another device since you read it. Read get_personal_record again before editing.";
const unreadable = "This record cannot be read, so nothing was changed. It has to be looked at in the app.";
const again = "Already saved with these words. Nothing was added again.";
const repeated = "The same entry was saved less than 10 minutes ago, so this was taken for a repeat and nothing was added. "
  + "If it is a second one, say so in its words or send it again later.";
/** Only a fresh entry can be the one a lost reply was about. An older one with the same words is another entry. */
const justNow = (at: number) => Math.abs(Date.now() - at) < 10 * 60_000;
/** Never answers "already saved" for a request that asks for more than what is there. */
function sameOr(same: boolean, what: string, id: string) {
  if (!same) throw new RecordError("That " + what + " exists already but differs from this request (id " + id + "). Nothing was saved. Change it by id.");
}

function only(args: Args, ...allowed: string[]) {
  const extra = Object.keys(args).find(key => key !== "area" && !allowed.includes(key));
  if (extra) throw new RecordError(extra + " does not belong to this edit.");
}
function flag(value: unknown, field: string) {
  if (typeof value !== "boolean") throw new RecordError(field + " must be true or false.");
  return value;
}
function oneOf<T extends string>(value: unknown, field: string, values: readonly T[]): T {
  const found = values.find(item => item === value);
  if (!found) throw new RecordError(field + " must be one of " + values.join(", ") + ".");
  return found;
}
function identifier(value: unknown, field = "id") {
  if (typeof value !== "string" || !value.trim() || value.length > 128) throw new RecordError(field + " must be an ID you read.");
  return value;
}
function dayOf(value: unknown): string {
  if (typeof value !== "string" || !parseRecordDate(value)) throw new RecordError("date must be an exact YYYY-MM-DD date.");
  return value;
}
function pastDay(value: unknown, today: string) {
  const date = dayOf(value);
  if (date > today) throw new RecordError("That day has not come yet. Today is " + today + ".");
  return date;
}
/** The names in `clear`, each of which this edit allows and does not set at the same time. */
function cleared(args: Args, ...allowed: (typeof clearable[number])[]): Set<string> {
  if (!("clear" in args)) return new Set();
  const names = args.clear;
  if (!Array.isArray(names) || !names.length || !names.every(name => allowed.includes(name))) {
    throw new RecordError("clear takes any of " + allowed.join(", ") + " here.");
  }
  const linking = "habit_id" in args || "task_id" in args;
  const both = names.find(name => name in args || ((name === "link" || name === "task") && linking));
  if (both) throw new RecordError(both + " cannot be set and cleared at once.");
  return new Set(names);
}
function needs(args: Args, ...fields: string[]) {
  if (!fields.some(field => field in args)) throw new RecordError("Supply at least one of " + fields.join(", ") + ".");
}
const found = <T>(item: T | undefined): T => {
  if (!item) throw new RecordError("Nothing with that ID. Read get_personal_record again.");
  return item;
};

/** Refuses a record the app could not read either. What it cannot show is never written over. */
function requireReadable(area: Area, date: string | undefined, payload: unknown) {
  try { personalValue(area, date, payload); } catch { throw new RecordError(unreadable); }
}

const stored = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/**
 * One change to something that exists, only on the revision it was read at. `change` returns its input when the change is
 * already there, which is also how a repeat after a lost reply ends.
 */
async function saveAt(db: Supabase, read: Read, key: string, revision: unknown, change: (payload: unknown) => unknown) {
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) throw new RecordError("Supply revision from get_personal_record.");
  const row = await read(db, key), before = row?.payload ?? null, now = row?.revision ?? 0;
  let value: unknown;
  // On a newer record a change that no longer fits is a conflict, not bad input.
  try { value = change(before); } catch (error) { throw now === revision ? error : new RecordError(stale); }
  if (value === before) return { revision: now, changed: false };
  if (now !== revision) throw new RecordError(stale);
  value = stored(value);
  const landed = (saved?: Row) => saved?.revision === now + 1 && equalData(saved.payload, value);
  let rows: Row[];
  try {
    rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST", { known: {}, changes: [{ key, revision: now, value }] });
  } catch (error) {
    // The reply may be lost after the change was saved.
    if (!landed(await read(db, key).catch(() => undefined))) throw error;
    return { revision: now + 1, changed: true };
  }
  if (!landed(rows[0] ?? await read(db, key))) throw new RecordError(stale);
  return { revision: now + 1, changed: true };
}
/** A new entry on the newest record. `add` returns its input when the entry is already there. */
async function saveNew(db: Supabase, read: Read, key: string, add: (payload: unknown) => unknown, note = again) {
  let changed = false;
  await editRecord(db, read, key, payload => {
    const next = add(payload);
    if (next === payload) return payload;
    changed = true;
    return stored(next);
  });
  return changed ? { changed } : { changed, note };
}

type Day = Args & { content: string; otherTexts?: unknown[] };
/** A 관찰일기 day as stored, or null for an unwritten one. */
function diaryDay(payload: unknown): Day | null {
  if (payload === null) return null;
  if (!isObject(payload) || typeof payload.content !== "string" || ("otherTexts" in payload && !Array.isArray(payload.otherTexts))) {
    throw new RecordError(unreadable);
  }
  return payload as Day;
}

async function editThought(db: Supabase, read: Read, args: Args, today: string) {
  only(args, "date", "content", "action", "revision");
  const date = pastDay(args.date, today), key = personalKey("thought", date);
  const text = wholeText(args.content, "content", MAX_DIARY_CHARS), now = new Date().toISOString();
  const action = "action" in args ? oneOf(args.action, "action", writingActions) : "append";
  const written = (day: Day | null, content: string | null) => {
    if (content === null || content.length > MAX_DIARY_CHARS) throw new RecordError("That day would pass " + MAX_DIARY_CHARS + " characters. Nothing was saved.");
    return { ...day ?? { date, promptUsed: null, createdAt: now }, content, updatedAt: now };
  };
  if (action === "append") {
    if ("revision" in args) throw new RecordError("append takes no revision.");
    const saved = await saveNew(db, read, key, payload => {
      const day = diaryDay(payload), old = day?.content ?? "";
      // The same words as the last block of a day saved just now are a repeat after a lost reply.
      return day && justNow(Date.parse(String(day.updatedAt))) && ("\n\n" + old.trim()).endsWith("\n\n" + text) ? payload : written(day, joinDiaryText(old, text));
    }, repeated);
    return { area: "thought", date, ...saved };
  }
  let kept = false;
  const saved = await saveAt(db, read, key, args.revision, payload => {
    const day = diaryDay(payload), old = day?.content ?? "", others = day?.otherTexts ?? [];
    if (old === text) return payload;
    kept = !!old.trim();
    return { ...written(day, text), ...(kept && !others.includes(old) ? { otherTexts: [...others, old] } : {}) };
  });
  return { area: "thought", date, ...saved, ...(saved.changed && kept ? { earlier_text: "kept under 다른 기록" } : {}) };
}

function insightRows(payload: unknown): Insight[] {
  requireReadable("insights", undefined, payload);
  const rows = (payload ?? []) as Insight[];
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new RecordError(unreadable);
  return rows;
}

async function editInsight(db: Supabase, read: Read, args: Args) {
  const area = "insights", key = personalKey(area);
  if ("active" in args) {
    only(args, "id", "active");
    const id = identifier(args.id), on = flag(args.active, "active");
    const item = found(insightRows((await read(db, key))?.payload ?? null).find(row => row.id === id));
    if (on && item.kind !== "resolve") throw new RecordError("Only a 다짐 (resolve) can be 하루의 다짐.");
    // The choice is one dated value of its own: the latest one counts, on every device.
    await editRecord(db, read, activeResolutionKey, payload => {
      const prior = parseSelection(payload);
      if (payload !== null && !prior) throw new RecordError(unreadable);
      return (prior?.id === id) === on ? payload : nextSelection(on ? id : null, prior);
    });
    return { area, id, active_resolution: on };
  }
  only(args, "id", "revision", "content", "insight_kind", "pinned");
  const patch = {
    ...("content" in args ? { text: wholeText(args.content, "content", MAX_INSIGHT_CHARS) } : {}),
    ...("insight_kind" in args ? { kind: oneOf(args.insight_kind, "insight_kind", ["insight", "resolve"]) } : {}),
    ...("pinned" in args ? { pinned: flag(args.pinned, "pinned") } : {}),
  };
  if ("id" in args) {
    const id = identifier(args.id);
    needs(args, "content", "insight_kind", "pinned");
    const saved = await saveAt(db, read, key, args.revision, payload => {
      const rows = insightRows(payload), item = found(rows.find(row => row.id === id)), next = patchInsight(item, patch);
      return equalData(next, item) ? payload : rows.map(row => row === item ? next : row);
    });
    return { area, id, ...saved };
  }
  const { text, kind } = patch;
  if (!text || !kind || "revision" in args) throw new RecordError("A new entry takes content and insight_kind, and no revision.");
  const item: Insight = { id: crypto.randomUUID(), kind, text, createdAt: new Date().toISOString(), ...(patch.pinned ? { pinned: true } : {}) };
  let id = item.id;
  const saved = await saveNew(db, read, key, payload => {
    const rows = insightRows(payload), same = rows.find(row => row.kind === kind && row.text === text);
    id = (same ?? item).id;
    if (same) sameOr(!("pinned" in patch) || !!same.pinned === patch.pinned, "entry", id);
    return same ? payload : [...rows, item];
  });
  return { area, id, ...saved };
}

function mistakeState(payload: unknown): MistakeStoreState {
  if (payload === null) return { entries: [], reviews: {} };
  requireReadable("mistakes", undefined, payload);
  const { entries, reviews = {}, ...rest } = payload as Args;
  if (!Array.isArray(entries) || !isObject(reviews) || !Object.values(reviews).every(isObject)) throw new RecordError(unreadable);
  return { ...rest, entries, reviews } as unknown as MistakeStoreState;
}

async function requireTask(access: WritingAccess, value: unknown) {
  const id = identifier(value, "task_id").toLowerCase();
  await access.task(id);
  return id;
}

async function editMistake(db: Supabase, read: Read, args: Args, today: string, access: WritingAccess) {
  const area = "mistakes", key = personalKey(area), now = new Date().toISOString();
  const clear = cleared(args, "fix_plan", "task", "weekly_commitment");
  if ("weekly_commitment" in args || clear.has("weekly_commitment")) {
    only(args, "date", "revision", "weekly_commitment", "clear");
    if (clear.size > 1) throw new RecordError("weekly_commitment is cleared on its own.");
    const week = reviewSaturdayKey(parseRecordDate(dayOf(args.date))!);
    const text = clear.size ? "" : wholeText(args.weekly_commitment, "weekly_commitment", MAX_COMMITMENT_CHARS);
    const saved = await saveAt(db, read, key, args.revision, payload => {
      const state = mistakeState(payload);
      // The app keys every week by its Saturday. A row beside that one would be hidden by it.
      if (Object.keys(state.reviews).some(at => at !== week && parseRecordDate(at) && reviewSaturdayKey(parseRecordDate(at)!) === week)) throw new RecordError(unreadable);
      return (state.reviews[week]?.weeklyCommitment ?? "") === text ? payload : setWeeklyCommitment(state, week, text, now);
    });
    return { area, week_saturday: week, ...saved };
  }
  if ("id" in args) {
    only(args, "id", "revision", "content", "fix_plan", "reviewed", "task_id", "clear");
    needs(args, "content", "fix_plan", "reviewed", "task_id", "clear");
    const id = identifier(args.id);
    const text = "content" in args ? wholeText(args.content, "content", MAX_MISTAKE_RAW_CHARS) : undefined;
    const fix = clear.has("fix_plan") ? "" : "fix_plan" in args ? wholeText(args.fix_plan, "fix_plan", MAX_FIX_PLAN_CHARS) : undefined;
    const reviewed = "reviewed" in args ? flag(args.reviewed, "reviewed") : undefined;
    const task = "task_id" in args ? await requireTask(access, args.task_id) : undefined;
    const saved = await saveAt(db, read, key, args.revision, payload => {
      let state = mistakeState(payload);
      const item = found(state.entries.find(entry => entry.id === id));
      if (text !== undefined && item.rawText !== text) state = updateMistakeRawText(state, id, text, now);
      if (fix !== undefined && (item.fixPlan ?? "") !== fix) state = updateMistakeFixPlan(state, id, fix, now);
      if ((task || clear.has("task")) && item.taskId !== task) state = linkMistakeTask(state, id, task, item.taskId, now);
      if (reviewed !== undefined && !!item.reviewed !== reviewed) {
        state = { ...state, entries: state.entries.map(entry => entry.id === id ? { ...entry, reviewed, updatedAt: now } : entry) };
      }
      return state.entries.find(entry => entry.id === id) === item ? payload : state;
    });
    return { area, id, ...saved };
  }
  only(args, "content", "date");
  const rawText = wholeText(args.content, "content", MAX_MISTAKE_RAW_CHARS), date = "date" in args ? pastDay(args.date, today) : today;
  const newId = crypto.randomUUID();
  let id: string = newId;
  const saved = await saveNew(db, read, key, payload => {
    const state = mistakeState(payload), same = state.entries.find(entry => entry.date === date && entry.rawText === rawText && justNow(Date.parse(entry.createdAt)));
    id = same?.id ?? newId;
    return same ? payload : addMistakeEntry(state, { id: newId, date, rawText, nowIso: now });
  }, repeated);
  return { area, id, date, ...saved };
}

/** The stored rows themselves, so that a field this server does not know stays with its wish. */
function wishList(payload: unknown): List {
  requireReadable("bucket", undefined, payload);
  return (payload ?? { wishes: [], deletedIds: [] }) as List;
}

async function editWish(db: Supabase, read: Read, args: Args) {
  const area = "bucket", key = personalKey(area);
  if ("position" in args) {
    only(args, "id", "position");
    const id = identifier(args.id), position = args.position;
    const [side, anchor] = isObject(position) && Object.keys(position).length === 1 ? Object.entries(position)[0] : [position, undefined];
    if (anchor === undefined ? side !== "top" && side !== "bottom" : (side !== "before" && side !== "after") || anchor === id) {
      throw new RecordError("position must be top, bottom, {before: id} or {after: id}.");
    }
    await editRecord(db, read, key, payload => {
      const list = wishList(payload), item = found(list.wishes.find(wish => wish.id === id)), others = list.wishes.filter(wish => wish !== item);
      if (anchor !== undefined) found(others.find(wish => wish.id === anchor));
      const index = anchor === undefined ? side === "top" ? 0 : others.length : others.findIndex(wish => wish.id === anchor) + Number(side === "after");
      return { ...list, wishes: [...others.slice(0, index), item, ...others.slice(index)] };
    });
    return { area, id, position };
  }
  const title = "name" in args ? wholeText(args.name, "name", 300) : undefined;
  if ("id" in args) {
    only(args, "id", "revision", "name", "done");
    needs(args, "name", "done");
    const id = identifier(args.id), done = "done" in args ? flag(args.done, "done") : undefined;
    const saved = await saveAt(db, read, key, args.revision, payload => {
      const list = wishList(payload), item = found(list.wishes.find(wish => wish.id === id));
      const next = { ...item, title: title ?? item.title, done: done ?? item.done };
      return equalData(next, item) ? payload : { ...list, wishes: list.wishes.map(wish => wish === item ? next : wish) };
    });
    return { area, id, ...saved };
  }
  only(args, "name");
  if (!title) throw new RecordError("A new wish needs a name.");
  const wish: Wish = { id: crypto.randomUUID(), title, done: false };
  let id = wish.id;
  const saved = await saveNew(db, read, key, payload => {
    const list = wishList(payload), same = list.wishes.find(row => row.title === title);
    id = (same ?? wish).id;
    if (same) sameOr(!same.done, "wish", id);
    return same ? payload : { ...list, wishes: [wish, ...list.wishes] };
  });
  return { area, id, ...saved };
}

type PageArea = "practices" | "practice_day" | "practice_week";
function pageOf(area: PageArea, date: string | undefined, payload: unknown): Page {
  if (payload === null) return emptyPage();
  try { return readPage(personalKey(area, date), payload); } catch { throw new RecordError(unreadable); }
}
/** The page with the item in place, checked by the rules the phone reads it with. */
function pageWith(area: PageArea, date: string | undefined, page: Page, before: Item | undefined, after: Item) {
  const next = stored(putItem(page, before, after));
  try { return readPage(personalKey(area, date), next); } catch { throw new RecordError("These fields do not go together. Nothing was saved."); }
}
const itemOf = <T extends Item>(page: Page, id: string) => found(page.items.find(item => item.id === id)) as T;
async function readPractices(db: Supabase, read: Read) {
  const page = pageOf("practices", undefined, (await read(db, practicesKey))?.payload ?? null);
  return page.items.filter((item): item is Practice => item.kind === "practice");
}
function goingOn(practices: Practice[], value: unknown) {
  const id = identifier(value, "practice_id"), item = practices.find(practice => practice.id === id);
  if (!item) throw new RecordError("Unknown practice. Read get_personal_record practices.");
  if (item.state) throw new RecordError("That practice is " + item.state + ". Resume it first.");
  return item;
}

/** The habit or task named in the edit, unless another practice already collects from it. `own` is the practice it is for. */
async function linkFrom(args: Args, practices: Practice[], own: string | undefined, access: WritingAccess, now: number): Promise<Link | undefined> {
  if (!("habit_id" in args) && !("task_id" in args)) return undefined;
  if ("habit_id" in args && "task_id" in args) throw new RecordError("Supply habit_id or task_id, not both.");
  const kind = "habit_id" in args ? "habit" : "task";
  const id = kind === "task" ? await requireTask(access, args.task_id) : identifier(args.habit_id, "habit_id").toLowerCase();
  if (kind === "habit" && !(await access.habits()).some(habit => habit.id === id && !habit.archived_at)) throw new RecordError("Unknown habit. Read list_habits.");
  if (practices.some(item => item.id !== own && !item.state && item.link?.kind === kind && item.link.id === id)) {
    throw new RecordError("Another practice is already linked to that " + kind + ".");
  }
  return { kind, id, since: now };
}
/** The same link keeps the moment it was made. */
const sameLink = (a: Link | undefined, b: Link | undefined) => a?.kind === b?.kind && a?.id === b?.id;
const keptLink = (link: Link, before: Link | undefined) => sameLink(before, link) ? before! : link;

async function editPracticeList(db: Supabase, read: Read, args: Args, access: WritingAccess) {
  const area = "practices", now = Date.now();
  only(args, "id", "revision", "name", "goal", "target_date", "unit", "bucket_id", "pinned", "state", "habit_id", "task_id", "clear");
  const clear = cleared(args, "goal", "target_date", "unit", "bucket_id", "link"), id = "id" in args ? identifier(args.id) : undefined;
  if ("bucket_id" in args && !wishList((await read(db, personalKey("bucket")))?.payload ?? null).wishes.some(wish => wish.id === args.bucket_id)) {
    throw new RecordError("Unknown wish. Read get_personal_record bucket.");
  }
  const name = "name" in args ? wholeText(args.name, "name", NAME_LIMIT) : undefined;
  const practices = "habit_id" in args || "task_id" in args ? await readPractices(db, read) : [];
  // Sent again after a lost reply, a new practice already holds its own link.
  const link = await linkFrom(args, practices, id ?? practices.find(item => !item.state && item.name === name)?.id, access, now);
  const patch: PracticePatch = {
    ...("goal" in args ? { goal: args.goal as string } : {}), ...("unit" in args ? { unit: args.unit as string } : {}),
    ...("target_date" in args ? { target: args.target_date as string } : {}), ...("bucket_id" in args ? { wishId: args.bucket_id as string } : {}),
    ...("pinned" in args ? { pinned: flag(args.pinned, "pinned") } : {}), ...(link ? { link } : {}),
    ...("state" in args ? { state: oneOf(args.state, "state", ["active", "paused", "archived"] as const) } : {}),
    ...(clear.has("goal") ? { goal: undefined } : {}), ...(clear.has("unit") ? { unit: undefined } : {}),
    ...(clear.has("target_date") ? { target: undefined } : {}), ...(clear.has("bucket_id") ? { wishId: undefined } : {}),
    ...(clear.has("link") ? { link: undefined } : {}),
  };
  if (id) {
    needs(args, "name", "goal", "target_date", "unit", "bucket_id", "pinned", "state", "habit_id", "task_id", "clear");
    const saved = await saveAt(db, read, practicesKey, args.revision, payload => {
      const page = pageOf(area, undefined, payload), before = itemOf<Practice>(page, id);
      const after = editPractice(before, { ...patch, ...(name ? { name } : {}), ...(link ? { link: keptLink(link, before.link) } : {}) }, now);
      return after === before ? payload : pageWith(area, undefined, page, before, after);
    });
    return { area, id, ...saved };
  }
  if (!name || clear.size || "revision" in args || "state" in args) throw new RecordError("A new practice takes a name, and no revision, state or clear.");
  const practice = newPractice(crypto.randomUUID(), { ...patch, name }, now);
  let newId = practice.id;
  const saved = await saveNew(db, read, practicesKey, payload => {
    const page = pageOf(area, undefined, payload), same = page.items.find((item): item is Practice => item.kind === "practice" && !item.state && item.name === name);
    newId = (same ?? practice).id;
    if (same) {
      sameOr((Object.keys(patch) as (keyof PracticePatch & keyof Practice)[]).every(field => field === "link" ? sameLink(same.link, practice.link)
        : field === "pinned" ? !!same.pinned === !!practice.pinned : same[field] === practice[field]), "practice", newId);
    }
    return same ? payload : pageWith(area, undefined, page, undefined, practice);
  });
  return { area, id: newId, ...saved };
}

/** What an entry says, without when and under which ID. */
const said = ({ id: _id, createdAt: _created, updatedAt: _updated, ...rest }: Item) => rest;

async function editPracticeDay(db: Supabase, read: Read, args: Args, today: string) {
  const area = "practice_day", now = Date.now();
  only(args, "date", "id", "revision", "practice_id", "did", "next", "minutes", "value", "unit", "clear");
  const date = pastDay(args.date, today), key = personalKey(area, date), clear = cleared(args, "did", "next", "minutes", "value");
  if ("value" in args && typeof args.value !== "string") throw new RecordError("value is a number written as text.");
  const patch: SessionPatch = Object.fromEntries([
    ...["did", "next", "minutes", "value", "unit"].filter(name => name in args).map(name => [name, args[name]]),
    ...[...clear].map(name => [name, undefined]),
  ]);
  const practices = await readPractices(db, read);
  if ("id" in args) {
    if ("practice_id" in args) throw new RecordError("A session stays with its practice.");
    needs(args, "did", "next", "minutes", "value", "unit", "clear");
    const id = identifier(args.id);
    const saved = await saveAt(db, read, key, args.revision, payload => {
      const page = pageOf(area, date, payload), before = itemOf<Entry>(page, id);
      const after = editSession(before, patch, practices.find(item => item.id === before.practiceId), now);
      return after === before ? payload : pageWith(area, date, page, before, after);
    });
    return { area, date, id, ...saved };
  }
  if (clear.size || "revision" in args) throw new RecordError("A new session takes no revision or clear.");
  const entry = newSession(crypto.randomUUID(), date, goingOn(practices, args.practice_id), patch, now);
  let id = entry.id;
  const saved = await saveNew(db, read, key, payload => {
    const page = pageOf(area, date, payload), same = page.items.find(item => justNow(item.createdAt) && equalData(said(item), said(entry)));
    id = (same ?? entry).id;
    return same ? payload : pageWith(area, date, page, undefined, entry);
  }, repeated);
  return { area, date, id, ...saved };
}

async function editPracticeWeek(db: Supabase, read: Read, args: Args, today: string, access: WritingAccess) {
  const area = "practice_week", now = Date.now();
  only(args, "date", "id", "revision", "practice_id", "content", "habit_id", "task_id", "result", "clear");
  const date = dayOf(args.date), clear = cleared(args, "link", "result"), practices = await readPractices(db, read);
  const practice = "practice_id" in args ? goingOn(practices, args.practice_id).id : undefined;
  if ("id" in args) {
    needs(args, "practice_id", "content", "habit_id", "task_id", "result", "clear");
    const id = identifier(args.id), key = personalKey(area, date);
    const linking = "habit_id" in args || "task_id" in args;
    if (addDays(date, 6) < today && (linking || practice || clear.has("link"))) throw new RecordError("A past week keeps its practice and link.");
    if ("result" in args && date > today) throw new RecordError("That week has not begun yet.");
    const result = "result" in args ? oneOf(args.result, "result", ["done", "some", "closed"]) : undefined;
    const held = linking && !practice ? pageOf(area, date, (await read(db, key))?.payload ?? null).items.find(item => item.id === id) : undefined;
    const link = await linkFrom(args, practices, practice ?? (held as Commitment | undefined)?.practiceId, access, now);
    const saved = await saveAt(db, read, key, args.revision, payload => {
      const page = pageOf(area, date, payload), before = itemOf<Commitment>(page, id);
      const after = editPledge(before, {
        ...("content" in args ? { text: args.content as string } : {}), ...(practice ? { practiceId: practice } : {}),
        ...(link ? { link: keptLink(link, before.link) } : {}), ...(clear.has("link") ? { link: undefined } : {}),
        ...(result ? { result } : {}), ...(clear.has("result") ? { result: undefined } : {}),
      }, now);
      return after === before ? payload : pageWith(area, date, page, before, after);
    });
    return { area, date, id, ...saved };
  }
  if (clear.size || "revision" in args || "result" in args) throw new RecordError("A new pledge takes no revision, result or clear.");
  const start = readSettings(decodeRemote(safeFields((await db.user()).user_metadata)).values).start_of_week === "sunday" ? "sunday" : "monday";
  const week = weekOf(date, start), current = weekOf(today, start);
  if (week !== current && week !== addDays(current, 7)) throw new RecordError("A pledge is made for this week or the next one.");
  const own = goingOn(practices, args.practice_id).id;
  const pledge = newPledge(crypto.randomUUID(), week, own, args.content as string, await linkFrom(args, practices, own, access, now), now);
  // Weeks may have been keyed from another first day. A page that overlaps this week holds its pledge as well.
  const near = Array.from({ length: 13 }, (_, at) => weeksKey + "/" + addDays(week, at - 6)).filter(key => key !== weeksKey + "/" + week);
  const rows = await db.rest<(Row & { record_key: string })[]>("dayframe_account_records", { select: "record_key,revision,payload", record_key: "in.(" + near.join(",") + ")" });
  const other = rows.find(row => row.payload !== null && pageOf(area, row.record_key.slice(-10), row.payload).items.length);
  if (other) throw new RecordError("A pledge from " + other.record_key.slice(-10) + " covers part of that week. Read practice_week with that date and change that one.");
  let id = pledge.id;
  const saved = await saveNew(db, read, personalKey(area, week), payload => {
    const page = pageOf(area, week, payload), held = page.items[0] as Commitment | undefined;
    if (!held) { id = pledge.id; return pageWith(area, week, page, undefined, pledge); }
    if (held.text !== pledge.text || held.practiceId !== own || (pledge.link && !sameLink(held.link, pledge.link))) {
      throw new RecordError("That week already has its pledge. Read practice_week with date " + week + " and change it by id.");
    }
    id = held.id;
    return payload;
  });
  return { area, date: week, id, ...saved };
}

async function editSkinChecks(db: Supabase, read: Read, args: Args, zone: string, dayStart: number) {
  const area = "skin_checks", now = skinDay(Temporal.Now.zonedDateTimeISO(zone), dayStart), key = checksKey(now.date);
  if (args.date !== now.date) throw new RecordError("Only today (" + now.date + ") can be checked.");
  const checksOf = (payload: unknown) => {
    try { return payload === null ? emptyChecks : readChecks(payload); } catch { throw new RecordError(unreadable); }
  };
  if ("exercise" in args) {
    only(args, "date", "exercise");
    const exercise = flag(args.exercise, "exercise");
    await editRecord(db, read, key, payload => {
      const checks = checksOf(payload);
      return checks.exercise === exercise ? payload : { ...checks, exercise };
    });
    return { area, date: now.date, exercise };
  }
  only(args, "date", "step_id", "half", "checked");
  const half = oneOf(args.half, "half", ["morning", "evening"]) === "evening" ? 1 : 0, on = flag(args.checked, "checked");
  const file = (await read(db, skinKey))?.payload ?? null;
  if (file === null) throw new RecordError("There is no skincare routine yet.");
  let document: ReturnType<typeof readFile>["document"];
  try { document = readFile(file).document; } catch { throw new RecordError(unreadable); }
  let text = "";
  await editRecord(db, read, key, payload => {
    const checks = checksOf(payload), step = plan(document, now.index, half, checks.exercise).steps.find(item => item.id === args.step_id);
    if (!step) throw new RecordError("That step is not in today's " + args.half + " routine. Read get_skincare_routine.");
    text = step.text;
    const name = mark(half, step);
    if (checks.checked.includes(name) === on) return payload;
    return { ...checks, checked: on ? [...checks.checked, name] : checks.checked.filter(item => item !== name) };
  });
  return { area, date: now.date, half: args.half, step: text, checked: on };
}

export async function editWriting(access: WritingAccess, read: Read, args: Args) {
  const zone = await access.timezone();
  return access.records(async (db): Promise<object> => {
    const start = await access.dayStart(db), today = logicalDay(zone, start);
    switch (args.area as WritingArea) {
      case "thought": return editThought(db, read, args, today);
      case "insights": return editInsight(db, read, args);
      case "mistakes": return editMistake(db, read, args, today, access);
      case "bucket": return editWish(db, read, args);
      case "practices": return editPracticeList(db, read, args, access);
      case "practice_day": return editPracticeDay(db, read, args, today);
      case "practice_week": return editPracticeWeek(db, read, args, today, access);
      case "skin_checks": return editSkinChecks(db, read, args, zone, start);
    }
  });
}

interface Removal {
  /** What `expected` has to repeat. */
  name: string;
  item: Args;
  warning: string;
  /** Everything stored about it, for the token. */
  stored: unknown;
  without: unknown;
}

const goesAlong = (count: number) => count
  ? " " + count + " other version" + (count > 1 ? "s" : "") + " of it, kept from an edit or another device, will be erased too." : "";

function removal(area: DeleteArea, id: string, date: string | undefined, payload: unknown, selection: unknown): Removal | null {
  switch (area) {
    case "thought": {
      const entry = diaryDay(payload);
      if (!entry) return null;
      const other = (entry.otherTexts ?? []).filter(text => typeof text !== "string" || (text.trim() && text !== entry.content)).length;
      return { name: date!, stored: entry, without: null,
        item: { date, first_line: entry.content.trim().split("\n")[0], characters: entry.content.length, other_versions: other },
        warning: "The whole diary day is erased for good." + goesAlong(other) };
    }
    case "insights": {
      const rows = insightRows(payload), entry = rows.find(row => row.id === id);
      if (!entry) return null;
      const active = activeResolution(rows, parseSelection(selection))?.id === id;
      return { name: entry.text, stored: entry, without: rows.filter(row => row !== entry),
        item: { id, insight_kind: entry.kind, text: entry.text, pinned: !!entry.pinned, active_resolution: active },
        warning: "It is erased for good." + (active ? " It is 하루의 다짐 now, so none will be chosen." : "") };
    }
    case "mistakes": {
      const state = mistakeState(payload), entry = state.entries.find(row => row.id === id);
      if (!entry) return null;
      const next = deleteMistakeEntry(state, id);
      return { name: entry.rawText, stored: entry, without: next,
        item: { id, date: entry.date, text: entry.rawText, part: entry.aiRawPart ?? null, summary: entry.aiSummary, fix_plan: entry.fixPlan ?? null, linked_task: entry.taskId ?? null },
        warning: "The mistake and its fix plan are erased for good. A linked task stays."
          + (equalData(next.reviews, state.reviews) ? "" : " It is the last one of its week, so that week's summary goes too. The week's 다짐 stays.") };
    }
    case "bucket": {
      const list = wishList(payload), wish = list.wishes.find(row => row.id === id);
      if (!wish) return null;
      const other = wish.alternatives?.length ?? 0;
      return { name: wish.title, stored: wish, without: { ...list, wishes: list.wishes.filter(row => row !== wish), deletedIds: [...list.deletedIds, id] },
        item: { id, name: wish.title, done: wish.done, other_versions: other },
        warning: "The wish is erased for good. A practice made from it stays." + goesAlong(other) };
    }
    case "practice_day":
    case "practice_week": {
      const page = pageOf(area, date, payload), row = page.items.find(item => item.id === id);
      if (!row || row.kind === "practice") return null;
      const copies = page.copies?.filter(item => item.id === id) ?? [], without = putItem(page, row, undefined);
      if (row.kind === "entry") {
        if (row.pending) throw new RecordError("A focus timer on the phone holds this session. Wait until it ends.");
        return { name: date!, stored: [row, ...copies], without,
          item: { id, date, practice_id: row.practiceId, did: row.did ?? null, next: row.next ?? null, seconds: row.seconds ?? null,
            value: row.value ?? null, unit: row.unit ?? null, other_versions: copies.length },
          warning: "The practice session is erased for good. A focus or habit record it came from stays." + goesAlong(copies.length) };
      }
      return { name: row.text, stored: [row, ...copies], without, item: { id, date, practice_id: row.practiceId, text: row.text, other_versions: copies.length },
        warning: "The week's pledge is erased for good." + (row.plan ? " The task it put on the calendar stays." : "") + goesAlong(copies.length) };
    }
  }
}

/** Every one of these is gone for good, so each needs the preview's token and the exact text or date. */
export async function deleteWriting(access: WritingAccess, read: Read, args: Args) {
  const area = args.area as DeleteArea, dated = area === "thought" || area === "practice_day" || area === "practice_week";
  if ("task_id" in args || dated !== "date" in args || (area === "thought") === "id" in args) {
    throw new ConfirmFailure(area === "thought" ? "Supply area and date only." : dated ? "Supply area, date and id." : "Supply area and id only.");
  }
  const date = dated ? dayOf(args.date) : undefined, id = date && area === "thought" ? date : identifier(args.id);
  const step = deleteStep(args), key = personalKey(area, date);
  return access.records(async (db): Promise<object> => {
    const selection = area === "insights" ? (await read(db, activeResolutionKey))?.payload ?? null : null;
    const target = removal(area, id, date, (await read(db, key))?.payload ?? null, selection);
    if (!target) throw new RecordError(area === "thought" ? "Nothing is written on that day." : "Nothing with that ID. Read get_personal_record again.");
    const token = await confirmToken([area, id, date, target.stored, target.warning]);
    const preview = { preview: true, deleted: false, permanent: true, area, item: target.item, expected: target.name, confirm_token: token,
      warning: target.warning, hint: confirmHint };
    if (step === "preview") return preview;
    requireExpected(args, target.name);
    if (args.confirm_token !== token) return { ...preview, refused: changedNote };
    await editRecord(db, read, key, payload => {
      const now = removal(area, id, date, payload, selection);
      if (!now) return payload;
      if (!equalData(now.stored, target.stored) || now.warning !== target.warning) throw new RecordError("It changed just now. Nothing was deleted. Preview again.");
      return stored(now.without);
    });
    return { deleted: true, area, ...(area === "thought" ? { date } : date ? { date, id } : { id }) };
  });
}
