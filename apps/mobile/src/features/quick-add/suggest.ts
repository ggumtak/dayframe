import type { Priority, TaskToken } from '../../lib/shared.ts';

export interface ActiveMention {
  kind: 'project' | 'tag';
  query: string;
  start: number;
  end: number;
}

/**
 * Detects a `#project` or `@tag` token being typed at `cursor` (defaults to end of `text`),
 * so the quick-add bar can suggest matches even when editing mid-sentence.
 */
export function activeMention(text: string, cursor: number = text.length): ActiveMention | null {
  const pos = Math.max(0, Math.min(text.length, cursor));
  const before = text.slice(0, pos);
  const match = /(?:^|\s)([#@])([^\s"]*)$/.exec(before);
  if (!match) return null;
  const symbol = match[1];
  const query = match[2];
  const tail = /^[^\s"]*/.exec(text.slice(pos))?.[0] ?? '';
  const start = pos - query.length - 1;
  return { kind: symbol === '#' ? 'project' : 'tag', query, start, end: pos + tail.length };
}

/** Filters existing project or tag names for `query`, putting prefix matches first. */
export function matchNames(names: string[], query: string, limit = 8): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return names.slice(0, limit);
  const starts: string[] = [];
  const contains: string[] = [];
  for (const name of names) {
    const lower = name.toLowerCase();
    if (lower.startsWith(needle)) starts.push(name);
    else if (lower.includes(needle)) contains.push(name);
  }
  return [...starts, ...contains].slice(0, limit);
}

/** True when a project/tag name can sit bare after `#`/`@` without quotes in `parser.ts` (letters, digits, underscore only). */
const BARE_MENTION = /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*$/u;

export function formatMention(prefix: '#' | '@', name: string): string {
  return BARE_MENTION.test(name) ? `${prefix}${name}` : `${prefix}"${name}"`;
}

/** Replaces the active `#...` or `@...` fragment with the chosen name, quoting names with spaces or punctuation and preserving trailing text. */
export function applyMention(text: string, mention: ActiveMention, name: string): string {
  const prefix = mention.kind === 'project' ? '#' : '@';
  const formatted = formatMention(prefix, name);
  const before = text.slice(0, mention.start);
  const after = text.slice(mention.end);
  if (!after) return before + formatted + ' ';
  return before + formatted + (/^\s/.test(after) ? after : ' ' + after);
}

/** Sets, replaces, or clears a `#project` token in the quick-add bar without creating duplicates. */
export function applyProject(text: string, name: string | null, tokens: TaskToken[]): string {
  const existing = tokens.find((token) => token.kind === 'project');
  const next = name ? formatMention('#', name) : '';
  if (existing) {
    const before = text.slice(0, existing.start).replace(/\s+$/, '');
    const after = text.slice(existing.end).replace(/^\s+/, '');
    const parts = [before, next, after].filter(Boolean);
    return parts.join(' ') + (parts.length ? ' ' : '');
  }
  if (!next) return text;
  const trimmed = text.replace(/\s+$/, '');
  return (trimmed ? trimmed + ' ' : '') + next + ' ';
}

/** Adds or removes an `@tag` token in the quick-add bar. */
export function toggleTag(text: string, name: string, tokens: TaskToken[]): string {
  const target = name.trim().toLowerCase();
  const hasTag = tokens.some(
    (token) => token.kind === 'tag' && token.text.replace(/^@"?|"?$/g, '').toLowerCase() === target,
  );
  if (hasTag) {
    return removeTokens(
      text,
      tokens,
      (token) => token.kind === 'tag' && token.text.replace(/^@"?|"?$/g, '').toLowerCase() === target,
    );
  }
  const formatted = formatMention('@', name.trim());
  const trimmed = text.replace(/\s+$/, '');
  return (trimmed ? trimmed + ' ' : '') + formatted + ' ';
}

/** Sets or replaces a `p1`–`p4` priority token in the quick-add bar without creating duplicates. */
export function applyPriority(text: string, priority: Priority, tokens: TaskToken[]): string {
  const existing = tokens.find((token) => token.kind === 'priority');
  const next = priority === 4 ? '' : 'p' + priority;
  if (existing) {
    const before = text.slice(0, existing.start).replace(/\s+$/, '');
    const after = text.slice(existing.end).replace(/^\s+/, '');
    const parts = [before, next, after].filter(Boolean);
    return parts.join(' ') + (parts.length ? ' ' : '');
  }
  if (!next) return text;
  const trimmed = text.replace(/\s+$/, '');
  return (trimmed ? trimmed + ' ' : '') + next + ' ';
}

/**
 * Inserts a date, time, duration, or recurrence shortcut, replacing any existing token of the same kind to avoid parse errors.
 * When `cursor` sits on a word boundary inside `text`, inserts at `cursor` rather than forcing the token to the end.
 */
export function applyScheduleWord(
  text: string,
  word: string,
  kind: 'date' | 'time' | 'duration' | 'recurrence',
  tokens: TaskToken[],
  cursor?: number,
): string {
  const existing = tokens.find((token) => token.kind === kind);
  if (existing) {
    const before = text.slice(0, existing.start);
    const after = text.slice(existing.end);
    return before + word + (after.startsWith(' ') || !after ? after || ' ' : ' ' + after);
  }
  if (cursor !== undefined) {
    const pos = Math.max(0, Math.min(text.length, cursor));
    const leftBoundary = pos === 0 || /\s/.test(text[pos - 1]);
    const rightBoundary = pos === text.length || /\s/.test(text[pos]);
    if (pos < text.length && leftBoundary && rightBoundary) {
      const before = text.slice(0, pos).replace(/\s+$/, '');
      const after = text.slice(pos).replace(/^\s+/, '');
      const parts = [before, word, after].filter(Boolean);
      return parts.join(' ') + (after ? '' : ' ');
    }
  }
  const trimmed = text.replace(/\s+$/, '');
  return (trimmed ? trimmed + ' ' : '') + word + ' ';
}

const SINGLETON_KINDS = new Set<TaskToken['kind']>(['date', 'time', 'duration', 'recurrence', 'priority', 'project']);

/**
 * Applies a multi-token preset phrase (e.g. `"내일 오전 9시"` or `"내일 p1"`), removing any conflicting singleton
 * tokens (date/time/duration/recurrence/priority/project) and duplicate tags so inserting the preset never triggers
 * a duplicate-token parse error.
 */
export function applyPresetTokens(
  text: string,
  preset: string,
  lineTokens: TaskToken[],
  presetTokens: TaskToken[],
  cursor?: number,
): string {
  const trimmedPreset = preset.trim();
  if (!trimmedPreset) return text;

  const conflictKinds = new Set<TaskToken['kind']>();
  const presetTagNames = new Set<string>();
  for (const token of presetTokens) {
    if (SINGLETON_KINDS.has(token.kind)) conflictKinds.add(token.kind);
    if (token.kind === 'tag') presetTagNames.add(token.text.replace(/^@"?|"?$/g, '').toLowerCase());
  }

  const hasConflict = lineTokens.some(
    (token) => conflictKinds.has(token.kind)
      || (token.kind === 'tag' && presetTagNames.has(token.text.replace(/^@"?|"?$/g, '').toLowerCase())),
  );

  if (hasConflict) {
    const cleaned = removeTokens(
      text,
      lineTokens,
      (token) => conflictKinds.has(token.kind)
        || (token.kind === 'tag' && presetTagNames.has(token.text.replace(/^@"?|"?$/g, '').toLowerCase())),
    ).replace(/\s+$/, '');
    return (cleaned ? cleaned + ' ' : '') + trimmedPreset + ' ';
  }

  if (cursor !== undefined) {
    const pos = Math.max(0, Math.min(text.length, cursor));
    const leftBoundary = pos === 0 || /\s/.test(text[pos - 1]);
    const rightBoundary = pos === text.length || /\s/.test(text[pos]);
    if (pos < text.length && leftBoundary && rightBoundary) {
      const before = text.slice(0, pos).replace(/\s+$/, '');
      const after = text.slice(pos).replace(/^\s+/, '');
      const parts = [before, trimmedPreset, after].filter(Boolean);
      return parts.join(' ') + (after ? '' : ' ');
    }
  }
  const base = text.replace(/\s+$/, '');
  return (base ? base + ' ' : '') + trimmedPreset + ' ';
}

const TIME_RANGE_SPLIT = /^(.*?)\s*(?:~|-|–|부터|\bto\b)\s*(.+)$/i;

/**
 * Clears duration from `text`: removes explicit `duration` tokens, or if the duration came from a time range
 * (e.g. `"2시~3시"`, `"2~3시"`, `"14:00-15:00"`, `"2-3pm"`), strips the range end while preserving the start time.
 */
export function clearDuration(text: string, tokens: TaskToken[]): string {
  if (tokens.some((token) => token.kind === 'duration')) {
    return removeTokens(text, tokens, (token) => token.kind === 'duration');
  }
  const rangeToken = tokens.find((token) => token.kind === 'time' && TIME_RANGE_SPLIT.test(token.text));
  if (!rangeToken) return text;
  const match = TIME_RANGE_SPLIT.exec(rangeToken.text);
  if (!match) return text;
  let start = match[1].replace(/^from\s+/i, '').trim();
  const end = match[2].trim();
  if (!start) return removeTokens(text, tokens, (token) => token === rangeToken);

  if (rangeToken.text.includes('시') && /^(?:(?:오전|오후|아침|저녁|밤|새벽|낮)\s*)?\d{1,2}$/.test(start)) {
    start += '시';
  } else {
    const endPeriod = /\b(am|pm)\b/i.exec(end)?.[1] ?? /(am|pm)$/i.exec(end)?.[1];
    if (endPeriod && !/(?:am|pm|시)/i.test(start) && !/^0\d/.test(start)) {
      const hourNum = Number(/^(?:at\s+)?(\d{1,2})/i.exec(start)?.[1] ?? NaN);
      if (!Number.isNaN(hourNum) && hourNum >= 1 && hourNum <= 12) {
        start += endPeriod;
      }
    }
  }

  const before = text.slice(0, rangeToken.start);
  const after = text.slice(rangeToken.end);
  return before + start + (after.startsWith(' ') || !after ? after || ' ' : ' ' + after);
}

const CHECKLIST_PREFIX = /^(?:[-*•·▪▸]\s*(?:\[[ xX]\]\s*)?|\d+[.)](?:\s+|$))/;

export interface ChecklistEntry {
  /** Exact 0-based line index in `raw.split(/\r?\n/)` so deletion never drifts past blank or bullet-only lines. */
  lineIndex: number;
  text: string;
}

/** Splits pasted/multi-line checklist text into clean entries paired with their exact raw line index. */
export function parseChecklistEntries(raw: string): ChecklistEntry[] {
  const entries: ChecklistEntry[] = [];
  const rawLines = raw.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
    const cleaned = rawLines[lineIndex].trim().replace(CHECKLIST_PREFIX, '').trim();
    if (cleaned) entries.push({ lineIndex, text: cleaned });
  }
  return entries;
}

/** Splits pasted/multi-line checklist text into clean lines, stripping common bullet or checkbox prefixes. */
export function parseChecklistLines(raw: string): string[] {
  return parseChecklistEntries(raw).map((entry) => entry.text);
}

/** Removes the exact raw line at `lineIndex` from multi-line checklist text. */
export function removeChecklistEntry(raw: string, lineIndex: number): string {
  return raw
    .split(/\r?\n/)
    .filter((_, index) => index !== lineIndex)
    .join('\n');
}

/** Removes tokens matching `predicate` from `text`, keeping spacing tidy. */
export function removeTokens(text: string, tokens: TaskToken[], predicate: (token: TaskToken) => boolean): string {
  const targets = tokens.filter(predicate).sort((a, b) => b.start - a.start);
  if (!targets.length) return text;
  let next = text;
  for (const token of targets) {
    const before = next.slice(0, token.start).replace(/\s+$/, '');
    const after = next.slice(token.end).replace(/^\s+/, '');
    next = before && after ? before + ' ' + after : before || after;
  }
  return next ? next + ' ' : '';
}
