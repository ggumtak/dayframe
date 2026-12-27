import { equalData } from '../../../../../packages/shared/dayChanges.ts';
import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutPress } from '../../../modules/focus-live-notification';
import { type Following, initialFollowing } from './carry.ts';
import { type MemoBuffer, memoBuffer, type MemoDraft } from './memoDraft.ts';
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
  return { draft, following, meta: meta ?? [], warmups, noted: !!meta, counts: count(draft, warmups), ending: false, failed: false, closed: '' };
}
export function changed(now: Held, draft: Draft, following = now.following, meta = now.meta): Held {
  const warmups = meta === now.meta ? now.warmups : warmupIds(meta);
  return { ...now, draft, following, meta, warmups, counts: count(draft, warmups, now.counts) };
}

/** What an editor has of its workout. */
export interface Edited {
  shown(): Held;
  subscribe(fn: () => void): () => void;
  /** Whether a tap may do anything. Asked first, and in the same breath as it is done, to what is `shown` by then. */
  fresh(): boolean;
  update(fn: (now: Held) => Held, preferred?: Preferred): Promise<void>;
  /** What is not saved yet. */
  save(): Promise<unknown>;
  /** Saves it for good with `write`, or leaves it: nothing changes it any more, unless that fails. */
  end(write: (value: Held, where: Where) => Promise<void>): Promise<void>;
  fail(): void;
  memos: MemoBuffer;
}

function box(first: Held) {
  let now = first;
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach(fn => fn());
  return {
    tell,
    /** As it is drawn. */
    shown: () => now,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    set(next: Partial<Held>) {
      now = { ...now, ...next };
      tell();
    },
  };
}

/** A draft that is saved by its own button only: a routine, or an older workout. */
export function createDraft(first: Held, note: (draft: Draft, value: MemoDraft) => Promise<void>): Edited {
  const { shown, subscribe, set } = box(first);
  const fail = () => set({ failed: true });
  const memos = memoBuffer(first.draft.id, value => { void note(shown().draft, value).catch(fail); });
  return {
    shown, subscribe, memos, fail,
    fresh: () => !shown().ending,
    update: async fn => set(fn(shown())),
    save: async () => {},
    async end(write) {
      set({ ending: true });
      memos.cancel();
      try { await write({ ...shown(), draft: memos.apply(shown().draft) }, { place: 'plain', date: '' }); }
      catch (error) {
        set({ ending: false, failed: true });
        throw error;
      }
    },
  };
}

/** Where a running workout is written, and where its presses come from. */
export interface Disk {
  /** Gives it back as it is kept from then on. */
  write(where: Where, value: Held, preferred?: Preferred): Promise<Pick<Kept, 'draft' | 'exercises'>>;
  /** Each letter of a memo, until the workout is written with it. */
  note(value: MemoDraft): Promise<void>;
  /** What was pressed in the status bar and is not answered yet. Throws where Android cannot say. */
  presses(): WorkoutPress[];
  answer(presses: WorkoutPress[]): void;
}

/**
 * The one copy of a running workout, for as long as it runs. All changes go through it, at once and one after the other.
 * Saves follow one after the other as well, and each writes what is there as it begins, so none can bring back an older
 * state. `over` is called at its end.
 *
 * What was pressed in the status bar always comes first: `now` takes it in before it says anything. That is one short
 * question to Android. While it cannot be answered, or the notes of the workout cannot be read, nothing changes it.
 * Nothing keeps it closed but the last answer: each new question can open it again.
 *
 * Each change has a number. An editor (`screen`) holds only for as long as all changes since it was made are its own.
 * After any other, a press or one from another screen or the disk, it is made anew, and a tap on the old one does nothing.
 * Its own taps all count, each on what the one before left, also where that is not drawn yet.
 */
