import { Temporal } from '@js-temporal/polyfill';

import { dueDate, logicalToday } from './dayMath.ts';
import type { Priority, Task } from './shared';
import { isStaleTask } from './smart.ts';

const CHOSUNG = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ',
  'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
] as const;

const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;
const CHOSUNG_SET = new Set<string>(CHOSUNG);

/** Extracts Korean initial consonants (초성) while keeping non-Hangul characters lowercased. */
export function extractChosung(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= HANGUL_BASE && code <= HANGUL_END) {
      out += CHOSUNG[Math.floor((code - HANGUL_BASE) / 588)];
    } else if (!/\s/.test(ch)) {
      out += ch.toLowerCase();
    }
  }
  return out;
}

/** True when `word` consists purely of Korean initial consonants (e.g. "ㅈㅂㄱ" for "장보기"). */
export function isChosungQuery(word: string): boolean {
  if (!word) return false;
  for (const ch of word) {
    if (!CHOSUNG_SET.has(ch)) return false;
  }
  return true;
}

/** Lower-cased and with spaces removed, so "보고 서" still finds "보고서". */
export const foldText = (text: string): string => text.toLowerCase().replace(/\s+/g, '');

const normalizeExactName = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ');

/** Matches `needle` against `target` by folded substring OR Korean chosung sequence. */
export function matchScore(target: string, needle: string): number {
  if (!target || !needle) return 0;
  const foldedTarget = foldText(target);
  const foldedNeedle = foldText(needle);
  if (!foldedNeedle) return 0;
  if (foldedTarget === foldedNeedle) return 100;
  if (foldedTarget.startsWith(foldedNeedle)) return 80;
  if (foldedTarget.includes(foldedNeedle)) return 60;
  if (isChosungQuery(foldedNeedle)) {
    const chosungTarget = extractChosung(target);
    if (chosungTarget === foldedNeedle) return 75;
    if (chosungTarget.startsWith(foldedNeedle)) return 55;
    if (chosungTarget.includes(foldedNeedle)) return 40;
  }
  return 0;
}

export type SearchDueFilter = 'today' | 'overdue' | 'week' | 'none';

export type QuickFilterKey = 'overdue' | 'today' | 'week' | 'p1' | 'repeating' | 'checklist' | 'stale' | 'unscheduled';

export const QUICK_FILTER_LABELS: Record<QuickFilterKey, string> = {
  overdue: '기한 지남',
  today: '오늘',
  week: '이번 주',
  p1: '우선순위 높음',
  repeating: '반복',
  checklist: '체크리스트',
  stale: '미룬 일',
  unscheduled: '날짜 없음',
};

export const QUICK_FILTER_KEYS: readonly QuickFilterKey[] = [
  'overdue', 'today', 'week', 'p1', 'repeating', 'checklist', 'stale', 'unscheduled',
];

export const isQuickFilterKey = (value: string): value is QuickFilterKey =>
  (QUICK_FILTER_KEYS as readonly string[]).includes(value);

export interface ParsedSearchQuery {
  /** First positive priority filter (`p1`–`p4`), or null when none; see `priorities` for multi-priority union. */
  priority: Priority | null;
  /** Deduplicated positive priorities (`p1 p2` matches tasks with priority 1 OR 2). */
  priorities: Priority[];
  excludePriorities: Priority[];
  projectTerms: string[];
  excludeProjectTerms: string[];
  tagTerms: string[];
  excludeTagTerms: string[];
  /** Deterministic last-wins `due:*` filter (`due:today due:week` resolves to `'week'`). */
  dueFilter: SearchDueFilter | null;
  hasSubtasks: boolean;
  hasNote: boolean;
  isRecurring: boolean;
  words: string[];
}

