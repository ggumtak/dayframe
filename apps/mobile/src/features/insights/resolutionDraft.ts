import { activeResolution, type Insight, MAX_INSIGHT_CHARS, type ResolutionSelection } from './model.ts';

export type InsightPatch = Partial<Pick<Insight, 'pinned' | 'kind' | 'text'>>;

export function patchInsight(item: Insight, patch: InsightPatch) {
  const next = { ...item, ...patch };
  if (patch.text !== undefined) next.text = patch.text.trim().slice(0, MAX_INSIGHT_CHARS) || item.text;
  if (!next.pinned) delete next.pinned;
  return next;
}

export type DraftMode = 'edit' | 'replace';
/** No `item` when nothing was shown as 하루의 다짐 at the time. */
export type ResolutionTarget = { item?: Insight; selection: ResolutionSelection | null };

export function sameSelection(list: Insight[], selection: ResolutionSelection | null, target: ResolutionTarget) {
  return selection?.at === target.selection?.at && activeResolution(list, selection)?.id === target.item?.id;
}

/** A dirty draft whose original changed, disappeared or changed kind becomes
 * a separate entry. Only an explicit save can write the draft. */
export function saveInsightDraft(
  list: Insight[], opened: Insight, draft: string, newId: () => string, now: string,
  patch?: Pick<InsightPatch, 'pinned' | 'kind'>,
) {
  const text = draft.trim().slice(0, MAX_INSIGHT_CHARS);
  const dirty = !!text && text !== opened.text.trim();
  const target = list.find(row => row.id === opened.id && row.kind === opened.kind);
  if (target && (!dirty || target.text === opened.text || target.text === text)) {
    if (!patch && (!dirty || target.text === text)) return { list, separate: false };
    const changes = dirty ? { ...patch, text } : patch ?? {};
    return { list: list.map(row => row === target ? patchInsight(row, changes) : row), separate: false };
  }
  if (!dirty) return { list, separate: false };
  const item: Insight = { id: newId(), kind: opened.kind, text, createdAt: now };
  return { list: [...list, patch ? patchInsight(item, patch) : item], separate: true };
}

/** 실행 취소 after 표시 해제: the same account, a cleared marker still current and an entry to put back. */
export function canUndoClear(
  previous: ResolutionSelection,
  cleared: { owner: string | null; marker: ResolutionSelection },
  now: { owner: string | null; marker: ResolutionSelection | null },
) {
  return previous.id !== null && now.owner === cleared.owner
    && now.marker?.id === null && now.marker.at === cleared.marker.at;
}
