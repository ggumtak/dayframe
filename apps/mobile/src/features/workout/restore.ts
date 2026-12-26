type Row = { id: string };

// A backup may arrive before the account. Remember only deletions added by
// the file. Page metadata accepts shorter strings than workout IDs, so store
// positions alongside the exact pending page and remap by ID on each edit.
export function importedDeletions(before: Row[], after: Row[], positions: string[] | undefined, restoring: boolean) {
  if (!positions?.length && !restoring) return;
  const prior = new Set(before.map(row => row.id));
  const restored = new Set(positions?.map(i => before[Number(i)]?.id));
  const next = after.flatMap((row, i) => 'deleted' in row &&
    (restored.has(row.id) || (restoring && !prior.has(row.id))) ? [String(i)] : []);
  return next.length ? next : undefined;
}

export function keepAccountRows<T extends Row>(local: T[], remote: Row[], positions?: string[]) {
  if (!positions?.length) return local;
  const saved = new Set(remote.map(row => row.id));
  const restored = new Set(positions);
  return local.filter((row, i) => !('deleted' in row && restored.has(String(i)) && saved.has(row.id)));
}
