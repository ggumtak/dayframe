export type Values = { kg: string; reps: string };
export type Lift = Values & { id: string; seconds: number; done: boolean; last: Values | null };
export type Exercise = { id: string; name: string; note?: string; memo?: string; sets: Lift[] };
export type Block = Exercise[];
export type Rest = { from: string; start: number; end: number | null };

// No UI ids or previous-value snapshots in the archive.
type SavedSet = [kg: string, reps: string, seconds: number, done: boolean];
type SavedExercise = [name: string, sets: SavedSet[]];
export type Entry = { id: string; name: string; start: number; end: number; blocks: SavedExercise[][] };
export type Draft = {
  id: string; name: string; start: number; source: Entry | null; blocks: Block[];
  selected: string | null; rest: Rest | null; lastAction: number;
  undo: { id: string; rest: Rest | null; selected: string | null; lastAction: number } | null;
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2);

// v1 requires exact keys and tuple lengths, even in .active. Keep the second
// line readable there. U+2063 distinguishes it from ordinary pasted text.
const noteLine = '\n비고\u2063 · ';
// Put the session line BEFORE the note. Pasting even an exact memo marker
// into a multiline note cannot turn it into a diary entry or an alternative.
const memoLine = '\n메모\u2063 · ';
export const memoLimit = 200;
export const tipLimit = 500;
export const validWriting = (s: unknown, kind: 'memo' | 'tip'): s is string =>
  typeof s === 'string' && s.length <= (kind === 'memo' ? memoLimit : tipLimit)
  && !/[\0\uD800-\uDFFF]/u.test(s) && (kind !== 'memo' || !/[\r\n\u2028\u2029]/.test(s));

export function exerciseInfo(label: string): { name: string; note?: string; memo?: string } {
  const at = label.indexOf(noteLine);
  const name = at > 0 ? label.slice(0, at) : label;
  const line = name.indexOf(memoLine);
  const memo = line > 0 ? name.slice(line + memoLine.length) : '';
  const info = memo && validWriting(memo, 'memo') ? { name: name.slice(0, line), memo } : { name };
  return at > 0 ? { ...info, note: label.slice(at + noteLine.length) } : info;
}
export function exerciseLabel(name: string, note?: string, memo?: string) {
  if (memo && !validWriting(memo, 'memo')) throw new Error('Invalid workout memo');
  return name + (memo?.trim() ? memoLine + memo.trim() : '') + (note ? noteLine + note : '');
}

// 3.5.0 generated base36 ids. Keep each session unique and its origin stable
// through renames, reorders and edits to a history entry.
export const routineOrigin = '/routine/';
export const clean = (s: string) => s.toLowerCase().replace(/\s/g, '');
export const validKg = (s: string) => /^\d*([.]\d*)?$/.test(s);
export const validReps = (s: string) => /^\d*$/.test(s);
export const validTime = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 253402300799999;

export function previous(history: Entry[], name: string) {
  for (const row of history) {
    for (const group of row.blocks) for (const [exercise, sets] of group) {
      if (clean(exerciseInfo(exercise).name) === clean(name) && sets.some(s => s[3])) return sets;
    }
  }
  return [];
}

export function lift(target?: Values & { seconds: number }, last?: SavedSet): Lift {
  const prior = last?.[3] ? { kg: last[0], reps: last[1] } : null;
  return { id: uid(), kg: prior?.kg ?? target?.kg ?? '', reps: prior?.reps || target?.reps || '',
    seconds: target?.seconds ?? 90, done: false, last: prior };
}

export function openDraft(source: Entry | null, live: boolean, history: Entry[], now = Date.now()): Draft {
  const blocks = source?.blocks.map((group, i) => group.map(([label, rows], j) => {
    const info = exerciseInfo(label);
    // A 3.5.0 client may have copied the whole performed label into a routine.
    if (live || !source.start) delete info.memo;
    const last = live ? previous(history, info.name) : [];
    // The existing opaque live id links back to this slot after sorting or regrouping.
    const id = live ? uid() + '/slot/' + i + '/' + j : uid();
    return { id, ...info, sets: rows.map(([kg, reps, seconds, done], i) => ({
      ...lift({ kg, reps, seconds }, last[i]), done: !live && done,
    })) };
  })) ?? [];
  return { id: live ? uid() + (source ? routineOrigin + source.id : '') : source?.id ?? uid(), name: source?.name ?? (live ? '자유 운동' : ''),
    start: live ? now : source?.start ?? 0, source, blocks, selected: null, rest: null, undo: null, lastAction: now };
}

export function archive(draft: Draft, routine: boolean, end: number): Entry {
  // A live session started on 3.5.0 still has its source when finished here.
  const id = draft.source?.start === 0 && !draft.id.includes(routineOrigin) ? draft.id + routineOrigin + draft.source.id : draft.id;
  return { id: routine ? draft.source?.id ?? draft.id : id, name: draft.name.trim(),
    start: routine ? 0 : draft.start, end: routine ? 0 : Math.max(draft.start, end),
    blocks: draft.blocks.map(group => group.map(ex => [exerciseLabel(ex.name, ex.note, routine ? undefined : ex.memo),
      ex.sets.map(s => [s.kg === '.' ? '' : s.kg, s.reps, s.seconds, !routine && s.done])])) };
}

