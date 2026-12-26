import { parseRecordDate } from './recordDate.ts';
import {
  type Draft, type Entry, exerciseInfo, exerciseLabel, liveKey, monthKey, readWorkout, readWorkoutPage,
  routinesKey, validKg, validReps, validTime, validWriting,
} from './workout.ts';

// This namespace is independent of the exact v1 workout tuples and device draft.
// The exchange payload is a string: only consumers of a page decode its contents.
export type Score = 1|2|3|4|5|6|7|8|9|10;
export type Rpe = Score | 1.5|2.5|3.5|4.5|5.5|6.5|7.5|8.5|9.5;
export type RepTarget = number | { min: number; max: number } | { seconds: number };
export type SetKind = 'work' | 'top' | 'backoff' | 'warmup';
export type SetGroup = {
  id: string; kind: SetKind; sets: number; reps: RepTarget | null; targetRpe: Rpe | null; restSeconds?: number;
  amrap?: true; perSide?: true; targetRir?: number;
  rawReps?: string; rawRpe?: string; rawLabel?: string;
};
export type DayRef = { block: 1|2|3; week: 1|2|3|4; day: 1|2|3|4|5|6 };
export type PlanExercise = { type: 'exercise'; id: string; name: string; groups: SetGroup[]; note?: string };
export type PlanItem = PlanExercise | { type: 'choice'|'guidance'|'note'; id: string; text: string };
export type ProgramDay = DayRef & { optional: boolean; items: PlanItem[] };
export type ProgramCard = { id: string; name: string; importedAt: number };
export type ProgramTemplate = ProgramCard & {
  version: 1; days: ProgramDay[]; home?: { goals?: string; nutritionTargets?: string };
};

export type ProgramProgress = {
  id: string; next: DayRef | null; cursorId: string; fromCursorId?: string; lastSessionId?: string;
};
export type ProgramIndex = {
  version: 1; activeId: string | null; programs: ProgramCard[]; progress: ProgramProgress[];
  otherActiveIds?: (string | null)[]; otherProgress?: ProgramProgress[];
};
export type ProgramOrigin = { id: string; day: DayRef; expectedCursorId: string };
export type SetResult = { id: string; groupId: string; actualRpe: Rpe | null; actualSeconds?: number; skipped?: true };
export type LoggedSet = SetResult & { kg: string; reps: string; restSeconds: number; done: boolean };
export type ExerciseGroups = { id: string; plannedExerciseId?: string; groups: SetGroup[]; sets: SetResult[] };
export type LoggedExercise = Omit<ExerciseGroups, 'sets'> & { name: string; sets: LoggedSet[]; memo?: string };
export type SessionLog = {
  id: string; name: string; start: number; end: number; date: string; program?: ProgramOrigin;
  routineId?: string; blocks: LoggedExercise[][]; readinessId?: string;
};
// v1 archives omit set IDs. Keep the original v1 entry to detect a legacy
// reorder or an edit before attaching any set results by position.
export type SessionExtra = SessionLog & { basis: Entry };
export type RoutineGroups = {
  id: string; basis: Entry; slots: { block: number; exercise: number; groups: SetGroup[] }[];
};
export type Readiness = {
  id: string; date: string; bodyweightKg?: number; sleep?: Score; nutrition?: Score;
  motivation?: Score; confidence?: Score; stress?: Score; fatigue?: Score; overall?: Score;
};
export type OneRM = { id: string; date: string; squatKg?: number; benchKg?: number; deadliftKg?: number };
export type ProgramDraft = {
  version: 1; draft: Draft; date: string; program?: ProgramOrigin; exercises: ExerciseGroups[]; readinessId?: string;
};
export type Item = SessionLog | SessionExtra | RoutineGroups | Readiness | OneRM;
export type Tombstone = { id: string; deleted: true };
export type ProgramRows<T extends Item = Item> = { version: 1; rows: (T | Tombstone)[]; conflicts?: T[] };
export type ProgramPage = ProgramTemplate | ProgramIndex | ProgramRows;

