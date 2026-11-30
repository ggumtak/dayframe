/** A drop only replaces the slots belonging to its visible section. */
export function withSectionOrder(allIds: string[], ordered: string[]): string[] {
  const section = new Set(ordered);
  let index = 0;
  return allIds.map(id => section.has(id) ? ordered[index++] : id);
}

export function manualRank(ids: string[]) {
  const ranks = new Map(ids.map((id, index) => [id, index]));
  return (a: { id: string }, b: { id: string }) =>
    (ranks.get(a.id) ?? ids.length) - (ranks.get(b.id) ?? ids.length);
}
