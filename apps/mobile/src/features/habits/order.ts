/**
 * `items` in the saved order. Anything the order does not name (a habit made since) keeps its place after the
 * named ones, in the order it came. The same array comes back when nothing moves, so memoised screens stay put.
 */
export function orderByIds<T extends { id: string }>(items: T[], ids: readonly string[]): T[] {
  if (!ids.length || items.length < 2) return items;
  const rank = new Map(ids.map((id, index) => [id, index]));
  const sorted = items
    .map((item, index) => ({ item, index, rank: rank.get(item.id) ?? ids.length }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
  return sorted.every((item, index) => item === items[index]) ? items : sorted;
}
