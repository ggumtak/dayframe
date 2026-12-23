// How habits are linked ("X 완료 후") and which time group a linked habit belongs to. One set of rules for the app and
// the MCP server, so removing a habit from either side leaves the same links behind.
export const WAKE = 'wake';
export type HabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';

/** The time groups in the order they are listed. */
export const TIME_GROUP_ORDER: readonly HabitTimeOfDay[] = ['morning', 'afternoon', 'evening', 'anytime'];

/** What placing a habit reads from its HabitMeta. */
export interface HabitPlacementInfo {
  timeOfDay?: HabitTimeOfDay;
  after?: string;
}

type InfoOf = (id: string) => HabitPlacementInfo | undefined;

const groupOf = (value: unknown): HabitTimeOfDay =>
  (TIME_GROUP_ORDER as readonly unknown[]).includes(value) ? (value as HabitTimeOfDay) : 'anytime';

/**
 * The time group a habit is listed in (the rule is in the app's features/habits/layout.ts). `known` holds the ids of habits that exist (archived or
 * not); a link to anything else that has nothing stored either is a dangling link.
 */
export function habitTimeGroup(id: string, infoOf: InfoOf, known: ReadonlySet<string>): HabitTimeOfDay {
  const seen = new Set([id]);
  let cursor = id;
  for (;;) {
    const info = infoOf(cursor);
    const parent = info?.after;
    if (!parent) return groupOf(info?.timeOfDay);
    if (parent === WAKE) return 'morning';
    // A loop: a habit in it keeps its own setting; one that leads into it takes the setting of the habit it enters at.
    if (seen.has(parent)) return groupOf(infoOf(parent)?.timeOfDay);
    // Linked to a habit that is gone: its own setting (the group it was linked into).
    if (!known.has(parent) && !infoOf(parent)) return groupOf(info?.timeOfDay);
    seen.add(parent);
    cursor = parent;
  }
}

const validGroup = (value: unknown): HabitTimeOfDay | undefined =>
  (TIME_GROUP_ORDER as readonly unknown[]).includes(value) ? (value as HabitTimeOfDay) : undefined;

/**
 * All habit ids whose `after` chain leads to `rootId` (excluding `rootId` itself), in depth-first parent-before-child
 * order so a moved chain keeps its internal order when repositioned as a block. Cycle-safe.
 */
export function descendantIds(
  rootId: string,
  metaMap: Readonly<Record<string, HabitPlacementInfo | undefined>>,
): string[] {
  const children = new Map<string, string[]>();
  for (const [id, info] of Object.entries(metaMap)) {
    const parent = info?.after;
    if (!parent || parent === WAKE || parent === id) continue;
    const list = children.get(parent) ?? [];
    list.push(id);
    children.set(parent, list);
  }
  const result: string[] = [];
  const visited = new Set<string>([rootId]);
  const visit = (id: string) => {
    for (const child of children.get(id) ?? []) {
      if (visited.has(child)) continue;
      visited.add(child);
      result.push(child);
      visit(child);
    }
  };
  visit(rootId);
  return result;
}

/** False when making `id` follow `parent` would close a loop of habits waiting on each other. */
export function canFollow(id: string, parent: string, links: Readonly<Record<string, { after?: string } | undefined>>): boolean {
  const seen = new Set([id]);
  let cursor: string | undefined = parent;
  while (cursor && cursor !== WAKE) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = links[cursor]?.after;
  }
  return true;
}

/** True when pointing `childId.after = candidateParent` (with `removedId` gone) would not create a cycle. */
function isAcyclicParent(
  childId: string,
  candidateParent: string,
  removedId: string,
  metaMap: Readonly<Record<string, HabitPlacementInfo | undefined>>,
): boolean {
  const seen = new Set<string>([childId, removedId]);
  let cursor: string | undefined = candidateParent;
  while (cursor && cursor !== WAKE) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = metaMap[cursor]?.after;
  }
  return true;
}