export function createRunning(kept: Kept, disk: Disk, gone: () => void) {
  let where = kept, stored: Pick<Kept, 'draft' | 'exercises'> = kept;
  let changes = 0, written = 0, over = false;
  let last: Promise<unknown> = Promise.resolve();
  /** The save that was asked for and has not begun. */
  let next: { preferred?: Preferred; done: Promise<void> } | undefined;
  /** What Android still keeps. */
  let waiting: WorkoutPress[] = [];
  const first = (value: Kept): Held => ({ ...hold(value.draft, value.place === 'plain' ? undefined : value.exercises, true), closed: value.locked ? 'notes' : '' });
  const { shown, subscribe, set, tell } = box(first(kept));
  const fail = () => set({ failed: true });
  const memos = memoBuffer(kept.draft.id, value => { void disk.note(value).catch(fail); });
  const whole = () => ({ ...shown(), draft: memos.apply(shown().draft) });
  const clean = () => !shown().ending && !shown().failed && changes === written;
  function change(by: { seen: number } | undefined, to?: Held) {
    const own = by?.seen === changes;
    changes++;
    if (own) by!.seen = changes;
    if (to) set(to); else tell();
  }
  function queue(job: () => Promise<void>) {
    const done = last.then(job);
    last = done.catch(() => {});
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
      if (over || (clean() && !mine.preferred)) return;
      const upTo = changes, value = whole();
      try { stored = await disk.write(where, value, mine.preferred); }
      catch (error) { fail(); throw error; }
      written = upTo;
      if (shown().failed) set({ failed: false });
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
    const { draft, following, meta, noted } = shown(), { through } = pointer(draft.selected);
    const fresh = waiting.filter(press => press.n > through);
    if (!fresh.length) return;
    const after = applyPresses(draft, fresh, meta, where.sure);
    change(undefined, changed(shown(), after, following, noted ? reconcile(after, meta) : meta));
  }
  function now(): Held {
    if (over || shown().ending) return shown();
    let closed: Held['closed'] = where.locked ? 'notes' : '';
    if (!closed) try { read(); } catch { closed = 'presses'; }
    if (shown().closed !== closed) set({ closed });
    if (closed) return shown();
    if (clean()) answer(shown().draft);
    else void save();
    return shown();
  }
  /** Finishes or discards it with everything pressed up to now. If Android cannot say what that is, or `write` fails, it runs on. */
  async function end(write: (value: Held, where: Where) => Promise<void>) {
    set({ ending: true });
    memos.cancel();
    await queue(async () => {
      let closed: Held['closed'] = 'presses';
      try {
        // The buttons stand until it is over.
        read();
        closed = '';
        await write(whole(), where);
      } catch (error) {
        set({ ending: false, closed, failed: shown().failed || !closed });
        throw error;
      }
      over = true;
      gone();
      disk.answer(waiting);
    });
  }
  /** Takes in what was pressed, and saves what is not saved yet. Resolves once that is over, however it went. */
  function catchUp(): Promise<unknown> {
    now();
    return last;
  }
  /** Whose the last letter of each memo was, and the number of that change. */
  const writers = new Map<string, { by: object; at: number }>();
  return {
    shown, subscribe, now, catchUp,
    /** The day its first notes are for. */
    date: () => where.date,
    /** Nothing here is newer than on the disk. */
    clean,
    /** It was read again. Whatever else changed it there, that is how it is from now on. */
    reread(value: Kept) {
      const plain = ({ draft, exercises }: Pick<Kept, 'draft' | 'exercises'>, { place, sure, locked }: Kept) =>
        ({ draft: { ...draft, source: null }, exercises, place, sure, locked });
      if (value.locked || !(clean() || where.locked) || equalData(plain(value, value), plain(stored, where))) return;
      if (clean()) { memos.clear(); written++; }
      where = stored = value;
      change(undefined, first(value));
    },
    /** For one editor, made from what is there now. */
    screen(): Edited & { id: number; stale(): boolean } {
      const made = changes, me = { seen: made };
      const stale = () => me.seen !== changes;
      return {
        id: made, shown, subscribe, stale, end, fail,
        fresh() {
          const it = now();
          return !stale() && !it.ending && !it.closed;
        },
        update(fn, preferred) {
          change(me, fn(shown()));
          return save(preferred);
        },
        save: catchUp,
        memos: {
          ...memos,
          update(id, text, flush) {
            // A letter is kept also where the editor is no longer the newest, unless the memo became another's since it was made.
            const last = writers.get(id);
            if (stale() && last && last.by !== me && last.at > made) return;
            change(me);
            writers.set(id, { by: me, at: changes });
            memos.update(id, text, flush);
          },
        },
      };
    },
  };
}
export type RunningDraft = ReturnType<typeof createRunning>;
export type Screen = ReturnType<RunningDraft['screen']>;
