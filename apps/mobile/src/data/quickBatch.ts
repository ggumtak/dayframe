import { ApiFailure, shouldRetryWrite } from '../lib/apiErrors.ts';

/** Keep these limits in step with the task endpoint. Validate the actual title after recognition. */
export const validQuickTitle = (title: string) => title.trim().length > 0 && title.trim().length <= 500;

export function splitQuickBatch<T extends { title: string }>(lines: T[], checklist: boolean) {
  const rejected = lines.filter(line => !validQuickTitle(line.title));
  // Never create half a checklist, or promote the first valid child to be its parent.
  if (checklist && rejected.length) return { accepted: [], rejected: lines };
  return { accepted: lines.filter(line => validQuickTitle(line.title)), rejected };
}

/** Local-only recovery text travels with the queued mutation, never in a task or its notes. */
export type BatchLine = { text: string; plainText: boolean; taskKind?: 'focus' | 'check' };
export type RejectedLine = BatchLine & {
  id: string; notes?: string | null; parentTaskId?: string | null; projectId?: string | null; sectionId?: string | null;
};

export function rejectedLine(
  error: unknown, vars: { id: string; batchLine?: BatchLine; input: {
    notes?: string | null; parent_task_id?: string | null; project_id?: string | null; section_id?: string | null;
  } },
): RejectedLine | undefined {
  if (!vars.batchLine || !(error instanceof ApiFailure) || shouldRetryWrite(error)) return;
  const { id, batchLine, input } = vars;
  return {
    id, ...batchLine, notes: input.notes, parentTaskId: input.parent_task_id,
    projectId: input.project_id, sectionId: input.section_id,
  };
}

/** A note that could not be saved to its to-do, to be added as a new one. */
export function rejectedNote(
  error: unknown, { id, title, notes, projectId }: { id: string; title?: string; notes: string; projectId?: string | null },
): RejectedLine | undefined {
  if (!(error instanceof ApiFailure) || shouldRetryWrite(error)) return;
  const text = title?.trim() || notes.trim().split('\n')[0].slice(0, 500);
  return { id, text, plainText: true, notes, projectId };
}

/**
 * Adds a refused note `row` of the to-do `task`. Only the one it was typed on from makes way for it: any other holds
 * writing of its own. The row that comes in its place has an id of its own, so a draft opened from the old one stays that.
 */
export function withRejectedNote(rows: readonly RejectedLine[], task: string, from: string, row: RejectedLine): RejectedLine[] {
  const id = 'note:' + task + ':';
  const same = (text: string) => rows.findLastIndex(item => item.id.startsWith(id) && item.notes === text);
  if (same(row.notes ?? '') >= 0) return [...rows];
  const before = same(from);
  return [...rows.filter((_, at) => at !== before), { ...row, id: id + row.id }];
}
