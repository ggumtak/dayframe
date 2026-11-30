export const WAKE = 'wake';
type Links = Record<string, { after?: string } | undefined>;

export function canFollow(id: string, parent: string, links: Links): boolean {
  const seen = new Set([id]);
  let cursor: string | undefined = parent;
  while (cursor && cursor !== WAKE) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = links[cursor]?.after;
  }
  return true;
}

/** Keep siblings in display order and place each dependent directly after its parent. */
export function routineSteps(ids: string[], roots: string[], links: Links) {
  const steps: { id: string; parent?: string }[] = [];
  const seen = new Set<string>();
  const children = new Map<string, string[]>();
  for (const id of ids) {
    const parent = links[id]?.after;
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(id);
    children.set(parent, list);
  }
  function visit(id: string, parent?: string) {
    if (seen.has(id)) return;
    seen.add(id);
    steps.push({ id, parent });
    for (const child of children.get(id) ?? []) visit(child, id);
  }
  for (const id of roots) visit(id);
  return steps;
}