export const programLimits = {
  added: 8, templates: 40, pages: 1024, templateBytes: 512 * 1024, pageBytes: 256 * 1024, accountBytes: 16 * 1024 * 1024,
  exercises: 24, sets: 100, items: 100, text: 4096, name: 160, rows: 1500,
} as const;
export const programPrefix = 'dayframe-wp-v1-';
export const indexKey = programPrefix + 'index';
export const groupsKey = programPrefix + 'groups';
export const maxKey = programPrefix + 'max';
export const templateKey = (id: string) => programPrefix + 'template-' + id;
export const readinessKey = (date: string) => programPrefix + 'ready-' + date.slice(0, 7);
export const logKey = (start: number, part = 0, regular = false) =>
  programPrefix + (regular ? 'extra-' : 'log-') + new Date(start).toISOString().slice(0, 7) + '-' + part;
export function programKeyKind(key: string) {
  if (!key.startsWith(programPrefix)) return;
  if (key === indexKey) return 'index';
  if (key === groupsKey) return 'groups';
  if (key === maxKey) return 'max';
  const suffix = key.slice(programPrefix.length);
  if (/^template-[a-z0-9][a-z0-9-]{0,63}$/.test(suffix)) return 'template';
  if (/^ready-\d{4}-(0[1-9]|1[0-2])$/.test(suffix)) return 'ready';
  if (/^(log|extra)-\d{4}-(0[1-9]|1[0-2])-(0|[1-9]\d{0,3})$/.test(suffix)) return suffix.startsWith('log') ? 'log' : 'extra';
}
export const isProgramKey = (key: string) => !!programKeyKind(key);
export const dayKey = ({ block, week, day }: DayRef) => [block, week, day].join('-');
export const byteLimit = (key: string) => programKeyKind(key) === 'template' ? programLimits.templateBytes : programLimits.pageBytes;
export const bytesOf = (raw: string) => new TextEncoder().encode(raw).length;

export class ProgramError extends Error {
  readonly code: 'invalid'|'limit'|'changed'|'conflict';
  constructor(code: ProgramError['code'] = 'invalid') {
    super('Workout program: ' + code);
    this.code = code;
  }
}
function invalid(): never { throw new ProgramError(); }
function check(value: unknown): asserts value {
  if (!value) invalid();
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function only(value: Record<string, unknown>, keys: string) {
  const allowed = keys.split(' ');
  return Object.keys(value).every(k => k && allowed.includes(k) && value[k] !== undefined);
}
function fields(value: unknown, required: string, optional = ''): asserts value is Record<string, unknown> {
  check(record(value) && (!required || required.split(' ').every(k => Object.hasOwn(value, k)))
    && only(value, required + ' ' + optional));
}
const integer = (n: unknown, max: number, min = 1): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
const text = (s: unknown, max: number): s is string =>
  typeof s === 'string' && s.length <= max && !!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s);
const id = (s: unknown): s is string => text(s, 512) && !/[\s\u0000-\u001f]/u.test(s);
const programId = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(s);
const name = (s: unknown): s is string => text(s, programLimits.name) && !/[\r\n\u2028\u2029]/.test(s);
function list(v: unknown, max: number, min = 0): asserts v is unknown[] {
  check(Array.isArray(v) && v.length >= min && v.length <= max);
}
function unique() {
  const used = new Set<string>();
  return (s: unknown) => {
    check(id(s) && !used.has(s));
    used.add(s);
  };
}
export const validRpe = (n: unknown): n is Rpe => typeof n === 'number' && integer(n * 2, 20, 2);
export const validMeasurement = (n: unknown): n is number => typeof n === 'number' && n > 0 && n <= 2000;
export const validScore = (n: unknown): n is Score => integer(n, 10);
export function validDay(v: unknown): v is DayRef {
  if (!v || typeof v !== 'object') return false;
  const d = v as DayRef;
  return integer(d.block, 3) && integer(d.week, 4) && integer(d.day, 6);
}
function day(v: unknown) {
  fields(v, 'block week day');
  check(validDay(v));
}
// Page readers fail fast. An import preview can collect errors from the same
// checks. Paths contain only schema fields and array positions, never cell text.
type Refuse = (path: string, message: string) => void;
const results = new Set(['readiness', 'maxima', 'oneRM', 'bodyweightKg', 'benchKg', 'squatKg', 'deadliftKg',
  'sessions', 'logs', 'load', 'kg', 'actualReps', 'actualRpe', 'actualSeconds', 'done', 'memo']);
