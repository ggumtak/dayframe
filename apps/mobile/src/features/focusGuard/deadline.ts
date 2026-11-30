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
  if (mod.pausedAt !== null) return Number.MAX_SAFE_INTEGER;
  const shortBreak = earned && !earned.long ? earned.seconds : 0;
  return Date.parse(session.started_at) + mod.pausedMs + (session.planned_seconds + mod.extraSeconds + shortBreak) * 1000;
}