export const routinesKey = 'dayframe-workout-v1';
export const liveKey = '.active';
export const monthKey = (start: number) => routinesKey + '-' + new Date(start).toISOString().slice(0, 7);
export const isWorkoutKey = (key: string) => key === routinesKey || /^dayframe-workout-v1-\d{4}-(0[1-9]|1[012])$/.test(key);
export type Row = Entry | { id: string; deleted: true };
export type File = { version: 1; rows: Row[]; orders?: string[][] };
export type Page = File | { version: 1; live: Draft | null };

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const name = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const fields = (v: unknown, keys: string): v is Record<string, unknown> =>
  object(v) && Object.keys(v).sort().join() === keys;
const duration = (v: unknown) => validTime(v) && v <= 86400;
const values = (kg: unknown, reps: unknown) => typeof kg === 'string' && validKg(kg) && typeof reps === 'string' && validReps(reps);
const idOrNull = (id: unknown) => id === null || name(id);
const validRest = (v: unknown) => v === null || (fields(v, 'end,from,start') && name(v.from)
  && validTime(v.start) && (v.end === null || (validTime(v.end) && v.end > v.start)));
function unique() {
  const seen = new Set<string>();
  return (v: unknown) => name(v) && !seen.has(v) && !!seen.add(v);
}

function validEntry(key: string, v: unknown) {
  return fields(v, 'blocks,end,id,name,start') && name(v.id) && name(v.name)
    && validTime(v.start) && validTime(v.end) && v.end >= v.start
    && (key === routinesKey ? !v.start && !v.end : v.start > 0 && monthKey(v.start) === key)
    && Array.isArray(v.blocks) && v.blocks.every(g => Array.isArray(g) && g.length && g.every(ex =>
      Array.isArray(ex) && ex.length === 2 && name(ex[0]) && Array.isArray(ex[1]) && ex[1].length
      && ex[1].every(s => Array.isArray(s) && s.length === 4 && values(s[0], s[1]) && duration(s[2]) && typeof s[3] === 'boolean')));
}

function validLive(d: unknown) {
  const fresh = unique();
  return fields(d, 'blocks,id,lastAction,name,rest,selected,source,start,undo') && name(d.id) && name(d.name)
    && validTime(d.start) && d.start > 0 && validTime(d.lastAction) && idOrNull(d.selected)
    && (d.source === null || validEntry(routinesKey, d.source)) && validRest(d.rest)
    && (d.undo === null || (fields(d.undo, 'id,lastAction,rest,selected') && name(d.undo.id) && validTime(d.undo.lastAction)
      && idOrNull(d.undo.selected) && validRest(d.undo.rest)))
    && Array.isArray(d.blocks) && d.blocks.every(g => Array.isArray(g) && g.length && g.every(e =>
      fields(e, 'id,name,sets') && fresh(e.id) && name(e.name) && Array.isArray(e.sets) && e.sets.length
      && e.sets.every(s => fields(s, 'done,id,kg,last,reps,seconds') && fresh(s.id) && values(s.kg, s.reps)
        && typeof s.done === 'boolean' && duration(s.seconds)
        && (s.last === null || (fields(s.last, 'kg,reps') && values(s.last.kg, s.last.reps))))));
}

export function readWorkout(key: string, raw: unknown): File {
  const fresh = unique();
  const withOrders = key === routinesKey && fields(raw, 'orders,rows,version') && Array.isArray(raw.orders)
    && raw.orders.every(order => Array.isArray(order) && order.every(unique()));
  if (!isWorkoutKey(key) || !(fields(raw, 'rows,version') || withOrders) || raw.version !== 1 || !Array.isArray(raw.rows)
    || !raw.rows.every(v => object(v) && fresh(v.id) && ((fields(v, 'deleted,id') && v.deleted === true) || validEntry(key, v)))) {
    throw new Error('Unreadable workout archive');
  }
  return raw as File;
}

export function readWorkoutPage(key: string, raw: unknown): Page {
  if (key !== liveKey) return readWorkout(key, raw);
  if (!fields(raw, 'live,version') || raw.version !== 1 || (raw.live !== null && !validLive(raw.live))) {
    throw new Error('Unreadable local workout');
  }
  return raw as Page;
}

export const workoutBackupKey = 'dayframe-workout-previous-v1';

export function restoreRotation(current: File, previous: File): File {
  // Preserve alternate orders and retire IDs added since the snapshot.
  const prior = new Set(previous.rows.map(r => r.id));
  const removed = current.rows.filter(r => !prior.has(r.id)).map(({ id }) => ({ id, deleted: true as const }));
  return readWorkout(routinesKey, { ...current, rows: [...previous.rows, ...removed] });
}
