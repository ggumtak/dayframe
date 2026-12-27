import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification';
import { current, type Draft, mark, point, pointed, pointer, sequence, skip, weight } from './model.ts';
import { copy } from './program/copy.ts';
import { groupOf, reconcile, timed, warmupIds } from './program/live.ts';
import { regularDraft, saveRegularDraft, type WorkoutPair } from './program/regular.ts';
import { programDraft, saveProgramDraft } from './program/state.ts';
import { liveOf, saveProgress } from './state.ts';

/** What the screen of the running workout knows about its sets. None for one from before 3.6 or changed by an older app. */
export function runningNotes(pair: WorkoutPair): ExerciseGroups[] {
  try { return regularDraft(pair)?.exercises ?? []; } catch { return []; }
}

/** Tabs and line breaks hold the text together. */
const plain = (text: string) => text.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 90);

/**
 * All that Android needs to go on from set to set by itself (WorkoutSteps.kt): one line about the draft, then one for
 * each open set in the order of the screen. `idle`: how long after its last action a workout is forgotten.
 */
export function workoutSteps(d: Draft, meta: ExerciseGroups[], idle: number): string | undefined {
  if (!d.blocks.length) return;
  const warmups = warmupIds(meta);
  const { at, through, skipped } = pointer(d.selected);
  const lines = [[1, through, idle, at ?? '', skipped.join(',')].join('\t')];
  const add = (spot: ReturnType<typeof sequence>[number], turn: string) => {
    const { exercise, set, index } = spot;
    const unit = timed(groupOf(meta.find(row => row.id === exercise.id), set.id)) ? copy.seconds : copy.times;
    const goal = [set.kg && weight(set.kg), set.reps && set.reps + unit].filter(Boolean).join(' × ');
    lines.push([set.id, turn, set.seconds, plain([exercise.name + ' ' + (index + 1) + '세트', goal].filter(Boolean).join(' · '))].join('\t'));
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
export function applyPress(d: Draft, { n, kind, key, at }: WorkoutPress, warmups?: ReadonlySet<string>): Draft {
  if (n <= pointer(d.selected).through) return d;
  let next = d;
  if (kind === 'done') {
    // Done in the app meanwhile, it stays done.
    const open = d.blocks.some(g => g.some(e => e.sets.some(s => s.id === key && !s.done)));
    if (open) next = mark(d, key, at, warmups);
    if (open && at < d.lastAction) {
      // The app went on since: the set counts, but the clocks and the current set are those of what came later.
      const now = pointer(d.selected).at;
      next = { ...next, rest: d.rest, lastAction: d.lastAction, undo: d.undo, selected: point(d.selected, now === key ? null : now, new Set([key])) };
    }
  } else if (kind === 'skip') next = skip(d, key, warmups);
  else if (kind === 'rest' && d.rest && String(d.rest.start) === key) next = { ...d, rest: null };
  return { ...next, selected: pointed({ ...pointer(next.selected), through: n }) };
}
export const applyPresses = (d: Draft, presses: WorkoutPress[], warmups?: ReadonlySet<string>) =>
  presses.reduce((next, press) => applyPress(next, press, warmups), d);

/** Into the saved workout, while its screen is not there. A workout that no longer runs is left as it is. */
export function pressSaved(pair: WorkoutPair, session: string, presses: WorkoutPress[]): WorkoutPair {
  const live = liveOf(pair.workouts);
  if (live?.id === session) {
    let noted: ReturnType<typeof regularDraft> = null;
    try { noted = regularDraft(pair); } catch { /* An older app changed it: its screen goes without the notes as well. */ }
    if (!noted) return { ...pair, workouts: saveProgress(pair.workouts, applyPresses(live, presses)) };
    const draft = applyPresses(noted.draft, presses, warmupIds(noted.exercises));
    return saveRegularDraft(pair, { ...noted, draft, exercises: reconcile(draft, noted.exercises) }, session);
  }
  const running = programDraft(pair.programs);
  if (!running?.program || running.draft.id !== session) return pair;
  const draft = applyPresses(running.draft, presses, warmupIds(running.exercises));
  return { ...pair, programs: saveProgramDraft(pair.programs, { ...running, draft, exercises: reconcile(draft, running.exercises) }, session) };
}

/**
 * What an open screen has been told of and not drawn yet. Behind another tab nothing is drawn, and each change starts
 * from what was drawn last: until then the presses are put into every one of them again.
 */
export function latePresses() {
  let list: WorkoutPress[] = [];
  return {
    /** Those of `rows` that are new to it. */
    add(rows: WorkoutPress[], drawn: Draft) {
      const through = Math.max(pointer(drawn.selected).through, list.at(-1)?.n ?? 0);
      const fresh = rows.filter(row => row.n > through);
      list = [...list, ...fresh];
      return fresh;
    },
    into: (d: Draft, warmups?: ReadonlySet<string>) => applyPresses(d, list, warmups),
    drawn(d: Draft) {
      if (list.length) list = list.filter(row => row.n > pointer(d.selected).through);
    },
  };
}

/** The open screen of a workout. It holds the draft and writes it whole, so a press goes through it. Undefined: not now. */
export type PressScreen = (presses: WorkoutPress[]) => Promise<void> | undefined;
type Native = {
  workoutPresses?(): WorkoutPress[];
  workoutPressesDone?(n: number): void;
};

/**
 * Presses in the status bar, on their way into the workout. Android keeps each until it is told that it is saved
 * (`workoutPressesDone`); it has shown and timed it long before.
 */
export function createPresses(native: Native | null) {
  const screens = new Map<string, PressScreen>();
  /** What went straight into the saved workout: a screen that read it before that has to be told. */
  const saved: WorkoutPress[] = [];
  const told = new Set<() => void>();
  let running: Promise<void> | undefined;
  let again = false;
  const waiting = () => {
    try { return native?.workoutPressesDone ? native.workoutPresses?.() ?? [] : []; } catch { return []; }
  };
  async function round(save: (session: string, presses: WorkoutPress[]) => Promise<unknown>) {
    const all = waiting();
    for (let i = 0; i < all.length;) {
      const { session } = all[i];
      const other = all.findIndex((press, k) => k > i && press.session !== session);
      const presses = all.slice(i, other < 0 ? undefined : other);
      i += presses.length;
      const screen = screens.get(session);
      if (screen) {
        const write = screen(presses);
        if (!write) return;
        await write;
      } else {
        await save(session, presses);
        saved.push(...presses);
        // It may have opened with what was saved before.
        void screens.get(session)?.(presses)?.catch(() => {});
      }
      native?.workoutPressesDone?.(presses[presses.length - 1].n);
      told.forEach(fn => fn());
    }
  }
  return {
    waiting: () => waiting().length > 0,
    /** What a screen about to open does not have to be told. */
    seen: () => saved.length,
    /** A screen that has read the workout when `seen` was so. */
    open(session: string, seen: number, screen: PressScreen) {
      screens.set(session, screen);
      const missed = saved.slice(seen).filter(press => press.session === session);
      if (missed.length) void screen(missed)?.catch(() => {});
      return () => { if (screens.get(session) === screen) screens.delete(session); };
    },
    /** Runs `fn` each time presses were applied. */
    onDone(fn: () => void) {
      told.add(fn);
      return () => { told.delete(fn); };
    },
    /** Applies what is waiting. What cannot be saved now stays with Android for the next time. */
    apply(save: (session: string, presses: WorkoutPress[]) => Promise<unknown>): Promise<void> {
      again = true;
      running ??= (async () => {
        while (again) {
          again = false;
          try { await round(save); } catch { /* It stays. */ }
        }
      })().finally(() => { running = undefined; });
      return running;
    },
  };
}
