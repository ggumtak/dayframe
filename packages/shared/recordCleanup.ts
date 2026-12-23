// What has to change in the account's records when a habit or a task is removed. The rows themselves live in tables;
// links, reminders and manual orders are records that nothing else would clean. The app and the MCP server both use
// these, each on the newest record it holds. Every function returns its input unchanged when there is nothing to do,
// and leaves fields it does not know alone.
import {
  descendantIds, type HabitPlacementInfo, type HabitTimeOfDay, habitTimeGroup, planHabitDelete, planUnarchiveHabit, WAKE,
} from './habitLinks.ts';

type Meta<M> = Record<string, M>;

/**
 * `patch` merged into one habit's meta. A field given as undefined, '' or [] is removed. When `after` or `timeOfDay`
 * changes, the resolved time of day also goes to every habit that follows it.
 */
export function patchHabitMeta<M extends HabitPlacementInfo>(map: Meta<M>, id: string, patch: Partial<M>): {
  map: Meta<M>; prevGroup: HabitTimeOfDay; nextGroup: HabitTimeOfDay; descendants: string[]; touchesPlacement: boolean;
} {
  const touchesPlacement = 'after' in patch || 'timeOfDay' in patch;
  const group = (of: Meta<M>) => habitTimeGroup(id, key => of[key], new Set(Object.keys(of)));
  const prevGroup = touchesPlacement ? group(map) : 'anytime';
  const merged: Record<string, unknown> = { ...(map[id] as object | undefined) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) delete merged[key];
    else merged[key] = value;
  }
  const next: Meta<M> = { ...map, [id]: merged as M };
  if (!touchesPlacement) return { map: next, prevGroup, nextGroup: prevGroup, descendants: [], touchesPlacement };
  const nextGroup = group(next);
  if (merged.after) next[id] = { ...(merged as M), timeOfDay: nextGroup };
  const descendants = descendantIds(id, next);
  for (const child of descendants) {
    if (next[child] && next[child].timeOfDay !== nextGroup) next[child] = { ...next[child], timeOfDay: nextGroup };
  }
  return { map: next, prevGroup, nextGroup, descendants, touchesPlacement };
}

/** A deleted habit: its followers take its place in the chain, its own meta goes, and no link to it is left. */
export function withoutHabitMeta<M extends HabitPlacementInfo>(map: Meta<M>, id: string, known?: readonly string[]): Meta<M> {
  let next = map;
  for (const [follower, patch] of Object.entries(planHabitDelete(id, map, known))) {
    next = patchHabitMeta(next, follower, patch as Partial<M>).map;
  }
  if (id in next) {
    next = { ...next };
    delete next[id];
  }
  const live = known && new Set(known.filter(other => other !== id));
  for (const [other, meta] of Object.entries(next)) {
    if (!meta?.after || meta.after === WAKE) continue;
    if (meta.after === id || (live && !live.has(meta.after) && !(meta.after in next))) {
      const timeOfDay = habitTimeGroup(other, key => next[key], live ?? new Set(Object.keys(next)));
      next = patchHabitMeta(next, other, { after: undefined, timeOfDay } as Partial<M>).map;
    }
  }
  return next;
}

/** An archived habit keeps its own meta. Its live followers take its place in the chain. */
export function archivedHabitMeta<M extends HabitPlacementInfo>(
  map: Meta<M>, id: string, known: Iterable<string>, live: ReadonlySet<string>,
): Meta<M> {
  let next = map;
  for (const [follower, patch] of Object.entries(planHabitDelete(id, map, known))) {
    if (live.has(follower)) next = patchHabitMeta(next, follower, patch as Partial<M>).map;
  }
  return next;
}

/** A restored habit never comes back following one that is gone, still archived or part of a loop. */
export function restoredHabitMeta<M extends HabitPlacementInfo>(map: Meta<M>, id: string, live: ReadonlySet<string>): Meta<M> {
  const patch = planUnarchiveHabit(id, map, live);
  return patch ? patchHabitMeta(map, id, patch as Partial<M>).map : map;
}

type Link = { kind: string; id: string };
/** Start-after links without those of, or to, what was removed. */
export function withoutLinks<L extends Link>(links: Record<string, L>, kind: 'task' | 'habit', ids: ReadonlySet<string>): Record<string, L> {
  const kept = Object.entries(links).filter(([owner, link]) =>
    !(kind === 'task' && ids.has(owner)) && !(link?.kind === kind && ids.has(link.id)));
  return kept.length === Object.keys(links).length ? links : Object.fromEntries(kept);
}

/** Reminder overrides without the removed ones. Everything else in the record stays as it is. */
export function withoutReminders<R extends Partial<Record<'tasks' | 'habits', Record<string, unknown>>>>(
  value: R, kind: 'tasks' | 'habits', ids: ReadonlySet<string>,
): R {
  const rows = value[kind];
  if (!rows || !Object.keys(rows).some(id => ids.has(id))) return value;
  return { ...value, [kind]: Object.fromEntries(Object.entries(rows).filter(([id]) => !ids.has(id))) };
}

export function withoutKeys(order: string[], keys: ReadonlySet<string>): string[] {
  return order.some(key => keys.has(key)) ? order.filter(key => !keys.has(key)) : order;
}

/** 오늘의 핵심 and 오늘 저녁 without the removed tasks. */
export function withoutFocus<F extends { mitIds: string[]; eveningIds: string[] }>(focus: F, ids: ReadonlySet<string>): F {
  const mitIds = withoutKeys(focus.mitIds, ids);
  const eveningIds = withoutKeys(focus.eveningIds, ids);
  return mitIds === focus.mitIds && eveningIds === focus.eveningIds ? focus : { ...focus, mitIds, eveningIds };
}
