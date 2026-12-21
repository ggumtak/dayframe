import { claimedAccountId } from '@/data/client';
import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import {
  activeResolution, activeResolutionKey, type Insight, type InsightKind, MAX_INSIGHT_CHARS,
  parseInsights, parseSelection, type ResolutionSelection,
} from './model';
import { canUndoClear, type InsightPatch, patchInsight, type ResolutionTarget, sameSelection, saveInsightDraft } from './resolutionDraft';

export const INSIGHTS_KEY = 'dayframe-insights-v1';

/** 깨달음과 다짐. Kept on the phone and synced with the account like the diary. */
export const insights = createLocalStore<Insight[]>({
  key: INSIGHTS_KEY, initial: [], accountScoped: true, parse: parseInsights, onError: warnLocalWrite,
  // Something written before the stored list finished loading is kept beside it, not over it.
  mergeOnHydrate: (stored, current) => [...stored, ...current.filter((item) => !stored.some((old) => old.id === item.id))],
});

/** Saves a new entry and returns it, or null for empty text. */
export function addInsight(kind: InsightKind, text: string): Insight | null {
  const body = text.trim().slice(0, MAX_INSIGHT_CHARS);
  if (!body) return null;
  const item: Insight = { id: uuid(), kind, text: body, createdAt: new Date().toISOString() };
  insights.set((list) => [...list, item]);
  return item;
}

export function updateInsight(id: string, patch: InsightPatch): void {
  insights.set(list => list.map(item => item.id === id ? patchInsight(item, patch) : item));
}

export function removeInsight(id: string): Insight | undefined {
  const removed = insights.get().find((item) => item.id === id);
  insights.set((list) => list.filter((item) => item.id !== id));
  return removed;
}

/** Puts back an entry taken out by 실행 취소. */
export function restoreInsight(item: Insight): void {
  insights.set((list) => (list.some((old) => old.id === item.id) ? list : [...list, item]));
}

export const resolutionSelection = createLocalStore<ResolutionSelection | null>({
  key: activeResolutionKey, initial: null, accountScoped: true, parse: raw => parseSelection(JSON.parse(raw)), onError: warnLocalWrite,
});

/** Marker actions never write the list, including when a sheet has a dirty draft. */
export function setResolution(id: string | null, expected: ResolutionSelection | null): boolean {
  if (resolutionSelection.get() !== expected) return false;
  // Advance even across two rapid taps or an earlier device clock.
  const at = new Date(Math.max(Date.now(), expected ? Date.parse(expected.at) + 1 : 0)).toISOString();
  const next = { id, at };
  if (id !== null && !activeResolution(insights.get(), next)) return false;
  resolutionSelection.set(next);
  return true;
}

/** 표시 해제. Returns its 실행 취소, or null when the selection had already changed. */
export function clearResolution(expected: ResolutionSelection): (() => boolean) | null {
  const owner = claimedAccountId();
  if (!setResolution(null, expected)) return null;
  const marker = resolutionSelection.get();
  if (!marker) return null;
  return () => {
    const current = resolutionSelection.get();
    return canUndoClear(expected, { owner, marker }, { owner: claimedAccountId(), marker: current })
      && setResolution(expected.id, current);
  };
}

export function saveInsightText(opened: Insight, draft: string, patch?: Pick<InsightPatch, 'pinned' | 'kind'>): boolean {
  let separate = false;
  insights.set(list => {
    const saved = saveInsightDraft(list, opened, draft, uuid, new Date().toISOString(), patch);
    separate = saved.separate;
    return saved.list;
  });
  return separate;
}

/** Keep the new writing even when the selection changed while replacing it. */
export function replaceTodayResolution(target: ResolutionTarget, draft: string): boolean {
  const current = sameSelection(insights.get(), resolutionSelection.get(), target);
  const item = addInsight('resolve', draft);
  return !!item && (!current || !setResolution(item.id, target.selection));
}