const SEARCH_TOKEN_RE = /(?:-?[#@])?"[^"]*"|\S+/g;

/** Strips surrounding quotes from a structured `#`/`@` term (and a leading stray quote when unclosed). */
function unquoteStructuredTerm(rawTerm: string): string {
  if (rawTerm.length >= 2 && rawTerm.startsWith('"') && rawTerm.endsWith('"')) {
    return rawTerm.slice(1, -1).trim();
  }
  if (rawTerm.startsWith('"')) {
    return rawTerm.slice(1).trim();
  }
  return rawTerm;
}

/**
 * Splits a search input into structured filters (`#project`, `@tag`, `#"my list"`, `@"my tag"`, `p1`–`p4` union,
 * `due:today|overdue|week|none` last-wins, `has:subtasks`, `has:note`, `is:recurring`, and `-p4` / `-#project` /
 * `-@tag` negations) and free-text terms.
 */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const tokens = raw.trim().match(SEARCH_TOKEN_RE) ?? [];
  let priority: Priority | null = null;
  const priorities: Priority[] = [];
  const excludePriorities: Priority[] = [];
  const projectTerms: string[] = [];
  const excludeProjectTerms: string[] = [];
  const tagTerms: string[] = [];
  const excludeTagTerms: string[] = [];
  let dueFilter: SearchDueFilter | null = null;
  let hasSubtasks = false;
  let hasNote = false;
  let isRecurring = false;
  const words: string[] = [];

  for (const token of tokens) {
    const pMatch = /^p([1-4])$/i.exec(token);
    if (pMatch) {
      const p = Number(pMatch[1]) as Priority;
      if (!priorities.includes(p)) priorities.push(p);
      if (priority === null) priority = p;
      continue;
    }
    const negPMatch = /^-p([1-4])$/i.exec(token);
    if (negPMatch) {
      const p = Number(negPMatch[1]) as Priority;
      if (!excludePriorities.includes(p)) excludePriorities.push(p);
      continue;
    }
    if (token.startsWith('-#') && token.length > 2) {
      const term = unquoteStructuredTerm(token.slice(2));
      if (term) excludeProjectTerms.push(term);
      continue;
    }
    if (token.startsWith('-@') && token.length > 2) {
      const term = unquoteStructuredTerm(token.slice(2));
      if (term) excludeTagTerms.push(term);
      continue;
    }
    if (token.startsWith('#') && token.length > 1) {
      const term = unquoteStructuredTerm(token.slice(1));
      if (term) projectTerms.push(term);
      continue;
    }
    if (token.startsWith('@') && token.length > 1) {
      const term = unquoteStructuredTerm(token.slice(1));
      if (term) tagTerms.push(term);
      continue;
    }
    const dueMatch = /^due:(today|overdue|week|none)$/i.exec(token);
    if (dueMatch) {
      dueFilter = dueMatch[1].toLowerCase() as SearchDueFilter;
      continue;
    }
    if (/^has:subtasks?$/i.test(token)) {
      hasSubtasks = true;
      continue;
    }
    if (/^has:notes?$/i.test(token)) {
      hasNote = true;
      continue;
    }
    if (/^is:(?:recurring|repeating)$/i.test(token)) {
      isRecurring = true;
      continue;
    }
    const word = token.length >= 2 && token.startsWith('"') && token.endsWith('"')
      ? token.slice(1, -1).trim()
      : token;
    if (word) words.push(word);
  }
  return {
    priority,
    priorities,
    excludePriorities,
    projectTerms,
    excludeProjectTerms,
    tagTerms,
    excludeTagTerms,
    dueFilter,
    hasSubtasks,
    hasNote,
    isRecurring,
    words,
  };
}

export interface SearchContext {
  projectNames: Map<string, string>;
  tagNames: Map<string, string[]>;
  subtaskProgress?: Map<string, { total: number }>;
  /** Reference epoch ms for `due:*` and time-based quick filters (defaults to `Date.now()`). */
  nowMs?: number;
  /** Optional logical day boundary shift (0..5 hours), matching `PersonalPrefs.dayStartHour`. */
  dayStartHour?: number;
}

function taskDueDayDelta(task: Pick<Task, 'due_at' | 'timezone'>, nowMs: number, dayStartHour: number): number | null {
  const date = dueDate(task);
  if (!date) return null;
  const taskToday = logicalToday(task.timezone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(nowMs));
  return taskToday.until(date, { largestUnit: 'days' }).days;
}

function matchesDueFilter(task: Task, dueFilter: SearchDueFilter, nowMs: number, dayStartHour: number): boolean {
  if (dueFilter === 'none') return !task.due_at;
  const delta = taskDueDayDelta(task, nowMs, dayStartHour);
  if (delta === null) return false;
  if (dueFilter === 'overdue') return delta < 0;
  if (dueFilter === 'today') return delta === 0;
  return delta >= 0 && delta <= 7;
}

/**
 * Matches a `#project` or `@tag` filter term against `candidate`.
 * When `term` exactly matches a known project/tag name in context, only that exact name matches
 * (so `#업무` does not pull in `#업무 프로젝트` and `@집` does not pull in `@집중`).
 * Otherwise falls back to prefix/substring/chosung `matchScore` so partial typing and chosung still work.
 */
function structuredNameScore(candidate: string, term: string, knownExact: Set<string>): number {
  if (!candidate) return 0;
  const normTerm = normalizeExactName(term);
  if (knownExact.has(normTerm)) {
    return normalizeExactName(candidate) === normTerm ? 100 : 0;
  }
  return matchScore(candidate, term);
}

export interface QuickFilterContext {
  subtaskProgress?: Map<string, { total: number }>;
  nowMs?: number;
  dayStartHour?: number;
}

/** Evaluates a single quick filter chip against `task`. */
export function matchesQuickFilter(task: Task, filter: QuickFilterKey, context: QuickFilterContext = {}): boolean {
  const nowMs = context.nowMs ?? Date.now();
  const dayStartHour = context.dayStartHour ?? 0;
  if (filter === 'overdue') return matchesDueFilter(task, 'overdue', nowMs, dayStartHour);
  if (filter === 'today') return matchesDueFilter(task, 'today', nowMs, dayStartHour);
  if (filter === 'week') return matchesDueFilter(task, 'week', nowMs, dayStartHour);
  if (filter === 'p1') return task.priority === 1;
  if (filter === 'repeating') return !!task.recurrence_rule;
  if (filter === 'checklist') return (context.subtaskProgress?.get(task.id)?.total ?? 0) > 0;
  if (filter === 'stale') return isStaleTask(task, nowMs, 14, dayStartHour);
  return !task.due_at;
}

/** Filters `tasks` by an AND-composed set/list of quick filters. */
export function applyQuickFilters(
  tasks: Task[],
  filters: Iterable<string>,
  context: QuickFilterContext = {},
): Task[] {
  const active: QuickFilterKey[] = [];
  for (const raw of filters) {
    if (isQuickFilterKey(raw)) active.push(raw);
  }
  if (active.length === 0) return tasks;
  return tasks.filter((task) => active.every((f) => matchesQuickFilter(task, f, context)));
}

export type SearchMatchSource = 'notes' | 'tag' | 'project';

export interface SearchMatchCue {
  source: SearchMatchSource;
  /** Matched excerpt (centered note snippet, tag name, or project name). */
  excerpt: string;
  /** Quiet 1-line Korean cue ready for display (e.g. "메모 · …회사 간식도 사기…"). */
  text: string;
}

/** Finds the `[start, end)` span of `needle` inside whitespace-collapsed `text`, supporting folded and chosung queries. */
function findMatchSpan(compact: string, needle: string): [number, number] | null {
  const trimmed = needle.trim();
  if (!trimmed) return null;
  const directIdx = compact.toLowerCase().indexOf(trimmed.toLowerCase());
  if (directIdx >= 0) return [directIdx, directIdx + trimmed.length];

  const foldedNeedle = foldText(trimmed);
  if (!foldedNeedle) return null;

  const indexMap: number[] = [];
  let folded = '';
  for (let i = 0; i < compact.length; i++) {
    const ch = compact[i];
    if (!/\s/.test(ch)) {
      indexMap.push(i);
      folded += ch.toLowerCase();
    }
  }
  const foldedIdx = folded.indexOf(foldedNeedle);
  if (foldedIdx >= 0) {
    return [indexMap[foldedIdx], indexMap[foldedIdx + foldedNeedle.length - 1] + 1];
  }
  if (isChosungQuery(foldedNeedle)) {
    const chosung = extractChosung(compact);
    const chosungIdx = chosung.indexOf(foldedNeedle);
    if (chosungIdx >= 0 && chosungIdx + foldedNeedle.length - 1 < indexMap.length) {
      return [indexMap[chosungIdx], indexMap[chosungIdx + foldedNeedle.length - 1] + 1];
    }
  }
  return null;
}

function extractNoteExcerpt(notes: string, needle: string, maxLength: number): string {
  const compact = notes.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLength) return compact;
  const span = findMatchSpan(compact, needle);
  if (!span) return compact.slice(0, maxLength).trimEnd() + '…';
  const [matchStart, matchEnd] = span;
  const matchLen = matchEnd - matchStart;
  const pad = Math.max(0, Math.floor((maxLength - matchLen) / 2));
  let start = Math.max(0, matchStart - pad);
  let end = Math.min(compact.length, start + maxLength);
  if (end - start < maxLength) start = Math.max(0, end - maxLength);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < compact.length ? '…' : '';
  return prefix + compact.slice(start, end).trim() + suffix;
}

