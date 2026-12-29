import {
  activeResolution, type Insight, INSIGHT_EXTRAS, type InsightExtras, insightExtras, type InsightPatch, MAX_INSIGHT_CHARS, patchInsight,
  type ResolutionSelection,
} from './model.ts';

export { type InsightPatch, patchInsight };

/** What an editor holds. A field left out was not shown there and stays as it is. */
export type InsightWriting = { text: string } & InsightExtras;
export type DraftMode = 'edit' | 'replace';
/** No `item` when nothing was shown as 하루의 다짐 at the time. */
export type ResolutionTarget = { item?: Insight; selection: ResolutionSelection | null };

export function sameSelection(list: Insight[], selection: ResolutionSelection | null, target: ResolutionTarget) {
  return selection?.at === target.selection?.at && activeResolution(list, selection)?.id === target.item?.id;
}

/** A dirty draft whose original changed, disappeared or changed kind becomes
 * a separate entry. Only an explicit save can write the draft. */
export function saveInsightDraft(
  list: Insight[], opened: Insight, draft: string | InsightWriting, newId: () => string, now: string,
  patch?: Pick<InsightPatch, 'pinned' | 'kind'>,
) {
  const writing: InsightWriting = typeof draft === 'string' ? { text: draft } : draft;
  const text = writing.text.trim().slice(0, MAX_INSIGHT_CHARS);
  const was = (row: Insight, name: 'text' | keyof InsightExtras) => row[name] ?? '';
  const changes: InsightPatch = { ...(text && text !== opened.text.trim() && { text }) };
  for (const name of INSIGHT_EXTRAS) {
    const extra = writing[name]?.trim();
    if (extra !== undefined && extra !== was(opened, name).trim()) changes[name] = extra;
  }
  const names = (['text', ...INSIGHT_EXTRAS] as const).filter(name => changes[name] !== undefined);
  const target = list.find(row => row.id === opened.id && row.kind === opened.kind);
  if (target && names.every(name => was(target, name) === was(opened, name) || was(target, name) === changes[name])) {
    if (!patch && names.every(name => was(target, name) === changes[name])) return { list, separate: false };
    return { list: list.map(row => row === target ? patchInsight(row, { ...patch, ...changes }) : row), separate: false };
  }
  // Only taking something off leaves nothing of its own to keep.
  if (!names.some(name => changes[name])) return { list, separate: false };
  const [moment, meaning, link] = INSIGHT_EXTRAS.map(name => writing[name] ?? opened[name]);
  const item: Insight = { id: newId(), kind: opened.kind, text: text || opened.text, createdAt: now, ...insightExtras({ moment, meaning, link }) };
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
