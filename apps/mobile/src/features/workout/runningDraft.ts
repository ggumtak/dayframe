import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification';
import { type Following, initialFollowing } from './carry.ts';
import { memoBuffer, type MemoDraft } from './memoDraft.ts';
import { type Draft, pointer, setCounts } from './model.ts';
import { reconcile, warmupIds } from './program/live.ts';
import type { Kept, Preferred, Where } from './program/runningBooks.ts';
import { applyPresses } from './workoutPresses.ts';

/** All there is to a workout that is being edited: the draft, and what follows from it. */
export interface Held {
  draft: Draft; following: Map<string, Following>; counts: ReturnType<typeof setCounts>;
  meta: ExerciseGroups[]; warmups: ReadonlySet<string>;
  /** Its sets have notes (warm-up, seconds, effort), which are kept with it. */
  noted: boolean;
  /** The set done last in the status bar, when that was taken in, and how many were in all. */
  pressed: { id: string; at: number; count: number };
  /** Being finished or discarded: nothing changes it any more. */
  ending: boolean;
  /** The last save did not work. */
  failed: boolean;
  /** It takes no input: Android cannot say what was pressed, or its notes have not been read. */
  closed: '' | 'presses' | 'notes';
}
const count = (draft: Draft, warmups: ReadonlySet<string>, before?: Held['counts']) => {
  const next = setCounts(draft.blocks, warmups);
  return before && before.done === next.done && before.count === next.count ? before : next;
};
export function hold(draft: Draft, meta: ExerciseGroups[] | undefined, live: boolean, following = initialFollowing(draft, live)): Held {
  const warmups = warmupIds(meta ?? []);
  return { draft, following, meta: meta ?? [], warmups, noted: !!meta, counts: count(draft, warmups), pressed: { id: '', at: 0, count: 0 },
    ending: false, failed: false, closed: '' };
}
export function changed(now: Held, draft: Draft, following = now.following, meta = now.meta): Held {
  const warmups = meta === now.meta ? now.warmups : warmupIds(meta);
  return { ...now, draft, following, meta, warmups, counts: count(draft, warmups, now.counts) };
}

/** Where a running workout is written, and where its presses come from. */
export interface Disk {
  write(where: Where, value: Held, preferred?: Preferred): Promise<void>;
  /** Each letter of a memo, until the workout is written with it. */
  note(value: MemoDraft): Promise<void>;
  /** What was pressed in the status bar and is not answered yet. Throws where Android cannot say. */
  presses(): WorkoutPress[];
  answer(presses: WorkoutPress[]): void;
}

/** A draft that is saved by its own button only: a routine, or an older workout. */
export function createDraft(first: Held, note: (draft: Draft, value: MemoDraft) => Promise<void>) {
  let now = first;
  const listeners = new Set<() => void>();
  const it = {
    /** What any change starts from, always asked for in the same breath as it is made. */
    now: () => now,
    /** As it is drawn. */
    shown: () => now,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    set(next: Held) {
      now = next;
      listeners.forEach(fn => fn());
    },
    update(fn: (now: Held) => Held, _preferred?: Preferred): Promise<void> {
      if (!now.ending) it.set(fn(now));
      return Promise.resolve();
    },
    save: (): Promise<void> => Promise.resolve(),
    /** Saves it for good with `write`, or leaves it: nothing changes it any more, unless that fails. */
    async end(write: (value: Held, where: Where) => Promise<void>): Promise<void> {
      if (now.ending) return;
      it.set({ ...now, ending: true });
      it.memos.cancel();
      try { await write({ ...now, draft: it.memos.apply(now.draft) }, { place: 'plain', date: '' }); }
      catch (error) {
        it.set({ ...now, ending: false, failed: true });
        throw error;
      }
    },
    memos: memoBuffer(first.draft.id, value => { void note(now.draft, value).catch(() => it.set({ ...now, failed: true })); }),
    open: () => () => {},
  };
  return it;
}
export type EditedDraft = ReturnType<typeof createDraft>;

/**
 * The one copy of a running workout, whoever shows or changes it: any number of screens, or none. All changes go through
 * `update`, at once and one after the other. Saves follow one after the other as well, and each writes what is there as
 * it begins, so none can bring back an older state. `free` is called whenever nothing here is newer than on the disk.
 *
 * What was pressed in the status bar always comes first: `now` takes it in before it says anything, so whatever is done
 * in the app sees its result, and no press can undo it later. That is one short question to Android. While it cannot be
 * answered, or the notes of the workout cannot be read, nothing changes it. Nothing keeps it closed but the last answer:
 * each new question can open it again.
 */