function planObject(value: unknown, path: string, keys: string, refuse: Refuse): value is Record<string, unknown> {
  if (!record(value)) {
    refuse(path, 'Expected an object.');
    return false;
  }
  const allowed = keys.split(' ');
  for (const [i, key] of Object.keys(value).entries()) {
    if (allowed.includes(key) && value[key] !== undefined) continue;
    if (results.has(key)) refuse(path + '.' + key, 'Exclude measurements and session results from a plan.');
    else refuse(path, 'Unexpected field at position ' + (i + 1) + '. Allowed fields are ' + keys + '.');
  }
  for (const key of allowed) {
    if (key in value && !Object.hasOwn(value, key)) refuse(path + '.' + key, 'Supply this field directly.');
  }
  return true;
}
function planList(value: unknown, path: string, max: number, refuse: Refuse, message?: string) {
  if (Array.isArray(value) && value.length && value.length <= max) return value as unknown[];
  refuse(path, message ?? 'Expected an array of 1–' + max + ' entries.');
  return [];
}
const badText = 'Use nonblank text up to ' + programLimits.text + ' characters without NUL or unpaired surrogates.';
const badName = 'Use a nonblank single line up to ' + programLimits.name + ' characters.';
const badId = 'Use a unique ID of 1–512 characters without whitespace or control characters.';
function groups(value: unknown, path = 'groups', refuse: Refuse = invalid, allowRawRest = false) {
  const ids = new Map<string, RepTarget | null>();
  const raw = allowRawRest ? ['rawReps', 'rawRpe', 'rawLabel', 'rawRest'] : ['rawReps', 'rawRpe', 'rawLabel'];
  let count = 0;
  for (const [i, group] of planList(value, path, programLimits.sets, refuse).entries()) {
    const at = path + '[' + i + ']';
    if (!planObject(group, at, 'id kind sets reps targetRpe restSeconds amrap perSide targetRir ' + raw.join(' '), refuse)) continue;
    for (const k of raw) {
      if (group[k] !== undefined && !text(group[k], programLimits.text)) refuse(at + '.' + k, badText + ' Or omit the raw field.');
    }
    if (group.amrap !== undefined && !(group.amrap === true && group.reps === null))
      refuse(at + '.amrap', 'AMRAP requires true and reps null.');
    if (group.perSide !== undefined && !(group.perSide === true && typeof group.reps === 'number'))
      refuse(at + '.perSide', 'Per side requires true and a numeric rep count.');
    if (group.targetRir !== undefined && !(group.targetRpe === null && typeof group.targetRir === 'number'
      && integer(group.targetRir * 2, 20, 0))) refuse(at + '.targetRir', 'Use 0–10 in half steps with targetRpe null.');
    if (!['work','top','backoff','warmup'].includes(group.kind as string)) refuse(at + '.kind', 'Use work, top, backoff or warmup.');
    if (integer(group.sets, programLimits.sets)) count += group.sets;
    else refuse(at + '.sets', 'Use an integer from 1 to ' + programLimits.sets + '.');
    if (group.targetRpe !== null && !validRpe(group.targetRpe)) refuse(at + '.targetRpe', 'Use null or 1–10 in half steps.');
    if (group.restSeconds !== undefined && !integer(group.restSeconds, 86400, 0))
      refuse(at + '.restSeconds', 'Use 0–86400 whole seconds.');
    const reps = group.reps;
    if (reps !== null && !integer(reps, 9999)) {
      if (!record(reps)) refuse(at + '.reps', 'Use null, 1–9999 whole reps, {min,max} or {seconds}.');
      else if ('seconds' in reps) {
        if (!only(reps, 'seconds') || !Object.hasOwn(reps, 'seconds') || !integer(reps.seconds, 86400))
          refuse(at + '.reps.seconds', 'Use only seconds, an integer from 1 to 86400.');
      } else if (!only(reps, 'min max') || !Object.hasOwn(reps, 'min') || !Object.hasOwn(reps, 'max')
        || !integer(reps.min, 9999) || !integer(reps.max, 9999, reps.min))
        refuse(at + '.reps', 'Use only min and max, whole reps with 1 ≤ min ≤ max ≤ 9999.');
    }
    if (!id(group.id) || ids.has(group.id)) refuse(at + '.id', badId + ' Group IDs are unique within an exercise.');
    else ids.set(group.id, reps as RepTarget | null);
  }
  if (count > programLimits.sets) refuse(path, 'At most ' + programLimits.sets + ' sets per exercise.');
  return { count, ids };
}

