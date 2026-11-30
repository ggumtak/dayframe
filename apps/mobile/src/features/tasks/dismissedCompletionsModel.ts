const MAX_KEYS = 500;

/** Stable identifier for a single recurring completion record (`taskId|completedAt`). */
export function completionDismissKey(taskId: string, completedAt: string): string {
  return `${taskId}|${completedAt}`;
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
