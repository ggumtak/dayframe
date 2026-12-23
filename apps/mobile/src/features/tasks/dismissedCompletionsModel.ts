const MAX_KEYS = 500;

/** Stable identifier for a single recurring completion record (`taskId|completedAt`). */
export function completionDismissKey(taskId: string, completedAt: string): string {
  return `${taskId}|${completedAt}`;
}

/**
 * True when a newer row of the same occurrence was already met. Checking a repeating occurrence off, undoing it and
 * checking it off again leaves two records on the server; only the newest is shown and counted. Rows come newest first.
 */
export function repeatedOccurrence(
  met: Set<string>, completion: { task: { id: string }; occurrence_due_at: string | null },
): boolean {
  if (!completion.occurrence_due_at) return false;
  const key = completion.task.id + '|' + Date.parse(completion.occurrence_due_at);
  if (met.has(key)) return true;
  met.add(key);
  return false;
}

export function parseDismissedCompletions(raw: unknown): string[] {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out.slice(-MAX_KEYS);
}

export function addDismissedKeys(prev: readonly string[], keysToAdd: readonly string[]): string[] {
  if (!keysToAdd.length) return [...prev];
  const next = new Set(prev);
  for (const key of keysToAdd) {
    if (key) next.add(key);
  }
  const list = [...next];
  return list.length > MAX_KEYS ? list.slice(-MAX_KEYS) : list;
}

export function removeDismissedKeys(prev: readonly string[], keysToRemove: readonly string[]): string[] {
  if (!keysToRemove.length) return [...prev];
  const drop = new Set(keysToRemove);
  return prev.filter((key) => !drop.has(key));
}
