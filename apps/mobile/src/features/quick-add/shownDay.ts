import type { TaskToken } from '../../lib/shared.ts';

/** A prefilled time slot can have its own draft, as can each list, day, section and parent. */
export function draftKey(defaults: {
  parentTaskId?: string; projectId?: string | null; sectionId?: string | null; dueToday?: boolean;
  dueDate?: string; initialText?: string; initialMode?: string;
}, today: string): string {
  return JSON.stringify([
    defaults.parentTaskId, defaults.projectId === undefined ? ['default'] : defaults.projectId,
    defaults.sectionId, defaults.dueDate ?? (defaults.dueToday ? today : null), defaults.initialText, defaults.initialMode,
  ]);
}

/** Apply an explicit bulk action once per line. Blank lines and original bullet prefixes stay intact. */
export function updateBatch(
  text: string,
  analyzeLine: (raw: string) => { text: string; tokens: TaskToken[] },
  update: (line: string, tokens: TaskToken[]) => string,
): string {
  return text.split('\n').map((raw) => {
    if (!raw.trim()) return raw;
    try {
      const { text: line, tokens } = analyzeLine(raw);
      return update(line, tokens).trimEnd();
    } catch {
      return raw;
    }
  }).join('\n');
}

/** Matches relative time offsets like "30분 후", "2시간 뒤", "in 30 mins". */
export const RELATIVE_TIME_PATTERN = /(?:시간|분)\s*(?:후|뒤)|\bin\s+\d/i;

/** True when parsed tokens already fix the date (explicit date token or relative time offset from now). */
export function hasAnchoredDate(tokens: readonly Pick<TaskToken, 'kind' | 'text'>[] | undefined): boolean {
  if (!tokens) return false;
  return tokens.some((token) => token.kind === 'date' || (token.kind === 'time' && RELATIVE_TIME_PATTERN.test(token.text)));
}

/**
 * Keep a deliberately ignored word anchored across edits before or after it. Offsets are in NFC, the
 * parser's coordinates, so a decomposed syllable counts once. A cleared field keeps nothing.
 */
export function shiftLiterals(previous: string, next: string, tokens: TaskToken[]): TaskToken[] {
  if (!tokens.length) return tokens;
  if (!next.trim()) return [];
  const before = previous.normalize('NFC');
  const after = next.normalize('NFC');
  let prefix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(before.length, after.length) - prefix && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  const delta = after.length - before.length;
  return tokens.flatMap((t) => {
    if (t.end <= prefix) return [t];
    if (t.start < before.length - suffix) return [];
    return [{ ...t, start: t.start + delta, end: t.end + delta }];
  });
}
