import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram.ts';
import type { Following } from './carry.ts';
import type { Draft, setCounts } from './model.ts';

/** What a screen holds of a workout: the draft, and what follows from it. */
export interface Held {
  draft: Draft; following: Map<string, Following>; counts: ReturnType<typeof setCounts>;
  meta: ExerciseGroups[]; warmups: ReadonlySet<string>;
  /** Being finished or discarded: nothing changes it any more. */
  busy: boolean;
}

/**
 * The one copy of a workout while its screen is open. A screen may be drawn much later than it changes (behind another
 * tab, two taps at once, a press in the status bar), so each change starts from `now`, never from what was drawn.
 */
function createHolder(id: string | undefined, first: Held) {
  let now = first, screens = 0, writes = 0;
  const listeners = new Set<() => void>();
  const release = () => { if (id && !screens && !writes && running.get(id) === it) running.delete(id); };
  const it = {
    now: () => now,
    set(next: Held) {
      now = next;
      listeners.forEach(fn => fn());
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    open() {
      screens++;
      if (id) running.set(id, it);
      return () => { screens--; release(); };
    },
    /** Until it is on the disk, a screen that comes back would read an older one there. */
    saving(write: Promise<unknown>) {
      writes++;
      const over = () => { writes--; release(); };
      void write.then(over, over);
    },
  };
  return it;
}
const running = new Map<string, ReturnType<typeof createHolder>>();

/** The running workout `id` as a screen holds it, or was still saving it as it closed. Else a new one. */
export const holdDraft = (id: string | undefined, first: () => Held) => (id && running.get(id)) || createHolder(id, first());