export type PlanCounts = DayRef & { exercises: number; sets: number; notes: number; guidance: number; choices: number };
// rawRest is an import hint only. Stored v1 groups have just restSeconds.
export function inspectTemplate(v: unknown, refuse: Refuse, counts?: PlanCounts[], allowRawRest = false) {
  if (!planObject(v, 'template', 'version id name importedAt days home', refuse)) return;
  if (v.version !== 1) refuse('template.version', 'Use version 1.');
  if (!programId(v.id)) refuse('template.id', 'Use 1–64 lowercase letters, digits or hyphens, starting with a letter or digit.');
  if (!name(v.name)) refuse('template.name', badName);
  if (!validTime(v.importedAt)) refuse('template.importedAt', 'Use a nonnegative integer timestamp in milliseconds through year 9999.');
  if (v.home !== undefined && planObject(v.home, 'template.home', 'goals nutritionTargets', refuse)) {
    for (const k of ['goals', 'nutritionTargets']) {
      if (v.home[k] !== undefined && !text(v.home[k], programLimits.text)) refuse('template.home.' + k, badText);
    }
  }
  const days = new Set<string>(), items = new Set<string>();
  const plans = planList(v.days, 'template.days', 72, refuse, 'Expected 48–72 days in the supported layout.');
  for (const [i, d] of plans.entries()) {
    const path = 'template.days[' + i + ']';
    if (!planObject(d, path, 'block week day optional items', refuse)) continue;
    const { optional, items: entries } = d;
    if (!validDay(d)) {
      if (!integer(d.block, 3)) refuse(path + '.block', 'Use block 1–3.');
      if (!integer(d.week, 4)) refuse(path + '.week', 'Use week 1–4.');
      if (!integer(d.day, 6)) refuse(path + '.day', 'Use day 1–6.');
    } else {
      if (days.has(dayKey(d))) refuse(path, 'Duplicate block, week and day.');
      days.add(dayKey(d));
      if (optional !== (d.day >= 5)) refuse(path + '.optional', 'Use false for days 1–4 and true for days 5–6.');
    }
    let exercises = 0, sets = 0, notes = 0, guidance = 0, choices = 0;
    const empty = validDay(d) && Array.isArray(entries) && !entries.length
      ? d.day >= 5 ? 'Omit a blank optional day.' : 'A required day has no working set.' : undefined;
    for (const [j, item] of planList(entries, path + '.items', programLimits.items, refuse, empty).entries()) {
      const at = path + '.items[' + j + ']';
      const exercise = record(item) && item.type === 'exercise';
      if (!planObject(item, at, exercise ? 'id type name groups note' : 'type id text', refuse)) continue;
      if (!id(item.id) || items.has(item.id)) refuse(at + '.id', badId + ' Item IDs are unique across the whole program.');
      else items.add(item.id);
      if (exercise) {
        if (!name(item.name)) refuse(at + '.name', badName);
        if (item.note !== undefined && !text(item.note, programLimits.text)) refuse(at + '.note', badText);
        if (item.note !== undefined) notes++;
        sets += groups(item.groups, at + '.groups', refuse, allowRawRest).count;
        exercises++;
      } else {
        if (!['choice','guidance','note'].includes(item.type as string)) refuse(at + '.type', 'Use exercise, choice, guidance or note.');
        if (!text(item.text, programLimits.text)) refuse(at + '.text', badText);
        if (item.type === 'note') notes++;
        if (item.type === 'guidance') guidance++;
        if (item.type === 'choice') choices++;
      }
    }
    if (sets > programLimits.sets) refuse(path + '.items', 'At most ' + programLimits.sets + ' sets per day.');
    if (exercises > programLimits.exercises) refuse(path + '.items', 'At most ' + programLimits.exercises + ' exercises per day.');
    if (counts && validDay(d)) {
      counts.push({ block: d.block, week: d.week, day: d.day, exercises, sets, notes, guidance, choices });
    }
  }
  if (plans.length && days.size < 72) {
    const missing = [];
    for (let b = 1; b <= 3; b++) for (let w = 1; w <= 4; w++) for (let d = 1; d <= 4; d++) {
      const key = [b, w, d].join('-');
      if (!days.has(key)) missing.push(key);
    }
    if (missing.length) refuse('template.days', 'Missing required block-week-day ' + missing.join(', ') + '.');
  }
}