/**
 * Computes the `HabitMeta` patches to apply to followers when `habitId` is deleted (or archived):
 * - Direct children re-link to `metaMap[habitId]?.after`, guarding against self-loops, N-cycles, and dangling targets.
 * - Direct children AND all deeper descendants have their fallback `timeOfDay` refreshed to the resolved group so no
 *   descendant drifts back to stale `anytime` metadata.
 */
export function planHabitDelete(
  habitId: string,
  metaMap: Readonly<Record<string, HabitPlacementInfo | undefined>>,
  knownIds: Iterable<string> = [],
): Record<string, HabitPlacementInfo> {
  const directChildren = Object.entries(metaMap)
    .filter(([id, info]) => id !== habitId && info?.after === habitId)
    .map(([id]) => id);
  if (!directChildren.length) return {};

  const known = new Set(knownIds);
  const infoOf = (id: string) => metaMap[id];
  const resolvedGroup = habitTimeGroup(habitId, infoOf, known);
  const rawParent = metaMap[habitId]?.after;
  const directSet = new Set(directChildren);
  const updates: Record<string, HabitPlacementInfo> = {};

  for (const childId of directChildren) {
    let nextAfter: string | undefined;
    let brokeCycle = false;
    if (rawParent === WAKE) {
      nextAfter = WAKE;
    } else if (rawParent && rawParent !== habitId) {
      const targetExists = known.has(rawParent) || !!metaMap[rawParent];
      if (targetExists) {
        if (rawParent !== childId && isAcyclicParent(childId, rawParent, habitId, metaMap)) {
          nextAfter = rawParent;
        } else {
          brokeCycle = true;
        }
      }
    }
    const childGroup: HabitTimeOfDay = nextAfter === WAKE
      ? 'morning'
      : brokeCycle
        ? (validGroup(metaMap[childId]?.timeOfDay) ?? resolvedGroup)
        : resolvedGroup;

    updates[childId] = { after: nextAfter, timeOfDay: childGroup };
    for (const descId of descendantIds(childId, metaMap)) {
      if (descId === habitId || directSet.has(descId)) continue;
      updates[descId] = { timeOfDay: childGroup };
    }
  }

  return updates;
}

/**
 * Computes a repair patch when `habitId` is unarchived so it never comes back pointing at a deleted, still-archived,
 * or cyclic `after` parent. Walks up the stored `after` chain to find the nearest valid live ancestor (or `WAKE`),
 * falling back to clearing `after` while preserving the resolved `timeOfDay`.
 */
export function planUnarchiveHabit(
  habitId: string,
  metaMap: Readonly<Record<string, HabitPlacementInfo | undefined>>,
  liveIds: ReadonlySet<string>,
): HabitPlacementInfo | null {
  const info = metaMap[habitId];
  const rawAfter = info?.after;
  if (!rawAfter || rawAfter === WAKE) return null;

  const isLiveAndAcyclic = (candidate: string) =>
    candidate !== habitId && liveIds.has(candidate) && isAcyclicParent(habitId, candidate, '', metaMap);

  // Already pointing at a live, non-cyclic habit: nothing to repair.
  if (isLiveAndAcyclic(rawAfter)) return null;

  // Walk up the chain past deleted/archived parents to find the nearest live ancestor or WAKE.
  const seen = new Set<string>([habitId]);
  let cursor: string | undefined = rawAfter;
  while (cursor && cursor !== WAKE && !seen.has(cursor)) {
    seen.add(cursor);
    if (isLiveAndAcyclic(cursor)) {
      const parentGroup = habitTimeGroup(cursor, (id) => metaMap[id], liveIds);
      return { after: cursor, timeOfDay: parentGroup };
    }
    cursor = metaMap[cursor]?.after;
  }

  if (cursor === WAKE) {
    return { after: WAKE, timeOfDay: 'morning' };
  }

  const fallbackGroup = habitTimeGroup(habitId, (id) => metaMap[id], liveIds);
  return { after: undefined, timeOfDay: fallbackGroup };
}
