import { HOLD_DELAY_MS, HOLD_INPUT_GRACE_MS, HOLD_SLOP } from './sortableLogic.ts';

export type SubtaskAction = 'menu' | 'toggle' | null;

// Pressability can re-arm after a finger leaves and returns. A checklist change
// belongs to one stationary touch only, even if a sheet opens before release.
export function createSubtaskTap() {
  let x = 0;
  let y = 0;
  let downAt: number | undefined;
  let blocked = false;
  let pending: ReturnType<typeof setTimeout> | null = null;

  function cancel() {
    blocked = true;
    if (pending !== null) clearTimeout(pending);
    pending = null;
  }

  return {
    start(pageX: number, pageY: number, fingers: number, timestamp?: number) {
      cancel();
      x = pageX;
      y = pageY;
      downAt = timestamp;
      blocked = fingers !== 1;
    },
    move(pageX: number, pageY: number, fingers: number) {
      if (fingers > 1 || Math.hypot(pageX - x, pageY - y) >= HOLD_SLOP) cancel();
    },
    cancel,
    consumed() { return blocked; },
    // After a JS stall the timer can beat an already queued release. Give it a turn
    // to supply the actual touch duration before committing to the menu.
    queueMenu(open: () => void) {
      if (blocked || pending !== null) return;
      pending = setTimeout(() => {
        cancel();
        open();
      }, HOLD_INPUT_GRACE_MS);
    },
    release(timestamp: number, pressConfirmed = false): SubtaskAction {
      if (blocked) return null;
      const held = downAt !== undefined && timestamp - downAt >= HOLD_DELAY_MS;
      // Leave ordinary taps to Pressability. A timer that already fired suppresses
      // its onPress, so in that case the release itself settles the interaction.
      if (!held && pending === null && !pressConfirmed) return null;
      cancel();
      return held ? 'menu' : 'toggle';
    },
  };
}