function index(v: unknown) {
  fields(v, 'version activeId programs progress', 'otherProgress otherActiveIds');
  check(v.version === 1);
  list(v.programs, programLimits.templates);
  list(v.progress, programLimits.templates);
  const keys = new Set<string>();
  for (const card of v.programs) {
    fields(card, 'id name importedAt');
    check(programId(card.id) && !keys.has(card.id) && name(card.name) && validTime(card.importedAt));
    keys.add(card.id);
  }
  const known = (key: unknown) => key === null || (programId(key) && keys.has(key));
  check(known(v.activeId) && v.progress.length === keys.size);
  const fresh = unique();
  if (v.otherActiveIds !== undefined) {
    list(v.otherActiveIds, programLimits.templates);
    check(v.otherActiveIds.every(known));
  }
  if (v.otherProgress !== undefined) list(v.otherProgress, 100);
  for (const row of v.progress) {
    fields(row, 'id next cursorId', 'fromCursorId lastSessionId');
    fresh(row.id);
  }
  for (const row of [...v.progress, ...v.otherProgress ?? []]) {
    fields(row, 'id next cursorId', 'fromCursorId lastSessionId');
    check(programId(row.id) && keys.has(row.id) && id(row.cursorId)
      && (row.fromCursorId === undefined || id(row.fromCursorId)) && (row.lastSessionId === undefined || id(row.lastSessionId)));
    if (row.next !== null) day(row.next);
  }
}
function origin(v: unknown) {
  fields(v, 'id day expectedCursorId');
  check(programId(v.id) && id(v.expectedCursorId));
  day(v.day);
}
function checkExercise(ex: unknown, fresh: ReturnType<typeof unique>, log: boolean) {
  fields(ex, log ? 'id groups sets name' : 'id groups sets', log ? 'plannedExerciseId memo' : 'plannedExerciseId');
  fresh(ex.id);
  check(ex.plannedExerciseId === undefined || id(ex.plannedExerciseId));
  if (log) check(name(ex.name) && (ex.memo === undefined || validWriting(ex.memo, 'memo')));
  const { ids } = groups(ex.groups);
  list(ex.sets, programLimits.sets, 1);
  for (const s of ex.sets) {
    fields(s, log ? 'id groupId actualRpe kg reps restSeconds done' : 'id groupId actualRpe', 'actualSeconds skipped');
    fresh(s.id);
    check(id(s.groupId) && ids.has(s.groupId) && (s.actualRpe === null || validRpe(s.actualRpe)));
    if (s.skipped !== undefined) check(s.skipped === true && !s.done &&
      (ex.groups as SetGroup[]).some(g => g.id === s.groupId && g.kind === 'warmup'));
    const target = ids.get(s.groupId);
    const timed = target && typeof target === 'object' && 'seconds' in target;
    if (s.actualSeconds !== undefined) check(timed && integer(s.actualSeconds, 86400, 0));
    if (log) check(typeof s.kg === 'string' && s.kg.length <= 16 && validKg(s.kg) && s.kg !== '.'
      && typeof s.reps === 'string' && s.reps.length <= 9 && validReps(s.reps) && (!timed || !s.reps)
      && integer(s.restSeconds, 86400, 0) && typeof s.done === 'boolean');
  }
  return ex.sets.length;
}
function session(v: unknown, key: string, regular: boolean) {
  fields(v, 'id name start end date blocks' + (regular ? ' basis' : ' program'), regular ? 'routineId readinessId' : 'readinessId');
  check(id(v.id) && name(v.name) && validTime(v.start) && v.start > 0 && validTime(v.end) && v.end >= v.start
    && parseRecordDate(v.date) && key.startsWith(logKey(v.start, 0, regular).slice(0, -1))
    && (v.readinessId === undefined || id(v.readinessId)) && (v.routineId === undefined || id(v.routineId)));
  if (regular) {
    readWorkout(monthKey(v.start), { version: 1, rows: [v.basis] });
    const basis = v.basis as Entry;
    check(basis.id === v.id && basis.start === v.start && basis.end === v.end);
  } else origin(v.program);
  list(v.blocks, programLimits.exercises, 1);
  const fresh = unique();
  let count = 0, exercises = 0;
  for (const block of v.blocks) {
    list(block, programLimits.exercises, 1);
    for (const ex of block) {
      count += checkExercise(ex, fresh, true);
      check(count <= programLimits.sets && ++exercises <= programLimits.exercises);
    }
  }
  if (regular) {
    const { basis, blocks } = v as SessionExtra;
    check(basis.name === v.name && basis.blocks.length === blocks.length);
    blocks.forEach((block, i) => {
      check(block.length === basis.blocks[i].length);
      block.forEach((ex, j) => {
        const [label, sets] = basis.blocks[i][j];
        const info = exerciseInfo(label);
        check(ex.name === info.name && ex.memo === info.memo && ex.sets.length === sets.length);
        ex.sets.forEach((s, k) => {
          const [kg, reps, seconds, done] = sets[k];
          check(s.kg === kg && s.reps === reps && s.restSeconds === seconds && s.done === done);
        });
      });
    });
  }
}
function routine(v: unknown) {
  fields(v, 'id basis slots');
  readWorkout(routinesKey, { version: 1, rows: [v.basis] });
  const basis = v.basis as Entry;
  check(id(v.id) && v.id === basis.id && basis.start === 0);
  list(v.slots, programLimits.exercises);
  const fresh = unique();
  for (const slot of v.slots) {
    fields(slot, 'block exercise groups');
    check(integer(slot.block, 9999, 0) && integer(slot.exercise, 9999, 0));
    fresh(slot.block + '/' + slot.exercise);
    check(basis.blocks[slot.block]?.[slot.exercise]?.[1].length === groups(slot.groups).count);
  }
}
export const readinessFields = ['overall', 'sleep', 'nutrition', 'motivation', 'confidence', 'stress', 'fatigue'] as const;
export const maxFields = ['squatKg', 'benchKg', 'deadliftKg'] as const;
function measurements(v: unknown, key: string) {
  fields(v, 'id date', key === maxKey ? maxFields.join(' ') : 'bodyweightKg ' + readinessFields.join(' '));
  check(id(v.id) && typeof v.date === 'string' && parseRecordDate(v.date) && Object.keys(v).length > 2
    && (key === maxKey || key === readinessKey(v.date)));
  for (const [field, value] of Object.entries(v)) {
    if (field !== 'id' && field !== 'date') check(field.endsWith('Kg') ? validMeasurement(value) : validScore(value));
  }
}
function validatePage(key: string, value: unknown): asserts value is ProgramPage {
  const kind = programKeyKind(key);
  check(kind);
  if (kind === 'template') {
    inspectTemplate(value, invalid);
    check(key === templateKey((value as ProgramTemplate).id));
    return;
  }
  if (kind === 'index') return index(value);
  fields(value, 'version rows', 'conflicts');
  check(value.version === 1);
  list(value.rows, programLimits.rows);
  if (value.conflicts !== undefined) list(value.conflicts, programLimits.rows);
  const fresh = unique();
  function item(row: unknown) {
    if (kind === 'log' || kind === 'extra') session(row, key, kind === 'extra');
    else if (kind === 'groups') routine(row);
    else measurements(row, key);
  }
  for (const row of value.rows) {
    if (row && typeof row === 'object' && 'deleted' in row) {
      fields(row, 'deleted id');
      check(row.deleted === true);
    } else item(row);
    fresh((row as Item).id);
  }
  const known = new Set(value.rows.map(row => (row as Item).id));
  for (const row of value.conflicts ?? []) {
    item(row);
    check(known.has((row as Item).id));
  }
}

