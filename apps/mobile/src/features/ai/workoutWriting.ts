import { clean, type Entry, exerciseInfo, validWriting } from '../../../../../packages/shared/workout.ts';
import { type MemoTarget, setSessionMemo, type Tip } from '../../../../../packages/shared/workoutWriting.ts';
import { logicalDateForInstant, parsedDue } from '../../lib/dayMath.ts';
import { same } from '../sync/records.ts';
import { history, monthKey, routines, saveEntry, saveTip, tipsOf, type WorkoutBook } from '../workout/state.ts';
import type { ProgramBook } from '../workout/program/state.ts';
import { formatHHMM } from './time.ts';
import { type Previous, previousView, routineViews, type RoutineTargets } from './routineEditing.ts';

type Slot = {
  view: { target_id: string; date: string; time: string; workout: string; position: number; name: string; memo: string };
  entry: Entry; slot: MemoTarget;
};
type Cue = { view: { target_id: string; name: string; tip: string }; prior: Tip[] };
export type WorkoutTargets = { owner: string; slots: Slot[]; cues: Cue[] };
export type WorkoutEdit = { owner: string; text: string } & (
  { kind: 'set_workout_memo'; target: Slot } | { kind: 'set_workout_tip'; target: Cue }
);

// Keep the exact records for the apply guard on the phone. Only the
// explicitly attached excerpt goes to the model, never the live draft.
export function workoutAttachment(book: WorkoutBook, owner: string, date: string, zone: string, dayStart: number, previous?: Previous, programs?: ProgramBook) {
  const all = history(book), recent = all.slice(0, 3);
  const plans = routines(book);
  const tips = tipsOf(book);
  const names = new Map<string, string>();
  const slots: Slot[] = [];
  for (const entry of recent) {
    const iso = new Date(entry.start).toISOString();
    const day = logicalDateForInstant(iso, zone, dayStart);
    const clock = parsedDue({ due_at: iso, timezone: zone });
    if (!day || !clock) continue;
    let position = 0;
    entry.blocks.forEach((group, block) => group.forEach(([label], exercise) => {
      const { name, memo } = exerciseInfo(label);
      names.set(clean(name), name);
      slots.push({ entry, slot: { block, exercise, name }, view: {
        target_id: 'memo-' + slots.length, date: day.toString(), time: formatHHMM(clock.minutes),
        workout: entry.name, position: ++position, name, memo: memo ?? '',
      } });
    }));
  }
  for (const [key, [tip]] of tips) names.set(key, tip.name);
  for (const plan of plans) for (const group of plan.blocks) for (const [label] of group) {
    const { name } = exerciseInfo(label);
    if (!names.has(clean(name))) names.set(clean(name), name);
  }
  const cues: Cue[] = [];
  for (const [key, name] of names) {
    const prior = tips.get(key) ?? [];
    if (prior.length > 1) continue; // Resolve competing versions in the editor.
    cues.push({ prior, view: { target_id: 'tip-' + cues.length, name, tip: prior[0]?.text ?? '' } });
  }
  const writing = [...slots, ...cues].map(target => target.view);
  const { views, targets } = routineViews(plans, programs);
  const logs: RoutineTargets['logs'] = new Map();
  for (const [i, entry] of all.slice(0, 30).entries()) {
    const iso = new Date(entry.start).toISOString(), day = logicalDateForInstant(iso, zone, dayStart), clock = parsedDue({ due_at: iso, timezone: zone });
    const target_id = 'log-' + i;
    if (day && clock) logs.set(target_id, { entry, view: { target_id, date: day.toString(), time: formatHHMM(clock.minutes), workout: entry.name } });
  }
  // What can be changed comes first, so a long history is what a cut leaves out.
  return { area: '운동', date, workout: { owner, slots, cues }, routine: { owner, plans, logs, targets, previous } satisfies RoutineTargets,
    record: { writing, routines: views, ...(previous && { previous: previousView(previous) }), records: [...logs.values()].map(log => log.view),
      moreRecords: all.length > logs.size, recent } };
}

export function applyWorkoutEdit(book: WorkoutBook, owner: string, edit: WorkoutEdit) {
  if (owner !== edit.owner || !edit.text.trim()) throw new Error('Invalid workout edit');
  if (edit.kind === 'set_workout_tip') {
    return saveTip(book, edit.target.view.name, edit.text, edit.target.prior);
  }
  const { entry, slot } = edit.target;
  const row = book.get(monthKey(entry.start));
  const page = row?.pending ?? row?.base;
  if (!page || !('rows' in page) || !same(page.rows.find(r => r.id === entry.id), entry) || !validWriting(edit.text, 'memo')) {
    throw new Error('Workout changed');
  }
  return saveEntry(book, setSessionMemo(entry, slot, edit.text), entry);
}
