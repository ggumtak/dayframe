import type { Temporal } from '@js-temporal/polyfill';

import { MAX_DIARY_CHARS, parsePlainDate } from './model.ts';

// Until cover, only the draft exists. Covering moves it into original, which
// never goes back into the editor. Saving moves the new draft into rewrite.
// An edit in progress leaves the last finished line visible in the archive.
export type RewriteVersion = {
  original: string;
  rewrite: string;
  draft?: string;
};

export type RewriteEntry = RewriteVersion & {
  date: string;
  createdAt: string;
  updatedAt: string;
  otherVersions?: RewriteVersion[];
};

export type RewriteMap = Record<string, RewriteEntry>;
export type RewriteAction = 'draft' | 'cover' | 'save';

function sameVersion(a: RewriteVersion, b: RewriteVersion) {
  return a.original === b.original && a.rewrite === b.rewrite && a.draft === b.draft;
}

export const REWRITE_STARTERS = [
  { label: '고마웠던 건', text: '그래도 고마웠던 건 ' },
  { label: '그럴 수도 있지', text: '그럴 수도 있지. ' },
  { label: '생각일 뿐', text: '그건 잠깐 든 생각일 뿐이야. ' },
  { label: '이만하면', text: '오늘은 이만하면 충분해. ' },
  { label: '그냥 우기기', text: '오늘은 정말 최고로 행복했다!' },
] as const;

