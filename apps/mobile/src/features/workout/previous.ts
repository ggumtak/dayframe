import { clean, type Entry, exerciseInfo, routineOrigin } from '../../../../../packages/shared/workout.ts';

type SavedSets = Entry['blocks'][number][number][1];
export type PreviousSet = SavedSets[number];

// Monthly history is already newest-start first. Seek past newer sessions when
// resuming a draft, then inspect at most 100 entries, regardless of archive size.
function preceding(logs: Entry[], before: number) {
  let low = 0, high = logs.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (logs[mid].start >= before) low = mid + 1;
    else high = mid;
  }
  return logs.slice(low, low + 100).filter(log => log.start > 0 && log.end > 0 && log.end <= before);
}

function fromRoutine(log: Entry, routineId?: string) {
  const i = log.id.indexOf(routineOrigin);
  return i >= 0 && log.id.slice(i + routineOrigin.length) === routineId;
}

export function recentSessions(logs: Entry[], before: number, routineId?: string) {
  const preferred = (log: Entry) => fromRoutine(log, routineId);
  return preceding(logs, before).sort((a, b) => Number(preferred(b)) - Number(preferred(a)) || b.end - a.end);
}

export type RecentSession = {
  id: string; start: number; routine: string; fallback: boolean;
  parts: { sets: SavedSets; memo?: string }[];
};

// Share the bounded, routine-first pass with per-set hints. Keep references
// to the tuples; dates, gap markers and text are formatted only on expansion.
export function previousByExercise(sessions: Entry[], routineId?: string) {
  const index = new Map<string, RecentSession[]>();
  for (const session of sessions) {
    const fallback = !!routineId && !fromRoutine(session, routineId);
    for (const group of session.blocks) for (const [label, sets] of group) {
      const { name, memo } = exerciseInfo(label);
      const key = clean(name);
      const rows = index.get(key) ?? [];
      let last = rows[rows.length - 1];
      if ((rows.length >= 3 && last.id !== session.id) || !sets.some(s => s[3])) continue;
      if (last?.id !== session.id) {
        last = { id: session.id, start: session.start, routine: session.name, fallback, parts: [] };
        rows.push(last);
        index.set(key, rows);
      }
      // A return to an earlier name still counts as one session. Keep each
      // occurrence separate so hints match openDraft's first performed slot.
      last.parts.push({ sets, memo });
    }
  }
  const recent = (name: string) => index.get(clean(name));
  return Object.assign((name: string) => recent(name)?.[0].parts[0].sets, { recent });
}

export type MemoLine = { id: string; start: number; text: string };

// Unlike suggested weights, a diary always follows time across routines.
// Index once for the whole editor. Opening the list is just a name lookup.
export function memoIndex(logs: Entry[], before: number) {
  const index = new Map<string, MemoLine[]>();
  for (const session of preceding(logs, before)) {
    session.blocks.forEach((group, i) => group.forEach(([label], j) => {
      const { name, memo } = exerciseInfo(label);
      if (!memo) return;
      const key = clean(name);
      const lines = index.get(key) ?? [];
      lines.push({ id: session.id + '/' + i + '/' + j, start: session.start, text: memo });
      index.set(key, lines);
    }));
  }
  return index;
}

// Never compact skipped sets or mix rounds from two sessions.
export function previousSet(sets: SavedSets | undefined, index: number) {
  const set = sets?.[index];
  return set?.[3] ? set : undefined;
}
