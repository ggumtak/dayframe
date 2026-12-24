import type { Temporal } from '@js-temporal/polyfill';

import { parseRecordDate } from '../../../../../packages/shared/recordDate.ts';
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
  id?: string;
  date: string;
  createdAt: string;
  updatedAt: string;
  otherVersions?: RewriteVersion[];
};

export const MAX_HAPPINESS_CHARS = 60;
// Missing means "unknown to this client". Empty text explicitly clears the line.
type Happiness = { text: string; updatedAt: string };
// The first entry remains readable by single-entry clients. Day metadata
// survives removing or replacing that entry and never follows it into more.
export type RewriteDay = { happiness?: Happiness } & (
  (RewriteEntry & { more?: RewriteEntry[]; deletedIds?: string[] })
  | { date: string; deletedIds: string[] });
export type RewriteMap = Record<string, RewriteDay>;
export const rewriteId = (entry: RewriteEntry) => entry.id ?? 'legacy';

/** A deleted id is never used again. What comes back gets another one, the same on every device. */
export function liveId(id: string, deleted: { includes(id: string): boolean } | undefined): string {
  while (deleted?.includes(id)) id = 'restore-' + id;
  return id;
}

export function rewriteEntries(day?: RewriteDay): RewriteEntry[] {
  if (!day || !('original' in day)) return [];
  const { more, deletedIds: _deleted, happiness: _line, ...first } = day;
  return [first, ...(more ?? [])];
}

function makeDay(date: string, entries: RewriteEntry[], deleted: string[] = [], happiness?: Happiness): RewriteDay {
  const [first, ...more] = entries;
  const deletedIds = [...new Set(deleted)].sort();
  const line = happiness ? { happiness } : {};
  if (!first) return { date, deletedIds, ...line };
  return { ...first, ...(more.length ? { more } : {}), ...(deletedIds.length ? { deletedIds } : {}), ...line };
}

function singleLine(text: string) {
  const line = text.replace(/[\r\n]+/g, ' ').slice(0, MAX_HAPPINESS_CHARS);
  return line.trim() ? line : '';
}

function updatedLine(prior: Happiness | undefined, text: string, now: string): Happiness {
  // Keep successive local edits ordered even with a coarse or corrected clock.
  const updatedAt = prior && Date.parse(prior.updatedAt) >= Date.parse(now)
    ? new Date(Date.parse(prior.updatedAt) + 1).toISOString() : now;
  return { text, updatedAt };
}

export function writeHappiness(map: RewriteMap, date: string, value: string, now: string): RewriteMap {
  const day = map[date];
  const text = singleLine(value);
  if (!parsePlainDate(date) || text === (day?.happiness?.text ?? '')) return map;
  const happiness = updatedLine(day?.happiness, text, now);
  return { ...map, [date]: { ...(day ?? { date, deletedIds: [] }), happiness } };
}

export function rewriteStatus(day?: RewriteDay) {
  const entries = rewriteEntries(day);
  return entries.some(item => item.rewrite) ? 'done' : entries.length ? 'draft' : 'empty';
}

export function countRewrites(map: RewriteMap) {
  return Object.values(map).reduce((count, day) => count + rewriteEntries(day).length, 0);
}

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

export const GRATITUDE_QUESTIONS = [
  '수도꼭지 틀면 따뜻한 물 나오지?',
  '시키면 따끈한 밥이 문 앞까지 오지?',
  '오늘 누울 자리 있지?',
  '아픈 데 없이 걸어 다녔지?',
  '연락할 사람 한 명은 있지?',
  '오늘 웃은 순간 한 번은 있었지?',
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

const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id);

function parseEntry(date: string, item: unknown): RewriteEntry | null {
  if (!record(item)) return null;
  const main = version(item);
  if (!main) return null;
  const createdAt = typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
    ? item.createdAt : new Date(0).toISOString();
  const updatedAt = typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
    ? item.updatedAt : createdAt;
  const entry = { date, ...main, createdAt, updatedAt, ...(validId(item.id) ? { id: item.id } : {}) };
  return Array.isArray(item.otherVersions) ? withVersions(entry, item.otherVersions) : entry;
}

export function parseRewriteDay(date: string, item: unknown): RewriteDay | null {
  // Every saved day passes here while the app opens. A Temporal date for each took most of the reading.
  if (!parseRecordDate(date) || !record(item)) return null;
  const deleted = Array.isArray(item.deletedIds) ? item.deletedIds.filter(validId) : [];
  const entries = new Map<string, RewriteEntry>();
  for (const value of [item, ...(Array.isArray(item.more) ? item.more : [])]) {
    const entry = parseEntry(date, value);
    if (!entry || (value !== item && !entry.id)) continue;
    const id = rewriteId(entry);
    const prior = entries.get(id);
    entries.set(id, prior ? appendRewriteVersions(prior, entry) : entry);
  }
  for (const id of deleted) entries.delete(id);
  const line = item.happiness;
  const happiness = record(line) && typeof line.text === 'string'
    && typeof line.updatedAt === 'string' && Number.isFinite(Date.parse(line.updatedAt))
    ? { text: singleLine(line.text), updatedAt: line.updatedAt } : undefined;
  return entries.size || deleted.length || happiness ? makeDay(date, [...entries.values()], deleted, happiness) : null;
}