/** Trying another opening replaces only an untouched suggestion, never the owner's writing. */
export function addRewriteStarter(current: string, text: string): string | null {
  if (!current.trim() || REWRITE_STARTERS.some(item => item.text === current)) return text;
  const next = current + (current.endsWith('\n') ? '' : '\n') + text;
  return next.length <= MAX_DIARY_CHARS ? next : null;
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function version(value: unknown): RewriteVersion | null {
  if (!record(value) || typeof value.original !== 'string' || typeof value.rewrite !== 'string') return null;
  const original = value.original.slice(0, MAX_DIARY_CHARS);
  const rewrite = value.rewrite.slice(0, MAX_DIARY_CHARS);
  const draft = typeof value.draft === 'string' ? value.draft.slice(0, MAX_DIARY_CHARS) : '';
  if (!original.trim() && (original || rewrite || !draft.trim())) return null;
  if (rewrite && !rewrite.trim()) return null;
  return { original, rewrite, ...(draft.trim() && draft !== rewrite ? { draft } : {}) };
}

function withVersions(entry: RewriteEntry, others: readonly unknown[]): RewriteEntry {
  const seen = new Set([JSON.stringify(version(entry))]);
  const otherVersions: RewriteVersion[] = [];
  for (const value of others) {
    const other = version(value);
    if (!other) continue;
    const key = JSON.stringify(other);
    if (!seen.has(key)) {
      seen.add(key);
      otherVersions.push(other);
    }
  }
  const { otherVersions: _old, ...main } = entry;
  return otherVersions.length ? { ...main, otherVersions } : main;
}

export function parseRewriteEntry(date: string, item: unknown): RewriteEntry | null {
  if (!parsePlainDate(date) || !record(item)) return null;
  const main = version(item);
  if (!main) return null;
  const createdAt = typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
    ? item.createdAt : new Date(0).toISOString();
  const updatedAt = typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
    ? item.updatedAt : createdAt;
  const entry = { date, ...main, createdAt, updatedAt };
  return Array.isArray(item.otherVersions) ? withVersions(entry, item.otherVersions) : entry;
}

export function parseRewriteMap(raw: string): RewriteMap {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  const result: RewriteMap = {};
  if (!record(data)) return result;
  for (const [date, item] of Object.entries(data)) {
    const entry = parseRewriteEntry(date, item);
    if (entry) result[date] = entry;
  }
  return result;
}

/** File imports are additive. Keep the local selection, even if it is still a draft. */
export function appendRewriteVersions(main: RewriteEntry, other: RewriteEntry): RewriteEntry {
  return withVersions(main, [...(main.otherVersions ?? []), other, ...(other.otherVersions ?? [])]);
}

/** Keep whole pairs. A late draft can't uncover a covered day or displace a finished line. */
export function mergeRewriteEntries(local: RewriteEntry, incoming: RewriteEntry): RewriteEntry {
  const stage = (item: RewriteEntry) => item.rewrite ? 2 : item.original ? 1 : 0;
  return stage(local) >= stage(incoming) ? appendRewriteVersions(local, incoming) : appendRewriteVersions(incoming, local);
}

export function mergeRewriteMaps(stored: RewriteMap, current: RewriteMap): RewriteMap {
  const result = { ...stored };
  for (const [date, entry] of Object.entries(current)) {
    result[date] = stored[date] ? mergeRewriteEntries(entry, stored[date]) : entry;
  }
  return result;
}

export function writeRewrite(
  map: RewriteMap, date: string, action: RewriteAction, text: string, now: string,
  // The version on which typing began, before an incoming sync or restore.
  base: RewriteEntry | null = map[date] ?? null,
): RewriteMap {
  if (!parsePlainDate(date) || text.length > MAX_DIARY_CHARS || (base && base.date !== date)) return map;
  const prior = map[date];
  const original = base?.original ?? '';
  const rewrite = base?.rewrite ?? '';
  if (action === 'cover' && original) return map;
  if (action === 'save' && !original) return map;
  if (!text.trim()) {
    if (action !== 'draft') return map;
    if (!original) {
      // Clearing a raw draft must leave any other versions (e.g. from restore) intact.
      if (!prior || !base || !sameVersion(prior, base)) return map;
      const [other, ...rest] = prior.otherVersions ?? [];
      if (!other) return deleteRewrite(map, date);
      const entry = { date, ...other, createdAt: prior.createdAt, updatedAt: now };
      return { ...map, [date]: withVersions(entry, rest) };
    }
  }
  const next = version({
    original: action === 'cover' ? text : original,
    rewrite: action === 'save' ? text : rewrite,
    draft: action === 'draft' ? text : undefined,
  });
  if (!next) return map;
  if (base && sameVersion(base, next)) return map;
  const entry: RewriteEntry = { date, ...next, createdAt: base?.createdAt ?? now, updatedAt: now };
  const conflict = prior && (!base || !sameVersion(prior, base));
  const others = conflict ? base?.otherVersions : prior?.otherVersions;
  const result = others ? withVersions(entry, others) : entry;
  return { ...map, [date]: conflict ? mergeRewriteEntries(result, prior) : result };
}

/** Swap, don't discard, when resolving an offline conflict. */
export function selectRewriteVersion(map: RewriteMap, date: string, index: number, now: string): RewriteMap {
  const prior = map[date];
  const others = prior?.otherVersions;
  const other = others?.[index];
  if (!others || !other) return map;
  const entry = { date, ...other, createdAt: prior.createdAt, updatedAt: now };
  return { ...map, [date]: withVersions(entry, [prior, ...others]) };
}

export function deleteRewrite(map: RewriteMap, date: string): RewriteMap {
  if (!Object.hasOwn(map, date)) return map;
  const next = { ...map };
  delete next[date];
  return next;
}

/** Deliberately narrow output for calendar, history and search. Never fall back to the original or a draft. */
export function savedRewrites(map: RewriteMap, query = ''): { date: string; content: string }[] {
  const needle = query.trim().toLowerCase();
  return Object.keys(map).sort().reverse().flatMap(date => {
    const text = map[date].rewrite;
    return text && (!needle || date.includes(needle) || text.toLowerCase().includes(needle)) ? [{ date, content: text }] : [];
  });
}

/** A rolling week ending on the app's logical today, independent of which day is open. */
export function rewriteWeek(map: RewriteMap, today: Temporal.PlainDate) {
  return Array.from({ length: 7 }, (_, i) => {
    const date = today.subtract({ days: 6 - i });
    const key = date.toString();
    return { date, key, done: !!map[key]?.rewrite, pending: !!map[key] && !map[key].rewrite };
  });
}
