import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification';
import { current, type Draft, type Exercise, type Lift, mark, packed, point, pointed, pointer, sequence, skip, weight } from './model.ts';
import { copy } from './program/copy.ts';
import { groupOf, reconcile, timed, warmupIds } from './program/live.ts';
import { regularDraft, saveRegularDraft, type WorkoutPair } from './program/regular.ts';
import { programDraft, saveProgramDraft } from './program/state.ts';
import { liveOf, saveProgress } from './state.ts';

/** What the screen of the running workout knows about its sets. None for one from before 3.6 or changed by an older app. */
export function runningNotes(pair: WorkoutPair): ExerciseGroups[] {
  try { return regularDraft(pair)?.exercises ?? []; } catch { return []; }
}

const LABEL = 90;
/** The set and its numbers whole, then as much of the name as fits: cut short, 12회 would read 1. */
function label(name: string, ...rest: string[]) {
  // Tabs and line breaks hold the text together.
  const head = rest.filter(Boolean).join(' · ') + ' · ', plain = name.replace(/[\u0000-\u001f]+/g, ' ').trim();
  return head + (head.length + plain.length > LABEL ? plain.slice(0, Math.max(0, LABEL - 1 - head.length)) + '…' : plain);
}
const unitOf = (meta: ExerciseGroups[], exercise: Exercise, set: Lift) =>
  timed(groupOf(meta.find(row => row.id === exercise.id), set.id)) ? copy.seconds : copy.times;
/** What a button is for, in short: once the exercise or its numbers are others, it records nothing. */
function printOf(exercise: Exercise, set: Lift, unit: string) {
  let hash = 5381;
  for (const c of [exercise.name, set.kg, set.reps, unit].join('\0')) hash = (Math.imul(hash, 33) ^ c.codePointAt(0)!) >>> 0;
  return hash.toString(36);
}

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
    lines.push([packed(set.id), turn, set.seconds, printOf(exercise, set, unit), label(exercise.name, index + 1 + '세트', goal)].join('\t'));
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
 * the same write: each press counts once, also if the app ends right after.
 */