export function parseRewriteMap(raw: string): RewriteMap {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  const result: RewriteMap = {};
  if (!record(data)) return result;
  for (const [date, item] of Object.entries(data)) {
    const entry = parseRewriteDay(date, item);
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

function byId(day?: RewriteDay) {
  return new Map(rewriteEntries(day).map(entry => [rewriteId(entry), entry]));
}

// An old build can edit the first entry but strips id, more and deletedIds.
// Recover its identity from the acknowledged row before comparing each entry.
function identifyFirst(day: RewriteDay, previous: RewriteDay | undefined, peer: RewriteDay): RewriteDay {
  if (!('original' in day) || day.id || day.more || day.deletedIds) return day;
  if (previous && 'original' in previous && previous.id && previous.createdAt === day.createdAt) {
    return { ...day, id: previous.id };
  }
  if ('original' in peer && peer.id && peer.createdAt === day.createdAt && peer.original === day.original
    && !peer.deletedIds?.includes('legacy')) return { ...day, id: peer.id };
  return day;
}

function writingOrder(a: RewriteEntry, b: RewriteEntry) {
  if (!a.id || !b.id) return Number(!!a.id) - Number(!!b.id);
  return Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function mergeHappiness(a?: Happiness, b?: Happiness, base?: Happiness) {
  // A legacy writer can omit the field on either or both replicas.
  a ??= base;
  b ??= base;
  if (!a || !b) return a ?? b;
  const delta = Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
  if (delta) return delta > 0 ? a : b;
  // At the same instant prefer an edit over an unchanged replica, then
  // break concurrent ties consistently (including a clear).
  if (a.updatedAt === base?.updatedAt && a.text === base.text) return b;
  if (b.updatedAt === base?.updatedAt && b.text === base.text) return a;
  if (a.text === b.text) return a.updatedAt <= b.updatedAt ? a : b;
  return a.text <= b.text ? a : b;
}

/** Only explicit tombstones remove siblings. Even an unchanged local row may
 * contain entries and deletions stripped by an older writer. An entry written on
 * where the deletion was not known yet stays, as a diary day does. */
export function mergeRewriteDays(local: RewriteDay, remote: RewriteDay, base?: RewriteDay): RewriteDay {
  const here = byId(identifyFirst(local, base, remote));
  const there = byId(identifyFirst(remote, base, local));
  const prior = byId(base && identifyFirst(base, undefined, 'original' in local && local.id ? local : remote));
  const deleted = new Set([...(base?.deletedIds ?? []), ...(local.deletedIds ?? []), ...(remote.deletedIds ?? [])]);
  const entries: RewriteEntry[] = [];
  for (const id of deleted) {
    const before = prior.get(id);
    for (const side of [here, there]) {
      const entry = side.get(id);
      if (!before || !entry || sameVersion(entry, before)) continue;
      const kept = liveId(id, [...deleted]), other = side.get(kept);
      side.set(kept, other ? mergeRewriteEntries(other, { ...entry, id: kept }) : { ...entry, id: kept });
    }
  }
  for (const id of new Set([...here.keys(), ...there.keys(), ...prior.keys()])) {
    if (deleted.has(id)) continue;
    const a = here.get(id), b = there.get(id), before = prior.get(id);
    if (!a || !b) {
      entries.push((a ?? b ?? before)!);
    } else if (before && sameVersion(a, before)) {
      entries.push(withVersions(b, [...(b.otherVersions ?? []), ...(a.otherVersions ?? [])]));
    } else if (before && sameVersion(b, before)) {
      entries.push(withVersions(a, [...(a.otherVersions ?? []), ...(b.otherVersions ?? [])]));
    } else {
      entries.push(mergeRewriteEntries(a, b));
    }
  }
  return makeDay(local.date, entries.sort(writingOrder), [...deleted],
    mergeHappiness(local.happiness, remote.happiness, base?.happiness));
}

/** Explicit file restores are additive. Restore a deleted entry under a fresh,
 * repeatable identity so its old tombstone still wins against stale devices. */
export function importRewriteDay(local: RewriteDay, incoming: RewriteDay): RewriteDay {
  const entries = byId(local);
  const deleted = new Set(local.deletedIds);
  for (const item of rewriteEntries(incoming)) {
    const id = liveId(rewriteId(item), [...deleted]);
    const existing = entries.get(id);
    entries.set(id, existing ? appendRewriteVersions(existing, item) : id === rewriteId(item) ? item : { ...item, id });
  }
  for (const id of incoming.deletedIds ?? []) if (!entries.has(id)) deleted.add(id);
  let happiness = local.happiness ?? incoming.happiness;
  if (local.happiness?.text === '' && incoming.happiness?.text) {
    happiness = updatedLine(local.happiness, incoming.happiness.text, new Date().toISOString());
  }
  return makeDay(local.date, [...entries.values()].sort(writingOrder), [...deleted], happiness);
}

export function mergeRewriteMaps(stored: RewriteMap, current: RewriteMap): RewriteMap {
  const result = { ...stored };
  for (const [date, day] of Object.entries(current)) {
    result[date] = stored[date] ? mergeRewriteDays(day, stored[date]) : day;
  }
  return result;
}

function putEntry(map: RewriteMap, entry: RewriteEntry): RewriteMap {
  const day = map[entry.date];
  const entries = byId(day);
  entries.set(rewriteId(entry), entry);
  return { ...map, [entry.date]: makeDay(entry.date, [...entries.values()], day?.deletedIds, day?.happiness) };
}

export function writeRewrite(
  map: RewriteMap, date: string, action: RewriteAction, text: string, now: string,
  // The version on which typing began, before an incoming sync or restore.
  base: RewriteEntry | null = rewriteEntries(map[date])[0] ?? null,
  id = base ? rewriteId(base) : 'legacy',
): RewriteMap {
  if (!parsePlainDate(date) || text.length > MAX_DIARY_CHARS || (base && base.date !== date)) return map;
  if (base && id !== rewriteId(base)) return map;
  if (map[date]?.deletedIds?.includes(id)) {
    // Deleted on another device while this was being typed. The text stays, as an entry of its own.
    if (!base || !text.trim()) return map;
    id = liveId(id, map[date].deletedIds);
  }
  const prior = byId(map[date]).get(id);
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
      if (!other) return deleteRewrite(map, date, id);
      const { draft: _draft, ...main } = prior;
      const entry = { ...main, ...other, updatedAt: now };
      return putEntry(map, withVersions(entry, rest));
    }
  }
  const next = version({
    original: action === 'cover' ? text : original,
    rewrite: action === 'save' ? text : rewrite,
    draft: action === 'draft' ? text : undefined,
  });
  if (!next) return map;
  if (base && sameVersion(base, next)) return map;
  const entry: RewriteEntry = { date, ...next, createdAt: base?.createdAt ?? now, updatedAt: now,
    ...(id === 'legacy' ? {} : { id }) };
  const conflict = prior && (!base || !sameVersion(prior, base));
  const others = conflict ? base?.otherVersions : prior?.otherVersions;
  const result = others ? withVersions(entry, others) : entry;
  return putEntry(map, conflict ? mergeRewriteEntries(result, prior) : result);
}

/** Swap, don't discard, when resolving an offline conflict. */
export function selectRewriteVersion(map: RewriteMap, date: string, index: number, now: string,
  id = rewriteEntries(map[date])[0]?.id ?? 'legacy'): RewriteMap {
  const prior = byId(map[date]).get(id);
  const others = prior?.otherVersions;
  const other = others?.[index];
  if (!prior || !others || !other) return map;
  const { draft: _draft, ...main } = prior;
  return putEntry(map, withVersions({ ...main, ...other, updatedAt: now }, [prior, ...others]));
}

export function deleteRewrite(map: RewriteMap, date: string, id?: string, now = new Date().toISOString()): RewriteMap {
  const day = map[date];
  const entries = rewriteEntries(day);
  const removed = entries.filter(item => id === undefined || rewriteId(item) === id);
  const clearLine = id === undefined && day?.happiness?.text;
  if (!removed.length && !clearLine) return map;
  const kept = entries.filter(item => id && rewriteId(item) !== id);
  const happiness = clearLine ? updatedLine(day.happiness, '', now) : day.happiness;
  return { ...map, [date]: makeDay(date, kept, [...(day.deletedIds ?? []), ...removed.map(rewriteId)], happiness) };
}

/** Deliberately narrow output for history and search. Never fall back to the original or a draft. */
export function savedRewrites(map: RewriteMap, query = '') {
  const needle = query.trim().toLowerCase();
  return Object.keys(map).sort().reverse().flatMap(date =>
    rewriteEntries(map[date]).reverse().flatMap(({ rewrite: text, id }) =>
      text && (!needle || date.includes(needle) || text.toLowerCase().includes(needle))
        ? [{ date, content: text, ...(id ? { id } : {}) }] : []));
}

/** A rolling week ending on the app's logical today, independent of which day is open. */
export function rewriteWeek(map: RewriteMap, today: Temporal.PlainDate) {
  return Array.from({ length: 7 }, (_, i) => {
    const date = today.subtract({ days: 6 - i });
    const key = date.toString();
    const entries = rewriteEntries(map[key]);
    const count = entries.filter(item => item.rewrite).length;
    return { date, key, count, done: count > 0, pending: !count && entries.length > 0 };
  });
}
