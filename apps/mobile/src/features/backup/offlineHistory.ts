import type { TaskCompletion } from '../../lib/shared.ts';

// Kept out of the normal query persister. Its size cap and one-day queries cannot retain a full history.
export interface CompletionArchive {
  rows: TaskCompletion[];
  loadOlder?: () => Promise<void>;
}
export const historyKey = ['transfer-completions'] as const;
export const transferKey = (owner: string) => 'transfer/v1/' + encodeURIComponent(owner);

export function mergeCompletions(current: TaskCompletion[], incoming: TaskCompletion[]): TaskCompletion[] {
  const seen = new Set<string>();
  return [...current, ...incoming].filter((row) => {
    const key = row.task.id + ':' + Date.parse(row.completed_at);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at));
}

/** The archive is newest first. Limit a day change to two binary searches and the visible rows. */
export function withArchivedDay(
  current: TaskCompletion[] | undefined, history: TaskCompletion[] | undefined, start: number, end: number,
): TaskCompletion[] {
  if (!history?.length) return current ?? [];
  const below = (instant: number) => {
    let lo = 0;
    let hi = history.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (Date.parse(history[mid].completed_at) >= instant) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const rows = history.slice(below(end), below(start));
  return rows.length ? mergeCompletions(current ?? [], rows) : current ?? [];
}
