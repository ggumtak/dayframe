import { claimedAccountId } from '@/data/client';
import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import {
  hasWriting, hydrateLines, type LineWriting, parseLines, type ResolutionLine, type ResolutionLines, resolutionLinesKey, writeLine,
} from '../../../../../packages/shared/resolutionLines';

import {
  activeResolution, activeResolutionKey, type Insight, type InsightExtras, insightExtras, type InsightKind, MAX_INSIGHT_CHARS,
  nextSelection, parseInsights, parseSelection, type ResolutionSelection,
} from './model';
import {
  canUndoClear, type InsightPatch, type InsightWriting, patchInsight, type ResolutionTarget, sameSelection, saveInsightDraft,
} from './resolutionDraft';

export const INSIGHTS_KEY = 'dayframe-insights-v1';

/** 깨달음과 다짐. Kept on the phone and synced with the account like the diary. */
export const insights = createLocalStore<Insight[]>({
  key: INSIGHTS_KEY, initial: [], accountScoped: true, parse: parseInsights, onError: warnLocalWrite,
  // Something written before the stored list finished loading is kept beside it, not over it.
  mergeOnHydrate: (stored, current) => [...stored, ...current.filter((item) => !stored.some((old) => old.id === item.id))],
});

function newInsight(kind: InsightKind, text: string, extras: InsightExtras = {}): Insight | null {
  const body = text.trim().slice(0, MAX_INSIGHT_CHARS);
  return body ? { id: uuid(), kind, text: body, createdAt: new Date().toISOString(), ...insightExtras(extras) } : null;
}

/** Saves a new entry and returns it, or null for empty text. */
export function addInsight(kind: InsightKind, text: string, extras?: InsightExtras): Insight | null {
  const item = newInsight(kind, text, extras);
  if (item) insights.set((list) => [...list, item]);
  return item;
}

/**
 * `addInsight` for a box that keeps a draft: resolves once the entry is on the disk. When it rejects nothing was added, and
 * the draft must stay. The same goes for `saveLine`, `saveInsightText` and `replaceTodayResolution`.
 */
export async function keepInsight(kind: InsightKind, text: string, extras?: InsightExtras): Promise<Insight | null> {
  const item = newInsight(kind, text, extras);
  if (item) await insights.commit((list) => [...list, item]);
  return item;
}

/** Every change is one write of the whole list, so many entries change together. */
export function updateInsights(changes: readonly ({ id: string } & InsightPatch)[]): void {
  const patches = new Map(changes.map(({ id, ...patch }) => [id, patch]));
  insights.set(list => list.map(item => {
    const patch = patches.get(item.id);
    return patch ? patchInsight(item, patch) : item;
  }));
}
export const updateInsight = (id: string, patch: InsightPatch): void => updateInsights([{ id, ...patch }]);

export function removeInsights(ids: readonly string[]): Insight[] {
  const gone = new Set(ids);
  const removed = insights.get().filter(item => gone.has(item.id));
  insights.set(list => list.filter(item => !gone.has(item.id)));
  return removed;
}
export const removeInsight = (id: string): Insight | undefined => removeInsights([id])[0];

/** Puts back entries taken out by 실행 취소. */
export function restoreInsights(items: readonly Insight[]): void {
  insights.set(list => {
    const kept = new Set(list.map(item => item.id));
    const missing = items.filter(item => !kept.has(item.id));
    return missing.length ? [...list, ...missing] : list;
  });
}
export const restoreInsight = (item: Insight): void => restoreInsights([item]);

export const resolutionSelection = createLocalStore<ResolutionSelection | null>({
  key: activeResolutionKey, initial: null, accountScoped: true, parse: raw => parseSelection(JSON.parse(raw)), onError: warnLocalWrite,
});

/** Marker actions never write the list, including when a sheet has a dirty draft. */
export function setResolution(id: string | null, expected: ResolutionSelection | null): boolean {
  if (resolutionSelection.get() !== expected) return false;
  const next = nextSelection(id, expected);
  if (id !== null && !activeResolution(insights.get(), next)) return false;
  resolutionSelection.set(next);
  return true;
}

/** One of the 다짐 with these words, a new one only when there is none. */
export function chooseResolution(text: string, target: ResolutionTarget): void {
  const same = insights.get().find(item => item.kind === 'resolve' && item.text.trim() === text);
  if (same) setResolution(same.id, target.selection);
  else {
    const item = addInsight('resolve', text);
    if (item) setResolution(item.id, target.selection);
  }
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

/** 오늘의 한 줄. Synced by day like the schedule feedback. */
export const resolutionLines = createLocalStore<ResolutionLines>({
  key: resolutionLinesKey, initial: {}, accountScoped: true, parse: raw => parseLines(JSON.parse(raw)), mergeOnHydrate: hydrateLines,
  onError: warnLocalWrite,
});

/**
 * `before`: the line this writing began from, null for a new one. Empty texts clear it. Whatever arrived meanwhile stays
 * beside it. Gives its 실행 취소, which puts back the texts exactly and does nothing once that line was written over.
 */
export async function saveLine(day: string, before: ResolutionLine | null, writing: LineWriting): Promise<() => Promise<boolean>> {
  const owner = claimedAccountId(), id = uuid();
  await resolutionLines.commit(map => writeLine(map, day, before, writing, id));
  let done = false;
  return async () => {
    if (done || claimedAccountId() !== owner) return false;
    await resolutionLines.commit(map => {
      const saved = map[day]?.edits.find(edit => edit.id === id);
      const next = saved ? writeLine(map, day, { ...saved, ids: [id] }, before ?? { ...writing, situation: '', action: '' }, uuid())
        : before && !hasWriting(writing) ? writeLine(map, day, null, before, uuid()) : map;
      done = next !== map;
      return next;
    });
    return done;
  };
}

export async function saveInsightText(opened: Insight, draft: string | InsightWriting, patch?: Pick<InsightPatch, 'pinned' | 'kind'>): Promise<boolean> {
  let separate = false;
  await insights.commit(list => {
    const saved = saveInsightDraft(list, opened, draft, uuid, new Date().toISOString(), patch);
    separate = saved.separate;
    return saved.list;
  });
  return separate;
}

/** Keep the new writing even when the selection changed while replacing it. */
export async function replaceTodayResolution(target: ResolutionTarget, draft: string): Promise<boolean> {
  const current = sameSelection(insights.get(), resolutionSelection.get(), target);
  const item = await keepInsight('resolve', draft);
  return !!item && (!current || !setResolution(item.id, target.selection));
}
