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
  /** The set done last in the status bar, and when. */
  pressed: { id: string; at: number };
  /** Being finished or discarded: nothing changes it any more. */
  ending: boolean;
  /** The last save did not work. */
  failed: boolean;
}
const count = (draft: Draft, warmups: ReadonlySet<string>, before?: Held['counts']) => {
  const next = setCounts(draft.blocks, warmups);
  return before && before.done === next.done && before.count === next.count ? before : next;
};
export function hold(draft: Draft, meta: ExerciseGroups[] | undefined, live: boolean, following = initialFollowing(draft, live)): Held {
  const warmups = warmupIds(meta ?? []);
  return { draft, following, meta: meta ?? [], warmups, noted: !!meta, counts: count(draft, warmups), pressed: { id: '', at: 0 }, ending: false, failed: false };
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
    now: () => now,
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
 */
export function createRunning(kept: Kept, disk: Disk, free: () => void, clock = () => Date.now()) {
  let where: Kept = kept;
  let screens = 0, changes = 0, written = 0, over = false;
  let last: Promise<unknown> = Promise.resolve();
  /** The save that was asked for and has not begun. */
  let next: { preferred?: Preferred; done: Promise<void> } | undefined;
  const first = (value: Kept) => hold(value.draft, value.place === 'plain' ? undefined : value.exercises, true);
  const base = createDraft(first(kept), (_draft, value) => { changes++; return disk.note(value); });
  const { now, set, memos } = base;
  const whole = () => ({ ...now(), draft: memos.apply(now().draft) });
  const clean = () => !next && !now().ending && changes === written;
  const idle = () => !screens && (over || clean());
  function queue(job: () => Promise<void>) {
    const done = last.then(job);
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
      const upTo = changes;
      try { await disk.write(where, whole(), mine.preferred); }
      catch (error) { set({ ...now(), failed: true }); throw error; }
      written = upTo;
      if (now().failed) set({ ...now(), failed: false });
    });
    mine.done.catch(() => { /* It shows on the screen, and is tried again. */ });
    return mine.done;
  }
  function take(presses: WorkoutPress[]) {
    const { draft, following, meta, noted } = now(), { through } = pointer(draft.selected);
    const fresh = presses.filter(press => press.n > through);
    if (!fresh.length) return;
    const after = applyPresses(draft, fresh, meta, where.sure), done = fresh.findLast(press => press.kind === 'done');
    changes++;
    set({ ...changed(now(), after, following, noted ? reconcile(after, meta) : meta), pressed: done ? { id: done.key, at: clock() } : { ...now().pressed } });
  }
  return {
    ...base,
    update(fn: (now: Held) => Held, preferred?: Preferred) {
      if (now().ending) return Promise.resolve();
      set(fn(now()));
      changes++;
      return save(preferred);
    },
    save: () => save(),
    sure: () => where.sure,
    /**
     * Resolves once they are on the disk with everything else. Not while it ends: `end` takes them itself. And not while
     * its notes are missing: what a button was for cannot be told.
     */
    press(presses: WorkoutPress[]): Promise<void> | undefined {
      if (now().ending || !where.sure) return;
      take(presses);
      return clean() ? Promise.resolve() : save();
    },
    /** As it is on the disk now: before a screen shows it, or once its notes can be read again. */
    refresh(value: Kept) {
      if (idle() || (!where.sure && value.sure && clean())) {
        where = value;
        set({ ...first(value), pressed: now().pressed });
      }
    },
    /**
     * Finishes or discards it with everything pressed up to now. If Android cannot say what that is, or `write` fails, it
     * runs on.
     */
    end(write: (value: Held, where: Where) => Promise<void>): Promise<void> {
      if (now().ending) return Promise.resolve();
      set({ ...now(), ending: true });
      memos.cancel();
      return queue(async () => {
        try {
          let presses;
          try { presses = disk.presses(); } catch { presses = disk.presses(); }
          take(presses);
          await write(whole(), where);
          over = true;
          written = changes;
          disk.answer(presses);
        } catch (error) {
          set({ ...now(), ending: false, failed: true });
          throw error;
        }
      });
    },
    open() {
      screens++;
      return () => { screens--; if (idle()) free(); };
    },
  };
}
export type RunningDraft = ReturnType<typeof createRunning>;
