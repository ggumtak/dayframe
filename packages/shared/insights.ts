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
  const items = value.filter(isInsight);
  // Unreleased builds stored the choice inline. Drop it in memory so the
  // next ordinary edit cleans the disk without a migration write.
  for (const item of items) {
    if ('activeResolutionAt' in item) delete item.activeResolutionAt;
  }
  return items;
}

export function isInsight(item: unknown): item is Insight {
  return !!item && typeof item === 'object'
    && typeof (item as Insight).id === 'string' && typeof (item as Insight).text === 'string'
    && typeof (item as Insight).createdAt === 'string'
    && ((item as Insight).kind === 'insight' || (item as Insight).kind === 'resolve');
}

export const activeResolutionKey = 'dayframe-active-resolution-v1';
export type ResolutionSelection = { id: string | null; at: string };

export function parseSelection(value: unknown): ResolutionSelection | null {
  if (!value || typeof value !== 'object' || !('id' in value) || !('at' in value)) return null;
  const { id, at } = value;
  if (id !== null && (typeof id !== 'string' || !id.trim())) return null;
  if (typeof at !== 'string' || at.length !== 24 || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) return null;
  return { id, at };
}

export function activeResolution(items: readonly Insight[], selection: ResolutionSelection | null): Insight | undefined {
  if (!selection?.id) return undefined;
  return items.find(item => item.id === selection.id && item.kind === 'resolve' && item.text.trim());
}

/** The next choice of 하루의 다짐. It advances even across two rapid taps or an earlier device clock. */
export function nextSelection(id: string | null, prior: ResolutionSelection | null, now = Date.now()): ResolutionSelection {
  return { id, at: new Date(Math.max(now, prior ? Date.parse(prior.at) + 1 : 0)).toISOString() };
}

/** Reserve one of the assistant's ten slots even for an old unpinned resolution. */
export function assistantInsights(items: readonly Insight[], active: Insight | undefined): Insight[] {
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

export type InsightPatch = Partial<Pick<Insight, 'pinned' | 'kind' | 'text'>>;

export function patchInsight(item: Insight, patch: InsightPatch) {
  const next = { ...item, ...patch };
  if (patch.text !== undefined) next.text = patch.text.trim().slice(0, MAX_INSIGHT_CHARS) || item.text;
  if (!next.pinned) delete next.pinned;
  return next;
}
