import { dndDeadline } from '../focusDnd/deadline.ts';

/** With 휴식 · 일시정지 중에도 숨기기, a pause keeps notifications quiet this long at most: one left longer is taken as abandoned. */
export const PAUSE_QUIET_MS = 60 * 60_000;

/** With 휴식 · 일시정지 중에도 숨기기, the next round has this long after a break to begin before the quiet stretch ends. */
export const BREAK_GRACE_MS = 2 * 60_000;

/**
 * The instant until which Android keeps 집중 · 루틴 중 알림 quiet for the focus session, or 0 for "not now".
 *
 * - Off: never.
 * - Default (`spanBreaks` off): the focus stretch only, as Do Not Disturb always did: a pause or a break lets
 *   notifications through again.
 * - `spanBreaks` on: from the start until the session really ends: through a pause (at most `PAUSE_QUIET_MS` from the
 *   moment it began), through the break a pomodoro round earns (its length is known in advance, so a sleeping app
 *   cannot cut the stretch short at the round's end), and a short grace after the break for the next round to begin.
 *
 * Every value is a finite instant, so notifications can never stay quiet because the app was closed.
 */
export function quietDeadline(
  enabled: boolean,
  spanBreaks: boolean,
  session: { started_at: string; planned_seconds: number } | null,
  mod: { pausedAt: number | null; pausedMs: number; extraSeconds: number },
  isStopwatch: boolean,
  earned: { seconds: number; long?: boolean } | null,
  rest: { endsAt: number; long?: boolean } | null,
): number {
  if (!enabled) return 0;
  if (!spanBreaks) return dndDeadline(true, session, mod, isStopwatch);
  if (session) {
    if (mod.pausedAt !== null) return mod.pausedAt + PAUSE_QUIET_MS;
    const end = dndDeadline(true, session, mod, isStopwatch);
    // Long breaks always release DND / quiet mode (matching app-blocking in deadline.ts).
    return earned && !earned.long ? end + earned.seconds * 1000 + BREAK_GRACE_MS : end;
  }
  return rest && !rest.long ? rest.endsAt + BREAK_GRACE_MS : 0;
}
