// The ids of deletes still waiting behind an undo toast, kept free of React Native so node:test can check them.

/** `pending` with `ids` added once each, in order. */
export function withPending(pending: readonly string[], ids: readonly string[]): string[] {
  const next = [...pending];
  for (const id of ids) if (!next.includes(id)) next.push(id);
  return next;
}

/** `pending` without `ids`. */
export function withoutPending(pending: readonly string[], ids: readonly string[]): string[] {
  const gone = new Set(ids);
  return pending.filter((id) => !gone.has(id));
}

/** Reads a stored list, keeping strings only. */
export function parsePending(raw: string): string[] {
  const value: unknown = JSON.parse(raw);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}
