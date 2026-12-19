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
}

export const MAX_INSIGHT_CHARS = 2000;

export const INSIGHT_KIND_LABEL: Record<InsightKind, string> = { insight: '깨달음', resolve: '다짐' };

/** Reads what was stored; anything malformed is dropped rather than losing the rest. */
export function parseInsights(raw: string): Insight[] {
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Insight => !!item && typeof item === 'object'
    && typeof (item as Insight).id === 'string' && typeof (item as Insight).text === 'string'
    && typeof (item as Insight).createdAt === 'string'
    && ((item as Insight).kind === 'insight' || (item as Insight).kind === 'resolve'));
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
