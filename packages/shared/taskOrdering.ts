type Placed = { id: string; position: number };

/** Positions that put `ordered` in sequence, touching as few tasks as possible. */
export function positionsFor(
  ordered: readonly Placed[], moved: Pick<Placed, 'id'>,
): Placed[] {
  const index = ordered.findIndex((task) => task.id === moved.id);
  const others = ordered.filter((task) => task.id !== moved.id);
  const increasing = others.every((task, at) => at === 0 || others[at - 1].position < task.position);
  const before = ordered[index - 1]?.position;
  const after = ordered[index + 1]?.position;
  if (index >= 0 && increasing && (before !== undefined || after !== undefined)) {
    const low = before ?? after! - 2048;
    const high = after ?? before! + 2048;
    const middle = Math.floor((low + high) / 2);
    if (middle > low && middle < high) return [{ id: moved.id, position: middle }];
  }
  return ordered
    .map((task, at) => ({ id: task.id, position: (at + 1) * 1024, previous: task.position }))
    .filter((item) => item.position !== item.previous)
    .map(({ id, position }) => ({ id, position }));
}

/** Positions that put `ids` first in `group`, in that order, and leave everything else where it is. Null when `ids` is no such list or already leads. */
export function placeFirst(group: readonly Placed[], ids: readonly string[]): Placed[] | null {
  const now = [...group].sort((a, b) => a.position - b.position);
  if (ids.length < 2 || new Set(ids).size !== ids.length || !ids.every((id) => group.some((item) => item.id === id))) return null;
  const rest = now.filter((item) => !ids.includes(item.id));
  const start = rest.length ? rest[0].position - ids.length * 1024 : 1024;
  // Two items on one position have no order of their own, so an equal pair counts as moved.
  if (ids.every((id, at) => now[at].id === id && (at + 1 >= now.length || now[at].position < now[at + 1].position))) return null;
  return ids.map((id, at) => ({ id, position: start + at * 1024 }));
}
