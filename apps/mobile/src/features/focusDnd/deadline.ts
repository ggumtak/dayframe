/**
 * The instant until which Android should keep Do Not Disturb on, or 0 for "not now". Only the focus stretch
 * itself is silent: a pause or a break lets calls and alerts through again, and every stretch has an end, so
 * the phone can never stay muted because the app was closed.
 */
export function dndDeadline(
  enabled: boolean,
  session: { started_at: string; planned_seconds: number } | null,
  mod: { pausedAt: number | null; pausedMs: number; extraSeconds: number },
  isStopwatch: boolean,
): number {
  if (!enabled || !session || mod.pausedAt !== null) return 0;
  // A stopwatch has no goal; planned_seconds is its 8-hour ceiling, which extensions never move.
  const seconds = session.planned_seconds + (isStopwatch ? 0 : mod.extraSeconds);
  return Date.parse(session.started_at) + mod.pausedMs + seconds * 1000;
}
