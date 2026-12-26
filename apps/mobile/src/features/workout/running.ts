/**
 * Whether the two rows on disk say a workout is running. The records themselves are read only when 운동 opens, and a
 * start of the app should not wait for years of them.
 */
export function storedRunning(workout: string | null | undefined, program: string | null | undefined) {
  try {
    const row = workout ? JSON.parse(workout) : null;
    if ((row?.pending ?? row?.base)?.live) return true;
    const kept = program ? JSON.parse(program) : null;
    // A routine's own notes are kept in that row too. Only a program runs from it.
    return !!kept?.pending && !!JSON.parse(kept.pending)?.program;
  } catch { return false; }
}
