import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';

import { activeResolution, type Insight, type InsightKind, MAX_INSIGHT_CHARS, normalizeResolutions, parseInsights, selectResolution } from './model';
import { type DraftMode, sameSelection, saveResolutionDraft } from './resolutionDraft';

export const INSIGHTS_KEY = 'dayframe-insights-v1';

/** 깨달음과 다짐. Kept on the phone and synced with the account like the diary. */
export const insights = createLocalStore<Insight[]>({
  key: INSIGHTS_KEY, initial: [], accountScoped: true, parse: parseInsights,
  // Something written before the stored list finished loading is kept beside it, not over it.
  mergeOnHydrate: (stored, current) => normalizeResolutions([...stored, ...current.filter((item) => !stored.some((old) => old.id === item.id))]),
});

/** Saves a new entry and returns it, or null for empty text. */
export function addInsight(kind: InsightKind, text: string): Insight | null {
  const body = text.trim().slice(0, MAX_INSIGHT_CHARS);
  if (!body) return null;
  const item: Insight = { id: uuid(), kind, text: body, createdAt: new Date().toISOString() };
  insights.set((list) => [...list, item]);
  return item;
}

export function updateInsight(id: string, patch: Partial<Pick<Insight, 'kind' | 'text' | 'pinned'>>): void {
  insights.set((list) => list.map((item) => {
    if (item.id !== id) return item;
    const next = { ...item, ...patch };
    if (patch.text !== undefined) next.text = patch.text.trim().slice(0, MAX_INSIGHT_CHARS) || item.text;
    if (next.kind !== 'resolve') delete next.activeResolutionAt;
    if (!next.pinned) delete next.pinned;
    return next;
  }));
}

export function removeInsight(id: string): Insight | undefined {
  const removed = insights.get().find((item) => item.id === id);
  insights.set((list) => list.filter((item) => item.id !== id));
  return removed;
}

/** Puts back an entry taken out by 실행 취소. */
export function restoreInsight(item: Insight): void {
  insights.set((list) => (list.some((old) => old.id === item.id) ? list : normalizeResolutions([...list, item])));
}

export function setResolution(id: string | null, expected?: Insight): void {
  insights.set(list => {
    if (expected && !sameSelection(activeResolution(list), expected)) return list;
    return selectResolution(list, id, new Date().toISOString());
  });
}

export function saveTodayResolution(mode: DraftMode, opened: Insight, draft: string): boolean {
  let separate = false;
  insights.set(list => {
    const saved = saveResolutionDraft(list, mode, opened, draft, uuid, new Date().toISOString());
    separate = saved.separate;
    return saved.list;
  });
  return separate;
}
