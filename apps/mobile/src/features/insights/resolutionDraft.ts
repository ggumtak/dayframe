import { activeResolution, type Insight, MAX_INSIGHT_CHARS, selectResolution } from './model.ts';

export type DraftMode = 'edit' | 'replace';

export function sameSelection(current: Insight | undefined, opened: Insight) {
  return current?.id === opened.id && current.activeResolutionAt === opened.activeResolutionAt;
}

/** Run against the latest store snapshot. Keep conflicts as ordinary unmarked
 * entries so neither a synced edit nor a new selection can be overwritten. */
export function saveResolutionDraft(
  list: Insight[], mode: DraftMode, opened: Insight, draft: string, newId: () => string, now: string,
) {
  const text = draft.trim().slice(0, MAX_INSIGHT_CHARS);
  if (!text || (mode === 'edit' && (draft === opened.text || text === opened.text.trim()))) {
    return { list, separate: false };
  }
  if (mode === 'edit') {
    const target = list.find(row => row.id === opened.id && row.kind === 'resolve');
    if (target?.text === text) return { list, separate: false };
    if (target?.text === opened.text) {
      return { list: list.map(row => row === target ? { ...row, text } : row), separate: false };
    }
  }
  const item: Insight = { id: newId(), kind: 'resolve', text, createdAt: now };
  const next = [...list, item];
  if (mode === 'replace' && sameSelection(activeResolution(list), opened)) {
    return { list: selectResolution(next, item.id, now), separate: false };
  }
  return { list: next, separate: true };
}