export function createRunning(kept: Kept, disk: Disk, free: () => void, clock = () => Date.now()) {
  let where: Kept = kept;
  let screens = 0, changes = 0, written = 0, jobs = 0, over = false;
  let last: Promise<unknown> = Promise.resolve();
  /** The save that was asked for and has not begun. */
  let next: { preferred?: Preferred; done: Promise<void> } | undefined;
  /** What Android still keeps. `asked`: in this breath, in which every answer is the same. */
  let waiting: WorkoutPress[] = [], asked = false;
  const first = (value: Kept): Held => ({ ...hold(value.draft, value.place === 'plain' ? undefined : value.exercises, true), closed: value.locked ? 'notes' : '' });
  const base = createDraft(first(kept), (_draft, value) => { changes++; return disk.note(value); });
  const { shown, set, memos } = base;
  const whole = () => ({ ...shown(), draft: memos.apply(shown().draft) });
  const clean = () => !next && !shown().ending && changes === written;
  const idle = () => !screens && (over || clean());
  function queue(job: () => Promise<void>) {
    jobs++;
    const done = last.then(job).finally(() => { jobs--; });
    last = done.catch(() => {}).then(() => { if (idle()) free(); });
    return done;
  }
  function save(preferred?: Preferred): Promise<void> {
    memos.cancel();
    if (over) return Promise.resolve();
    if (next && !(preferred && next.preferred)) {
      next.preferred ??= preferred;
      return next.done;
    }
    const mine = next = { preferred, done: Promise.resolve() };
    mine.done = queue(async () => {
      if (next === mine) next = undefined;
      if (over) return;
      const upTo = changes, value = whole();
      try { await disk.write(where, value, mine.preferred); }
      catch (error) { set({ ...shown(), failed: true }); throw error; }
      written = upTo;
      if (shown().failed) set({ ...shown(), failed: false });
      answer(value.draft);
    });
    mine.done.catch(() => { /* It shows on the screen, and is tried again. */ });
    return mine.done;
  }
  /** Android may forget what `saved` holds. */
  function answer(saved: Draft) {
    const { through } = pointer(saved.selected), held = waiting.filter(press => press.n <= through);
    waiting = waiting.filter(press => press.n > through);
    disk.answer(held);
  }
  function read() {
    try { waiting = disk.presses(); } catch { waiting = disk.presses(); }
    const { draft, following, meta, noted, pressed } = shown(), { through } = pointer(draft.selected);
    const fresh = waiting.filter(press => press.n > through);
    if (!fresh.length) return false;
    const after = applyPresses(draft, fresh, meta, where.sure), done = fresh.filter(press => press.kind === 'done');
    changes++;
    set({ ...changed(shown(), after, following, noted ? reconcile(after, meta) : meta),
      pressed: done.length ? { id: done.at(-1)!.key, at: clock(), count: pressed.count + done.length } : { ...pressed } });
    return true;
  }
  function now(): Held {
    if (asked || over || shown().ending) return shown();
    asked = true;
    void Promise.resolve().then(() => { asked = false; });
    let closed: Held['closed'] = where.locked ? 'notes' : '', fresh = false;
    if (!closed) try { fresh = read(); } catch { closed = 'presses'; }
    if (shown().closed !== closed) set({ ...shown(), closed });
    if (closed) return shown();
    if (clean() && !shown().failed) answer(shown().draft);
    else if (fresh || !jobs) void save();
    return shown();
  }
  return {
    ...base, now,
    update(fn: (now: Held) => Held, preferred?: Preferred) {
      if (now().ending || shown().closed) return Promise.resolve();
      set(fn(shown()));
      changes++;
      return save(preferred);
    },
    save: () => save(),
    /** Takes in what was pressed, and saves what could not be saved before. Resolves once that is over, however it went. */
    catchUp(): Promise<unknown> {
      now();
      return last;
    },
    /** As it is on the disk now: before a screen shows it, or once its notes can be read again. */
    refresh(value: Kept) {
      if (idle() || (where.locked && !value.locked) || (!where.sure && value.sure && clean())) {
        where = value;
        asked = false;
        set({ ...first(value), pressed: shown().pressed });
      }
    },
    /**
     * Finishes or discards it with everything pressed up to now. If Android cannot say what that is, or `write` fails, it
     * runs on.
     */
    async end(write: (value: Held, where: Where) => Promise<void>): Promise<void> {
      if (now().ending) return;
      if (shown().closed) throw new Error('Workout closed');
      set({ ...shown(), ending: true });
      memos.cancel();
      await queue(async () => {
        let closed: Held['closed'] = 'presses';
        try {
          // The buttons stand until it is over.
          read();
          closed = '';
          await write(whole(), where);
        } catch (error) {
          set({ ...shown(), ending: false, closed, failed: shown().failed || !closed });
          throw error;
        }
        over = true;
        written = changes;
        disk.answer(waiting);
      });
    },
    open() {
      screens++;
      return () => { screens--; if (idle()) free(); };
    },
  };
}
export type RunningDraft = ReturnType<typeof createRunning>;
