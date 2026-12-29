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
  /** 그때의 나: where I was, doing what, and why it struck me. */
  moment?: string;
  /** What it means in my own words. */
  meaning?: string;
  /** Where it was seen or heard, e.g. a shared video. */
  link?: string;
}

/** What may be written beside the text. Older versions keep these fields as they are. */
export const INSIGHT_EXTRAS = ['moment', 'meaning', 'link'] as const;
export type InsightExtras = Partial<Pick<Insight, typeof INSIGHT_EXTRAS[number]>>;

/** Of the text itself: older versions cut a longer one. What stands beside it has no limit. */
export const MAX_INSIGHT_CHARS = 2000;
const MAX_LINK_CHARS = 500;

/** A web address and nothing else. */
export function insightLink(value: unknown): string | undefined {
  const link = typeof value === 'string' ? value.trim() : '';
  return link.length <= MAX_LINK_CHARS && /^https?:\/\/[^\s/]+\S*$/i.test(link) ? link : undefined;
}
export const isVideoLink = (link: string) => /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)([/?#]|$)/i.test(link);

/** What another app shared: its words, and the address by itself. Two addresses stay in the words. */
export function sharedWriting(shared: string): { text: string; link?: string } {
  const clean = shared.replace(/[\u0000\uD800-\uDFFF]/gu, '').replace(/\r\n?/g, '\n').trim();
  const found = clean.match(/https?:\/\/\S+/gi) ?? [], link = found.length === 1 ? insightLink(found[0]) : undefined;
  return link ? { text: clean.replace(link, '').replace(/[^\S\n]+\n/g, '\n').trim(), link } : { text: clean };
}

const extraValue = (name: typeof INSIGHT_EXTRAS[number], value: string) =>
  name === 'link' ? insightLink(value) : value.trim() || undefined;

/** Only what is really written. */
export function insightExtras(extras: InsightExtras): InsightExtras {
  return Object.fromEntries(INSIGHT_EXTRAS.flatMap(name => {
    const value = typeof extras[name] === 'string' ? extraValue(name, extras[name]) : undefined;
    return value ? [[name, value]] : [];
  }));
}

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
    for (const name of INSIGHT_EXTRAS) if (name in item && typeof item[name] !== 'string') delete item[name];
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

/** Items whose writing contains every word of `query` (case-insensitive); all of them for an empty query. */
export function searchInsights(items: readonly Insight[], query: string): Insight[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((item) => {
    const hay = [item.text, item.moment, item.meaning].filter(Boolean).join('\n').toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}

/** Shows the search bar whenever there are enough entries OR an active query that the user must be able to clear. */
export function shouldShowInsightSearch(totalCount: number, query: string): boolean {
  return totalCount > 5 || query.length > 0;
}

/** An empty extra takes it off. */
export type InsightPatch = Partial<Pick<Insight, 'pinned' | 'kind' | 'text'>> & InsightExtras;

export function patchInsight(item: Insight, patch: InsightPatch) {
  const next = { ...item, ...patch };
  if (patch.text !== undefined) next.text = patch.text.trim().slice(0, MAX_INSIGHT_CHARS) || item.text;
  if (!next.pinned) delete next.pinned;
  for (const name of INSIGHT_EXTRAS) {
    const extra = patch[name];
    if (extra === undefined) continue;
    const value = extraValue(name, extra);
    if (value) next[name] = value;
    else delete next[name];
  }
  return next;
}
