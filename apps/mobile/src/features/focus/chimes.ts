/** A moment a soft chime marks: `rising` as focus begins, falling as a focus round ends. */
export interface Chime { at: number; rising: boolean }

/**
 * The chimes still ahead for the running timer: the end of the focus round, and for a pomodoro the end of the
 * break it earns; or the end of the break in progress. Paused or stopwatch time has none.
 */
export function chimeTimes(
  session: { started_at: string; planned_seconds: number } | null,
  mode: string,
  mod: { pausedAt: number | null; pausedMs: number; extraSeconds: number },
  earned: { seconds: number } | null,
  rest: { endsAt: number } | null,
  nowMs: number,
): Chime[] {
  const chimes: Chime[] = [];
  if (session) {
    if (mode === 'stopwatch' || mod.pausedAt !== null) return [];
    const end = Date.parse(session.started_at) + mod.pausedMs + (session.planned_seconds + mod.extraSeconds) * 1000;
    chimes.push({ at: end, rising: false });
    if (mode === 'pomodoro' && earned) chimes.push({ at: end + earned.seconds * 1000, rising: true });
  } else if (rest) {
    chimes.push({ at: rest.endsAt, rising: true });
  }
  return chimes.filter((chime) => chime.at > nowMs);
}
