import { WAKE } from '../../../../../packages/shared/habitLinks.ts';

export { WAKE };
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

/**
 * The links among `shown` habits only (today's, say): each habit follows the nearest habit up its chain that is shown,
 * or WAKE, passing over habits that are not shown (not for today, archived, deleted), as the app-linked run does
 * (routineRun/plan.ts). A habit whose chain reaches neither, or runs into a loop, follows nothing here.
 */
export function shownLinks(shown: readonly string[], links: Links): Record<string, { after?: string }> {
  const inView = new Set(shown);
  const result: Record<string, { after?: string }> = {};
  for (const id of shown) {
    const seen = new Set([id]);
    let parent = links[id]?.after;
    while (parent && parent !== WAKE && !inView.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = links[parent]?.after;
    }
    result[id] = parent && (parent === WAKE || (inView.has(parent) && !seen.has(parent))) ? { after: parent } : {};
  }
  return result;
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
