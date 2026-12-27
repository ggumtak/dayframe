import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification';
import { current, type Draft, type Exercise, type Lift, mark, packed, point, pointed, pointer, sequence, skip, weight } from './model.ts';
import { copy } from './program/copy.ts';
import { groupOf, timed, warmupIds } from './program/live.ts';
import type { RunningDraft } from './runningDraft.ts';

const LABEL = 90;
/** The set and its numbers whole, then as much of the name as fits: cut short, 12회 would read 1. */
function label(name: string, ...rest: string[]) {
  // Tabs and line breaks hold the text together.
  const head = rest.filter(Boolean).join(' · ') + ' · ', plain = name.replace(/[\u0000-\u001f]+/g, ' ').trim();
  return head + (head.length + plain.length > LABEL ? plain.slice(0, Math.max(0, LABEL - 1 - head.length)) + '…' : plain);
}
const unitOf = (meta: ExerciseGroups[], exercise: Exercise, set: Lift) =>
  timed(groupOf(meta.find(row => row.id === exercise.id), set.id)) ? copy.seconds : copy.times;
/** What a button is for, in full: the exercise, its numbers and what kind of set. Once one is another, it records nothing. */
const textOf = (exercise: Exercise, set: Lift, meta: ExerciseGroups[], warmups: ReadonlySet<string>) =>
  [exercise.name, set.kg, set.reps, unitOf(meta, exercise, set), warmups.has(set.id) ? 'warmup' : 'work'].map(packed).join(',');
/** Added to that for a set that was skipped and comes round again. */
const AGAIN = '*';

/**
 * All that Android needs to go on from set to set by itself (WorkoutSteps.kt): one line about the draft, then one for
 * each open set in the order of the screen. `idle`: how long after its last action a workout is forgotten.
 */
export function workoutSteps(d: Draft, meta: ExerciseGroups[], idle: number): string | undefined {
  if (!d.blocks.length) return;
  const warmups = warmupIds(meta);
  const { at, through, skipped } = pointer(d.selected);
  const lines = [[1, through, idle, packed(at ?? ''), skipped.map(packed).join(',')].join('\t')];
  const add = (spot: ReturnType<typeof sequence>[number], turn: string) => {
    const { exercise, set, index } = spot;
    const unit = unitOf(meta, exercise, set);
    const goal = [set.kg && weight(set.kg), set.reps && set.reps + unit].filter(Boolean).join(' × ');
    lines.push([packed(set.id), turn, set.seconds, textOf(exercise, set, meta, warmups), label(exercise.name, index + 1 + '세트', goal)].join('\t'));
  };
  // A warm-up is only ever done on purpose: it has no turn, and is there only while it is the set to do.
  const now = at && warmups.has(at) ? current(d, warmups) : undefined;
  if (now?.set.id === at) add(now!, '-');
  for (const spot of sequence(d.blocks, warmups)) {
    if (!spot.set.done) add(spot, d.blocks.indexOf(spot.group) + '.' + spot.round);
  }
  return lines.join('\n');
}

/**
 * One press in the status bar, as if it had been made on the screen at that moment. The draft keeps how far it got, in
 * the same write: each press counts once, also if the app ends right after. `sure`: whether `meta` is what is known of
 * its sets. Else the kind of a set cannot say that it is another.
 */
export function applyPress(d: Draft, { n, kind, key, print, at }: WorkoutPress, meta: ExerciseGroups[] = [], sure = true, warmups = warmupIds(meta)): Draft {
  const { through, skipped } = pointer(d.selected);
  if (n <= through) return d;
  let next = d;
  if (kind === 'rest') {
    if (d.rest && String(d.rest.start) === key) next = { ...d, rest: null };
  } else {
    const exercise = d.blocks.flat().find(e => e.sets.some(s => s.id === key)), set = exercise?.sets.find(s => s.id === key);
    const said = (text: string) => sure ? text + (skipped.includes(key) ? AGAIN : '') === print :
      text.split(',', 3).join() === print.split(',', 3).join();
    // Done in the app meanwhile, it stays done. Changed there, it is not what the button said.
    if (exercise && set && !set.done && said(textOf(exercise, set, meta, warmups))) {
      next = kind === 'skip' ? skip(d, key, warmups) : mark(d, key, at, warmups);
      if (kind === 'done' && at < d.lastAction) {
        // The app went on since: the set counts, but the clocks and the current set are those of what came later.
        const now = pointer(d.selected).at;
        next = { ...next, rest: d.rest, lastAction: d.lastAction, undo: d.undo, selected: point(d.selected, now === key ? null : now, new Set([key])) };
      }
    }
  }
  return { ...next, selected: pointed({ ...pointer(next.selected), through: n }) };
}
export function applyPresses(d: Draft, presses: WorkoutPress[], meta: ExerciseGroups[] = [], sure = true) {
  const warmups = warmupIds(meta);
  return presses.reduce((next, press) => applyPress(next, press, meta, sure, warmups), d);
}

type Native = {
  workoutPresses?(): WorkoutPress[];
  workoutPressesDone?(ns: number[]): void;
};
/** The running workout `id`. Null: it runs no more. Undefined: that cannot be said now. */
export type FindRunning = (id: string) => Pick<RunningDraft, 'press'> | null | undefined;
/** The name Android knows a running workout by. A press waits for the account it was made in. */
export const sessionName = (owner: string, id: string) => owner + ' ' + id;

/**
 * Presses in the status bar, on their way into the workout. Android keeps each until it is told that it is saved
 * (`workoutPressesDone`); it has shown and timed it long before.
 */
export function createPresses(native: Native | null) {
  let again: { owner: string; open: () => Promise<FindRunning> } | undefined;
  let running: Promise<void> | undefined;
  /** What is not saved yet of `owner`, or of one workout. Throws if Android cannot say. */
  function read(owner: string, id = '') {
    if (!native?.workoutPresses || !native.workoutPressesDone) return [];
    return native.workoutPresses().filter(({ session }) => id ? session === sessionName(owner, id) : session.startsWith(owner + ' '));
  }
  function done(presses: WorkoutPress[]) {
    if (presses.length) native?.workoutPressesDone?.(presses.map(press => press.n));
  }
  async function round({ owner, open }: NonNullable<typeof again>) {
    const all = read(owner);
    if (!all.length) return;
    const find = await open();
    for (const session of new Set(all.map(press => press.session))) {
      const presses = all.filter(press => press.session === session);
      try {
        const workout = find(session.slice(owner.length + 1));
        const saved = workout?.press(presses);
        if (saved) await saved;
        if (saved || workout === null) done(presses);
      } catch { /* These stay with Android for the next time. */ }
    }
  }
  return {
    read, done,
    /** Applies what is waiting for `owner`. What cannot be saved now stays with Android for the next time. */
    apply(owner: string, open: () => Promise<FindRunning>): Promise<void> {
      again = { owner, open };
      return running ??= (async () => {
        while (again) {
          const now = again;
          again = undefined;
          try { await round(now); } catch { /* They stay as well. */ }
        }
      })().finally(() => { running = undefined; });
    },
  };
}
