import { clean, type Entry, exerciseInfo, routineOrigin } from '../../../../../packages/shared/workout.ts';

type SavedSets = Entry['blocks'][number][number][1];
export type PreviousSet = SavedSets[number];

// Monthly history is already newest-start first. Seek past newer sessions when
// resuming a draft, then inspect at most 100 entries, regardless of archive size.
export function recentSessions(logs: Entry[], before: number, routineId?: string) {
  let low = 0, high = logs.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (logs[mid].start >= before) low = mid + 1;
    else high = mid;
  }
  const preferred = (log: Entry) => {
    const i = log.id.indexOf(routineOrigin);
    return i >= 0 && log.id.slice(i + routineOrigin.length) === routineId;
  };
  return logs.slice(low, low + 100).filter(log => log.start > 0 && log.end > 0 && log.end <= before)
    .sort((a, b) => Number(preferred(b)) - Number(preferred(a)) || b.end - a.end);
}

export function previousByExercise(sessions: Entry[]) {
  const index = new Map<string, SavedSets>();
  for (const session of sessions) {
    for (const group of session.blocks) for (const [label, sets] of group) {
      const key = clean(exerciseInfo(label).name);
      if (!index.has(key) && sets.some(s => s[3])) index.set(key, sets);
    }
  }
  return (name: string) => index.get(clean(name));
}

// Never compact skipped sets or mix rounds from two sessions.
export function previousSet(sets: SavedSets | undefined, index: number) {
  const set = sets?.[index];
  return set?.[3] ? set : undefined;
}
