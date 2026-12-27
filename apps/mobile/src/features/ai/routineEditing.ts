import {
  type Entry, exerciseInfo, exerciseLabel, readWorkout, restoreRotation, routinesKey, uid, validKg, validReps,
} from '../../../../../packages/shared/workout.ts';
import { same } from '../sync/records.ts';
import { history, orderRoutines, restoreEntry, routines, saveEntry, type WorkoutBook } from '../workout/state.ts';
import { timed } from '../workout/program/live.ts';
import { groupsFor, storedGroups, type ProgramBook } from '../workout/program/state.ts';
import { recordCopy as c } from './recordCopy.ts';
import { RoutineChanged } from './skinEditing.ts';

// 에일리 names one exercise, one routine or one saved session. The rest of a routine is copied from the stored one, and
// the stored one must still be the one the request was made from.
type Saved = Entry['blocks'][number][number];
type Sets = Saved[1];
type Place = { plan: Entry; block: number; exercise: number; timed?: boolean[] };
type Unit = '초' | '회' | '';
export type Previous = { revision: number; page: ReturnType<typeof readWorkout> };
export type RoutineTargets = {
  owner: string; plans: Entry[]; logs: Map<string, { entry: Entry; view: { target_id: string; date: string; time: string; workout: string } }>;
  /** `held`: something in the routine is stored as held for a time. */
  targets: Map<string, ({ plan: Entry } | Place) & { view: unknown; held?: boolean }>; previous?: Previous;
};
export const ROUTINE_PARAMS = ['exercise_name', 'exercise_sets', 'exercise_rest', 'exercise_note', 'exercise_remove', 'exercise_lines'] as const;

type Edit =
  | { kind: 'delete_workout_record'; entry: Entry }
  | { kind: 'delete_workout_routine'; plan: Entry }
  | { kind: 'add_workout_routine'; added: Entry }
  | { kind: 'edit_workout_routine'; plan: Entry; name?: string; lines?: Saved[]; place?: Place; exercise?: Saved | null }
  | { kind: 'reorder_workout_routines'; before: Entry[]; order: Entry[] }
  | { kind: 'restore_workout_routines'; previous: Previous };
export type RoutineEdit = Edit & { routineOwner: string; title: string; detail: string };

const setText = (sets: Sets) => sets.map(([kg, reps]) => kg + 'x' + reps).join(', ');
/** The same on a card, where a number without a weight says what it is. With an empty set, how many there are. */
const shownSets = (sets: Sets, unit: (set: number) => Unit) => {
  const said = sets.map(([kg, reps], i) => !reps ? kg && kg + 'kg' : (kg && kg + 'x') + reps + (kg && unit(i) !== '초' ? '' : unit(i))).filter(Boolean);
  return [said.join(', '), said.length < sets.length && sets.length + '세트'].filter(Boolean).join(' · ');
};
const restText = (sets: Sets) => [...new Set(sets.map(set => set[2]))].length > 1 ? sets.map(set => set[2]).join(', ') : String(sets[0][2]);
const summary = ([label, sets]: Saved, unit: (set: number) => Unit = () => '회') => {
  const { name, note } = exerciseInfo(label);
  return [name, shownSets(sets, unit), c.rest(restText(sets)), note].filter(Boolean).join(' · ');
};

/** Each routine and exercise whole, under its own target. */
export function routineViews(plans: Entry[], programs?: ProgramBook) {
  const targets: RoutineTargets['targets'] = new Map();
  const views = plans.map((plan, i) => {
    const target_id = 'plan-' + i, slots = programs && groupsFor(programs, plan)?.slots;
    const held = !!programs && !!storedGroups(programs, plan.id)?.slots.some(slot => slot.groups.some(group => timed(group)));
    const exercises = plan.blocks.flatMap((group, block) => group.map(([label, sets], exercise) => {
      const { name, note } = exerciseInfo(label), id = target_id + '-' + block + '-' + exercise;
      const view = { target_id: id, name, sets: setText(sets), rest: restText(sets), ...(note && { note }), ...(group.length > 1 && { superset: block + 1 }) };
      const groups = slots?.find(slot => slot.block === block && slot.exercise === exercise)?.groups;
      targets.set(id, { plan, block, exercise, view, held, timed: groups?.flatMap(group => Array<boolean>(group.sets).fill(!!timed(group))) });
      return view;
    }));
    const view = { target_id, name: plan.name, exercises };
    targets.set(target_id, { plan, view, held });
    return view;
  });
  return { views, targets };
}

/** The copy an outside assistant's save left behind, only while nothing was changed after it (the same rule as the 운동 screen). */
export function previousRoutines(row: { revision: number; base?: unknown; pending?: unknown } | undefined, backup: { payload?: unknown } | undefined): Previous | undefined {
  const copy = backup?.payload as { version?: number; revision?: number; previous?: unknown } | undefined;
  if (!row?.base || row.pending || copy?.version !== 1 || copy.revision !== row.revision - 1) return undefined;
  try {
    return { revision: row.revision, page: restoreRotation(readWorkout(routinesKey, row.base), readWorkout(routinesKey, copy.previous)) };
  } catch { return undefined; }
}
const names = (page: Previous['page']) => page.rows.flatMap(row => 'deleted' in row ? [] : [row.name]);
export const previousView = (previous: Previous) => ({ target_id: 'previous', routines: names(previous.page) });

