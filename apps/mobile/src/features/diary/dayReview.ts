import { MAX_DIARY_CHARS } from './model.ts';

export const REVIEW_STARTERS = ['내가 잘한 일은', '고마웠던 건', '다음에 해 볼 작은 일은'] as const;

/** Keep a record on a single line, even for multi-line task titles. Never copy notes or IDs. */
export function reviewLine(kind: '완료' | '습관' | '집중', title: string): string {
  return '• ' + kind + ' · ' + title.replace(/\s+/g, ' ').trim();
}

export type ReviewResult = { status: 'ok'; content: string } | { status: 'empty' | 'tooLong' };

/** Preserve an in-progress draft byte for byte. A second visit should only append newly picked records. */
export function appendDayReview(current: string, lines: readonly string[], starter: string | null): ReviewResult {
  const existing = new Set(current.split('\n').map(s => s.trim()));
  const picked = [...new Set(lines)].filter(line => line && !existing.has(line));
  const paragraphs = [picked.join('\n')];
  if (starter && !existing.has(starter)) paragraphs.push(starter + ' ');
  const addition = paragraphs.filter(Boolean).join('\n\n');
  if (!addition) return { status: 'empty' };
  const separator = !current || current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n';
  const content = current + separator + addition;
  if (content.length > MAX_DIARY_CHARS) return { status: 'tooLong' };
  return { status: 'ok', content };
}