export function applyPress(d: Draft, { n, kind, key, print, at }: WorkoutPress, meta: ExerciseGroups[] = [], warmups = warmupIds(meta)): Draft {
  if (n <= pointer(d.selected).through) return d;
  let next = d;
  if (kind === 'rest') {
    if (d.rest && String(d.rest.start) === key) next = { ...d, rest: null };
  } else {
    const exercise = d.blocks.flat().find(e => e.sets.some(s => s.id === key)), set = exercise?.sets.find(s => s.id === key);
    // Done in the app meanwhile, it stays done. Changed there, it is not what the button said.
    if (exercise && set && !set.done && printOf(exercise, set, unitOf(meta, exercise, set)) === print) {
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
export function applyPresses(d: Draft, presses: WorkoutPress[], meta: ExerciseGroups[] = []) {
  const warmups = warmupIds(meta);
  return presses.reduce((next, press) => applyPress(next, press, meta, warmups), d);
}

/** Into the saved workout, while its screen is not there. A workout that no longer runs is left as it is. */
export function pressSaved(pair: WorkoutPair, session: string, presses: WorkoutPress[]): WorkoutPair {
  const live = liveOf(pair.workouts);
  if (live?.id === session) {
    let noted: ReturnType<typeof regularDraft> = null;
    try { noted = regularDraft(pair); } catch { /* An older app changed it: its screen goes without the notes as well. */ }
    if (!noted) return { ...pair, workouts: saveProgress(pair.workouts, applyPresses(live, presses)) };
    const draft = applyPresses(noted.draft, presses, noted.exercises);
    return saveRegularDraft(pair, { ...noted, draft, exercises: reconcile(draft, noted.exercises) }, session);
  }
  const running = programDraft(pair.programs);
  if (!running?.program || running.draft.id !== session) return pair;
  const draft = applyPresses(running.draft, presses, running.exercises);
  return { ...pair, programs: saveProgramDraft(pair.programs, { ...running, draft, exercises: reconcile(draft, running.exercises) }, session) };
}

/** The open screen of a workout. It holds the draft and writes it whole, so a press goes through it. Undefined: not now. */
export type PressScreen = (presses: WorkoutPress[]) => Promise<void> | undefined;
type Native = {
  workoutPresses?(): WorkoutPress[];
  workoutPressesDone?(ns: number[]): void;
};
type Save = (id: string, presses: WorkoutPress[]) => Promise<unknown>;
/** The name Android knows a running workout by. A press waits for the account it was made in. */
export const sessionName = (owner: string, id: string) => owner + ' ' + id;

/**
 * Presses in the status bar, on their way into the workout. Android keeps each until it is told that it is saved
 * (`workoutPressesDone`); it has shown and timed it long before.
 */
export function createPresses(native: Native | null) {
  const screens = new Map<string, PressScreen>();
  /** What went straight into the saved workout: a screen that read it before that has to be told. */
  const saved: { id: string; press: WorkoutPress }[] = [];
  const told = new Set<() => void>();
  let account: { owner: string; save: Save } | undefined;
  let running: Promise<void> | undefined;
  let again = false;
  function rows(owner: string, id = '') {
    if (!native?.workoutPressesDone) return [];
    try { return (native.workoutPresses?.() ?? []).filter(({ session }) => id ? session === sessionName(owner, id) : session.startsWith(owner + ' ')); }
    catch { return []; }
  }
  function done(presses: WorkoutPress[]) {
    if (!presses.length) return;
    native?.workoutPressesDone?.(presses.map(press => press.n));
    told.forEach(fn => fn());
  }
  async function round({ owner, save }: NonNullable<typeof account>) {
    const all = rows(owner);
    for (let i = 0; i < all.length;) {
      const { session } = all[i], id = session.slice(owner.length + 1);
      const other = all.findIndex((press, k) => k > i && press.session !== session);
      const presses = all.slice(i, other < 0 ? undefined : other);
      i += presses.length;
      if (!screens.has(id)) {
        await save(id, presses);
        saved.push(...presses.map(press => ({ id, press })));
      }
      // It may have opened meanwhile, with what was saved before, and written that again.
      const screen = screens.get(id);
      if (screen) {
        const write = screen(presses);
        if (!write) return;
        await write;
      }
      done(presses);
    }
  }
  const it = {
    waiting: (owner: string) => rows(owner).length > 0,
    /** What a screen about to open does not have to be told. */
    seen: () => saved.length,
    /** A screen that has read the workout when `seen` was so. */
    open(id: string, seen: number, screen: PressScreen) {
      screens.set(id, screen);
      const missed = saved.slice(seen).filter(row => row.id === id).map(row => row.press);
      if (missed.length) void screen(missed)?.catch(() => {});
      return () => { if (screens.get(id) === screen) screens.delete(id); };
    },
    /** What was pressed in it up to now, for a screen about to end it. It stays with Android until `over`. */
    take: (id: string) => account ? rows(account.owner, id) : [],
    /** The workout has ended with its presses in it, or was thrown away. */
    over(id: string) { if (account) done(rows(account.owner, id)); },
    /** Runs `fn` each time presses were applied. */
    onDone(fn: () => void) {
      told.add(fn);
      return () => { told.delete(fn); };
    },
    /** Applies what is waiting for `owner`. What cannot be saved now stays with Android for the next time. */
    apply(owner: string, save: Save): Promise<void> {
      account = { owner, save };
      again = true;
      running ??= (async () => {
        while (again) {
          again = false;
          try { await round(account); } catch { /* It stays. */ }
        }
      })().finally(() => { running = undefined; });
      return running;
    },
    retry() { if (account && it.waiting(account.owner)) void it.apply(account.owner, account.save); },
  };
  return it;
}