/** `60x10, 60x8` with an empty weight for a bodyweight set. Rest is kept from the set it replaces. */
function parseSets(text: string, rest: string, prior?: Sets): Sets | null {
  const rests = rest ? rest.split(',').map(s => s.trim()) : [];
  const parts: string[] = text ? text.split(',').map(s => s.trim()) : prior?.map(([kg, reps]) => kg + 'x' + reps) ?? [];
  if (!parts.length || parts.length > 30 || (rests.length > 1 && rests.length !== parts.length)
    || !rests.every(s => /^\d{1,5}$/.test(s) && Number(s) <= 86400)) return null;
  const sets: Sets = [];
  for (const [i, part] of parts.entries()) {
    const [kg, reps, ...more] = part.split(/\s*[x×*]\s*/i);
    if (more.length || reps === undefined || !validKg(kg) || kg === '.' || !validReps(reps) || kg.length > 16 || reps.length > 9) return null;
    const before = prior?.[i] ?? prior?.at(-1);
    sets.push([kg, reps, rests.length ? Number(rests[i] ?? rests[0]) : before?.[2] ?? 90, false]);
  }
  return sets;
}
const plainName = (s: string) => !!s && s.length <= 200 && !/[\r\n\0]/.test(s) && exerciseInfo(' ' + s).name === ' ' + s;
const plainNote = (s: string) => s.length <= 1000 && !s.includes('\0');

/** One exercise per line: name | sets | rest seconds | 비고. */
function parseLines(text: string): Saved[] | null {
  const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  if (!lines.length || lines.length > 40) return null;
  const result: Saved[] = [];
  for (const line of lines) {
    const [name, reps = '', rest = '', ...note] = line.split('|').map(s => s.trim());
    const sets = parseSets(reps, rest), extra = note.join(' | ');
    if (!plainName(name) || !reps || !sets || !plainNote(extra)) return null;
    result.push([exerciseLabel(name, extra || undefined), sets]);
  }
  return result;
}

export function parseRoutineEdit(kind: Edit['kind'], id: string, fields: ReadonlyMap<string, unknown>, w: RoutineTargets,
  shown: (view: unknown) => boolean): RoutineEdit | null {
  const get = (key: string) => typeof fields.get(key) === 'string' ? (fields.get(key) as string).trim() : '';
  const only = (...keys: string[]) => [...fields.keys()].every(key => keys.includes(key) && !!get(key));
  const base = { routineOwner: w.owner };
  if (kind === 'delete_workout_record') {
    const log = w.logs.get(id);
    if (!log || fields.size || !shown(log.view)) return null;
    const { date, time, workout } = log.view;
    return { ...base, kind, entry: log.entry, title: date + ' ' + time + ' · ' + workout, detail: c.workoutUndo };
  }
  if (kind === 'restore_workout_routines') {
    if (id !== 'previous' || fields.size || !w.previous || !shown(previousView(w.previous))) return null;
    return { ...base, kind, previous: w.previous, title: names(w.previous.page).join(' → ') || c.noRoutines, detail: c.restoreDetail };
  }
  if (kind === 'reorder_workout_routines') {
    const order = get('ordered_ids').split(',').map(key => w.targets.get(key.trim())).flatMap(t => t && !('block' in t) && shown(t.view) ? [t.plan] : []);
    if (id || !only('ordered_ids') || order.length !== w.plans.length || new Set(order).size !== order.length || same(order, w.plans)) return null;
    return { ...base, kind, before: w.plans, order, title: order.map(plan => plan.name).join(' → '), detail: w.plans.map(plan => plan.name).join(' → ') };
  }
  const title = get('title'), lines = fields.has('exercise_lines') ? parseLines(get('exercise_lines')) : undefined;
  if (lines === null || title.length > 200 || /[\r\n\0]/.test(title)) return null;
  if (kind === 'add_workout_routine') {
    if (id || !only('title', 'exercise_lines') || !title || !lines || w.plans.some(plan => plan.name === title)) return null;
    return { ...base, kind, added: { id: uid(), name: title, start: 0, end: 0, blocks: lines.map(line => [line]) }, title, detail: lines.map(line => summary(line)).join('\n') };
  }
  const target = w.targets.get(id);
  if (!target || !shown(target.view)) return null;
  const { plan } = target;
  // Where anything is held for a time, what a saved number counts depends on everything chosen together (matchGroups), so
  // the card gives the number alone.
  const saved = () => target.held ? '' : '회';
  if (kind === 'delete_workout_routine') {
    return !('block' in target) && !fields.size ? { ...base, kind, plan, title: plan.name, detail: c.routineUndo } : null;
  }
  if (!fields.size) return null;
  if (!('block' in target)) {
    if (!only('title', 'exercise_lines') || (title && (title === plan.name || w.plans.some(other => other.name === title)))) return null;
    return { ...base, kind, plan, ...(title && { name: title }), ...(lines && { lines }), title: title ? plan.name + ' → ' + title : plan.name,
      detail: (lines ?? []).map(line => '+ ' + summary(line, saved)).join('\n') };
  }
  const place = { plan, block: target.block, exercise: target.exercise };
  const [label, sets] = plan.blocks[place.block][place.exercise], old = exerciseInfo(label);
  if (fields.has('exercise_remove')) {
    if (!only('exercise_remove') || get('exercise_remove') !== 'true' || plan.blocks.flat().length < 2) return null;
    return { ...base, kind, plan, place, exercise: null, title: plan.name, detail: c.exerciseRemove(old.name) };
  }
  if (!only('exercise_name', 'exercise_sets', 'exercise_rest', 'exercise_note')) return null;
  const name = get('exercise_name') || old.name, asked = get('exercise_note');
  const note = !asked ? old.note : asked === 'clear' ? undefined : asked;
  const next = fields.has('exercise_sets') || fields.has('exercise_rest') ? parseSets(get('exercise_sets'), get('exercise_rest'), sets) : sets;
  if ((name !== old.name && !plainName(name)) || !plainNote(note ?? '') || !next) return null;
  const exercise: Saved = [exerciseLabel(name, note, old.memo), next];
  if (same(exercise, [label, sets])) return null;
  return { ...base, kind, plan, place, exercise, title: plan.name, detail: summary([label, sets], i => target.timed?.[i] ? '초' : '회') + ' → ' + summary(exercise, saved) };
}

