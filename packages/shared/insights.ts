/** 깨달음: something learnt that is worth keeping. 다짐: something resolved to do from now on. */
export type InsightKind = 'insight' | 'resolve';

export interface Insight {
  id: string;
  kind: InsightKind;
  text: string;
  /** ISO instant it was written. */
  createdAt: string;
  /** Kept at the top of the list. */
  pinned?: boolean;
  /** UTC instant of selection, independent of pinning and the original entry date. */
  activeResolutionAt?: string;
}

export const MAX_INSIGHT_CHARS = 2000;

export const INSIGHT_KIND_LABEL: Record<InsightKind, string> = { insight: '깨달음', resolve: '다짐' };

/** Reads what was stored; anything malformed is dropped rather than losing the rest. */
export function parseInsights(raw: string): Insight[] {
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value)) return [];
  return normalizeResolutions(value.filter(isInsight));
}

export function isInsight(item: unknown): item is Insight {
  return !!item && typeof item === 'object'
    && typeof (item as Insight).id === 'string' && typeof (item as Insight).text === 'string'
    && typeof (item as Insight).createdAt === 'string'
    && ((item as Insight).kind === 'insight' || (item as Insight).kind === 'resolve');
}

/** Legacy writers preserve unknown properties. Their id-based merge can combine
 * two offline selections. Never let array order or the device locale decide. */
export function activeResolution(items: readonly Insight[]): Insight | undefined {
  let winner: Insight | undefined;
  for (const item of items) {
    const at = item.activeResolutionAt;
    if (item.kind !== 'resolve' || typeof at !== 'string' || !item.text.trim()
      || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) continue;
    if (!winner?.activeResolutionAt || at > winner.activeResolutionAt
      || (at === winner.activeResolutionAt && item.id > winner.id)) winner = item;
  }
  return winner;
}

function withoutMarker<T extends Insight>(item: T): T {
  if (item.activeResolutionAt === undefined) return item;
  const copy = { ...item };
  delete copy.activeResolutionAt;
  return copy;
}

export function normalizeResolutions<T extends Insight>(items: T[]): T[] {
  const active = activeResolution(items);
  return items.map(item => item === active ? item : withoutMarker(item));
}

/** A stale picker must not clear a newer choice when its target was deleted or converted. */
export function selectResolution(items: Insight[], id: string | null, at: string): Insight[] {
  const target = items.find(item => item.id === id && item.kind === 'resolve' && item.text.trim());
  if (id !== null && !target) return items;
  return items.map(item => item === target ? { ...item, activeResolutionAt: at } : withoutMarker(item));
}

/** Reserve one of the assistant's ten slots even for an old unpinned resolution. */
export function assistantInsights(items: readonly Insight[]): Insight[] {
  const active = activeResolution(items);
  const sorted = sortInsights(items);
  return active ? [active, ...sorted.filter(item => item !== active).slice(0, 9)] : sorted.slice(0, 10);
}

/** Pinned first, then newest first. */
export function sortInsights(items: readonly Insight[]): Insight[] {
  return [...items].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.createdAt.localeCompare(a.createdAt));
}

/** Items whose text contains every word of `query` (case-insensitive); all of them for an empty query. */
export function searchInsights(items: readonly Insight[], query: string): Insight[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((item) => words.every((word) => item.text.toLowerCase().includes(word)));
}

/** Shows the search bar whenever there are enough entries OR an active query that the user must be able to clear. */
export function shouldShowInsightSearch(totalCount: number, query: string): boolean {
  return totalCount > 5 || query.length > 0;
}