function decode(raw: string, max: number): unknown {
  if (typeof raw !== 'string' || raw.length > max || bytesOf(raw) > max) throw new ProgramError('limit');
  try { return JSON.parse(raw); } catch { throw new ProgramError(); }
}
export function readProgramPage(key: string, raw: string): ProgramPage {
  const value = decode(raw, byteLimit(key));
  validatePage(key, value);
  return value;
}
export function encodeProgramPage(key: string, value: ProgramPage): string {
  validatePage(key, value);
  const raw = JSON.stringify(value);
  if (bytesOf(raw) > byteLimit(key)) throw new ProgramError('limit');
  return raw;
}

// A complete, local-only live snapshot. Validate the strict encoded draft,
// including its source and rest state, before pairing any extra fields by ID.
export function readProgramDraft(raw: string): ProgramDraft {
  const v = decode(raw, programLimits.pageBytes);
  fields(v, 'version date draft exercises', 'program readinessId');
  check(v.version === 1 && parseRecordDate(v.date) && (v.readinessId === undefined || id(v.readinessId)));
  if (v.program !== undefined) origin(v.program);
  readWorkoutPage(liveKey, { version: 1, live: v.draft });
  const draft = v.draft as Draft;
  check(draft && (!v.program || draft.source === null));
  const expected = draft.blocks.flat();
  list(v.exercises, programLimits.exercises);
  check(v.exercises.length === expected.length);
  const fresh = unique();
  let count = 0;
  v.exercises.forEach((ex, i) => {
    count += checkExercise(ex, fresh, false);
    const meta = ex as ExerciseGroups;
    check(count <= programLimits.sets && meta.id === expected[i].id && meta.sets.length === expected[i].sets.length
      && meta.sets.every((s, j) => s.id === expected[i].sets[j].id));
  });
  for (const ex of expected) Object.assign(ex, exerciseInfo(ex.name));
  return v as ProgramDraft;
}

export function encodeProgramDraft(live: ProgramDraft): string {
  const blocks = live.draft.blocks.map(block => block.map(({ name, memo, note, ...rest }) =>
    ({ ...rest, name: exerciseLabel(name, note, memo) })));
  const raw = JSON.stringify({ ...live, draft: { ...live.draft, blocks } });
  readProgramDraft(raw);
  return raw;
}