export const isRoutineEdit = (op: object): op is RoutineEdit => 'routineOwner' in op;

/** The chosen edits as one change of the book. Any of them that no longer fits stops all of them. */
export function applyRoutines(book: WorkoutBook, owner: string, edits: RoutineEdit[]) {
  let next = book;
  const undo: ((now: WorkoutBook) => WorkoutBook)[] = [];
  const stop = () => { throw new RoutineChanged(); };
  const stored = (entry: Entry, list: Entry[]) => same(list.find(row => row.id === entry.id), entry);
  const byPlan = new Map<Entry, Extract<RoutineEdit, { kind: 'edit_workout_routine' }>[]>();
  if (!edits.length || edits.some(op => op.routineOwner !== owner || op.kind === 'restore_workout_routines')) stop();
  const order = edits.filter(op => op.kind === 'reorder_workout_routines');
  if (order.length > 1 || (order.length && edits.some(op => op.kind === 'delete_workout_routine' || op.kind === 'add_workout_routine'))) stop();
  const remove = (entry: Entry) => {
    next = saveEntry(next, null, entry);
    undo.push(now => {
      const back = restoreEntry(now, entry);
      return stored(entry, entry.start ? history(back) : routines(back)) ? back : stop() as never;
    });
  };
  // First the order: it compares with the routines as they were shown.
  for (const op of order) {
    if (op.kind !== 'reorder_workout_routines' || !same(routines(next), op.before)) { stop(); continue; }
    next = orderRoutines(next, op.order);
    const ids = op.order.map(plan => plan.id);
    undo.push(now => {
      if (!same(routines(now).map(plan => plan.id), ids)) stop();
      return orderRoutines(now, op.before);
    });
  }
  for (const op of edits) {
    if (op.kind === 'delete_workout_record') {
      if (!stored(op.entry, history(next))) stop();
      remove(op.entry);
    } else if (op.kind === 'delete_workout_routine') {
      if (!stored(op.plan, routines(next)) || edits.some(other => other.kind === 'edit_workout_routine' && other.plan === op.plan)) stop();
      remove(op.plan);
    } else if (op.kind === 'add_workout_routine') {
      if (routines(next).some(plan => plan.name === op.added.name)) stop();
      next = saveEntry(next, op.added);
      undo.push(now => saveEntry(now, null, op.added));
    } else if (op.kind === 'edit_workout_routine') byPlan.set(op.plan, [...byPlan.get(op.plan) ?? [], op]);
  }
  for (const [plan, ops] of byPlan) {
    if (!stored(plan, routines(next)) || ops.filter(op => op.name).length > 1) stop();
    const changed = new Map<string, Saved | null>();
    for (const { place, exercise } of ops) if (place && exercise !== undefined) {
      const at = place.block + '/' + place.exercise;
      if (changed.has(at)) stop();
      changed.set(at, exercise);
    }
    const blocks = plan.blocks.map((group, i) => group.flatMap((row, j) => {
      const own = changed.get(i + '/' + j);
      return own === undefined ? [row] : own ? [own] : [];
    })).filter(group => group.length).concat(ops.flatMap(op => op.lines ?? []).map(line => [line]));
    if (!blocks.length) stop();
    const value: Entry = { ...plan, name: ops.find(op => op.name)?.name ?? plan.name, blocks };
    next = saveEntry(next, value, plan);
    undo.push(now => {
      // saveEntry would keep a second copy of a routine changed since. Undo leaves that one alone instead.
      if (!stored(value, routines(now))) stop();
      return saveEntry(now, plan, value);
    });
  }
  // Each on its own, to be run from the last: one that no longer fits does not hold back the others.
  return { book: next, undo };
}
