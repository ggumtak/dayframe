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