/**
 * Returns a quiet 1-line cue explaining why `task` matched `rawQuery` when at least one free-text term
 * matched the task's notes, tags, or project rather than its title. Returns `null` when all free-text terms
 * already match the title (or when there are no free-text terms).
 */
export function matchSnippet(
  task: Pick<Task, 'id' | 'title' | 'notes' | 'project_id'>,
  rawQuery: string,
  context: Pick<SearchContext, 'projectNames' | 'tagNames'>,
  maxLength = 48,
): SearchMatchCue | null {
  const { words } = parseSearchQuery(rawQuery);
  if (words.length === 0) return null;
  const nonTitleWords = words.filter((word) => matchScore(task.title, word) === 0);
  if (nonTitleWords.length === 0) return null;

  const projectName = task.project_id ? context.projectNames.get(task.project_id) ?? '' : '';
  const tags = context.tagNames.get(task.id) ?? [];

  let best: { source: SearchMatchSource; score: number; excerpt: string } | null = null;
  const consider = (source: SearchMatchSource, score: number, excerpt: string) => {
    if (score <= 0) return;
    if (!best || score > best.score) best = { source, score, excerpt };
  };

  for (const word of nonTitleWords) {
    if (task.notes) {
      const noteHit = matchScore(task.notes, word);
      if (noteHit > 0) consider('notes', noteHit + 2, extractNoteExcerpt(task.notes, word, maxLength));
    }
    for (const tag of tags) {
      const tagHit = matchScore(tag, word);
      if (tagHit > 0) consider('tag', tagHit + 1, tag);
    }
    if (projectName) {
      const projectHit = matchScore(projectName, word);
      if (projectHit > 0) consider('project', projectHit, projectName);
    }
  }

  if (!best) return null;
  const chosen: { source: SearchMatchSource; score: number; excerpt: string } = best;
  const prefix = chosen.source === 'notes' ? '메모 · ' : chosen.source === 'tag' ? '태그 · ' : '목록 · ';
  return { source: chosen.source, excerpt: chosen.excerpt, text: prefix + chosen.excerpt };
}

