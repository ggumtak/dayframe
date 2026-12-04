/**
 * A paused pomodoro keeps apps blocked this long at most, as a paused routine run does (`ROUTINE_PAUSE_MS` on
 * Android): a pause left longer is taken as abandoned, and the apps open again.
 */
export const PAUSE_GUARD_MS = 60 * 60_000;

/** Android can enforce this deadline even while the React Native timer is asleep. */
export function guardDeadline(
  session: { started_at: string; planned_seconds: number } | null,
  mode: string,
  mod: { pausedAt: number | null; pausedMs: number; extraSeconds: number },
  earned: { long: boolean; seconds: number } | null,
  rest: { endsAt: number; long: boolean } | null,
): number {
  if (!session) return rest && !rest.long ? rest.endsAt : 0;
  if (mode !== 'pomodoro') return 0;
  if (mod.pausedAt !== null) return mod.pausedAt + PAUSE_GUARD_MS;
  const shortBreak = earned && !earned.long ? earned.seconds : 0;
  return Date.parse(session.started_at) + mod.pausedMs + (session.planned_seconds + mod.extraSeconds + shortBreak) * 1000;
}