/**
 * Searches tasks with structured `#project`, `@tag`, `p1`–`p4` (union), `due:*` (last-wins),
 * `has:subtasks`, `has:note`, `is:recurring`, negations (`-p4`, `-#project`, `-@tag`),
 * plus Korean chosung matching, returning matches ranked by relevance (exact title > prefix > title > chosung > project/tag > notes).
 */
export function searchTasks(tasks: Task[], rawQuery: string, context: SearchContext): Task[] {
  const parsed = parseSearchQuery(rawQuery);
  const hasFilters = parsed.priorities.length > 0
    || parsed.excludePriorities.length > 0
    || parsed.projectTerms.length > 0
    || parsed.excludeProjectTerms.length > 0
    || parsed.tagTerms.length > 0
    || parsed.excludeTagTerms.length > 0
    || parsed.dueFilter !== null
    || parsed.hasSubtasks
    || parsed.hasNote
    || parsed.isRecurring
    || parsed.words.length > 0;
  if (!hasFilters) return [];

  const nowMs = context.nowMs ?? Date.now();
  const dayStartHour = context.dayStartHour ?? 0;
  let fallbackParents: Set<string> | null = null;
  if (parsed.hasSubtasks && !context.subtaskProgress) {
    fallbackParents = new Set<string>();
    for (const task of tasks) {
      if (task.parent_task_id) fallbackParents.add(task.parent_task_id);
    }
  }

  const knownProjects = new Set<string>();
  if (parsed.projectTerms.length > 0 || parsed.excludeProjectTerms.length > 0) {
    for (const name of context.projectNames.values()) {
      const norm = normalizeExactName(name);
      if (norm) knownProjects.add(norm);
    }
  }
  const knownTags = new Set<string>();
  if (parsed.tagTerms.length > 0 || parsed.excludeTagTerms.length > 0) {
    for (const list of context.tagNames.values()) {
      for (const name of list) {
        const norm = normalizeExactName(name);
        if (norm) knownTags.add(norm);
      }
    }
  }

  const ranked: { task: Task; score: number }[] = [];
  for (const task of tasks) {
    if (parsed.priorities.length > 0 && !parsed.priorities.includes(task.priority)) continue;
    if (parsed.excludePriorities.length > 0 && parsed.excludePriorities.includes(task.priority)) continue;

    if (parsed.dueFilter !== null && !matchesDueFilter(task, parsed.dueFilter, nowMs, dayStartHour)) continue;

    if (parsed.hasSubtasks) {
      const hasSubs = context.subtaskProgress
        ? (context.subtaskProgress.get(task.id)?.total ?? 0) > 0
        : fallbackParents!.has(task.id);
      if (!hasSubs) continue;
    }
    if (parsed.hasNote && !task.notes?.trim()) continue;
    if (parsed.isRecurring && !task.recurrence_rule) continue;

    const projectName = task.project_id ? context.projectNames.get(task.project_id) ?? '' : '';
    const tags = context.tagNames.get(task.id) ?? [];

    let structuredBonus = 0;
    if (parsed.projectTerms.length > 0) {
      let ok = true;
      for (const term of parsed.projectTerms) {
        const hit = structuredNameScore(projectName, term, knownProjects);
        if (hit <= 0) { ok = false; break; }
        structuredBonus += hit * 0.2;
      }
      if (!ok) continue;
    }
    if (parsed.excludeProjectTerms.length > 0) {
      const excluded = parsed.excludeProjectTerms.some((term) => structuredNameScore(projectName, term, knownProjects) > 0);
      if (excluded) continue;
    }
    if (parsed.tagTerms.length > 0) {
      let ok = true;
      for (const term of parsed.tagTerms) {
        const hit = tags.reduce((best, tag) => Math.max(best, structuredNameScore(tag, term, knownTags)), 0);
        if (hit <= 0) { ok = false; break; }
        structuredBonus += hit * 0.2;
      }
      if (!ok) continue;
    }
    if (parsed.excludeTagTerms.length > 0) {
      const excluded = parsed.excludeTagTerms.some((term) => tags.some((tag) => structuredNameScore(tag, term, knownTags) > 0));
      if (excluded) continue;
    }

    let score = (parsed.priorities.length > 0 ? 10 : 0) + structuredBonus;
    let matchedAll = true;
    for (const word of parsed.words) {
      const titleHit = matchScore(task.title, word);
      const projectHit = projectName ? matchScore(projectName, word) * 0.6 : 0;
      const tagHit = tags.reduce((best, tag) => Math.max(best, matchScore(tag, word) * 0.65), 0);
      const notesHit = task.notes ? matchScore(task.notes, word) * 0.45 : 0;
      const best = Math.max(titleHit, projectHit, tagHit, notesHit);
      if (best <= 0) {
        matchedAll = false;
        break;
      }
      score += best;
    }
    if (!matchedAll) continue;
    ranked.push({ task, score });
  }

  return ranked
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aDue = a.task.due_at ? Date.parse(a.task.due_at) : Number.POSITIVE_INFINITY;
      const bDue = b.task.due_at ? Date.parse(b.task.due_at) : Number.POSITIVE_INFINITY;
      if (aDue !== bDue) return aDue - bDue;
      return a.task.priority - b.task.priority || a.task.position - b.task.position;
    })
    .map((entry) => entry.task);
}
