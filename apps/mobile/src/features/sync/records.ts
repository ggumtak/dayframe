import { parseHiddenBuiltins, withFreeLabels } from '../../../../../packages/shared/dayTypes.ts';
import { feedbackDomain, mergeFeedback, parseFeedback } from '../../../../../packages/shared/scheduleFeedback.ts';
import { activeResolutionKey, parseSelection } from '../insights/model.ts';
import { mergeRewriteDays, parseRewriteDay } from '../diary/rewrite.ts';
import { memoCopies, mergeWeeklyMemo, parseWeeklyMemo } from '../diary/weeklyMemo.ts';
import { keepBothTexts } from './bothTexts.ts';

// Data written by a person or produced by using Dayframe. The existing API owns tasks,
// habits and sessions, and preferences use their existing account synchronization.
export const diaryKey = 'dayframe-diary-entries-v1';
export const rewriteKey = 'dayframe-diary-rewrites-v1';
export const mistakeMemoKey = 'dayframe-mistake-memo-v1';
export const weeklyMemoKey = 'dayframe-mistake-weekly-memos-v1';
export const legacyMemoCopiesKey = 'dayframe-mistake-memo-copies-v1';
export const askChatKey = 'dayframe-ask-chat-v1';
export const taskAppsKey = 'dayframe-task-apps-v1';
export const taskPomosKey = 'dayframe-task-pomodoro-v1';
export const recordKeys = [
  diaryKey, rewriteKey, mistakeMemoKey, weeklyMemoKey, legacyMemoCopiesKey, askChatKey, 'dayframe-mistake-notes-v1', 'dayframe-habit-meta-v1',
  'dayframe-project-meta-v1', 'dayframe-checklist-templates', 'dayframe-reminder-overrides',
  'dayframe-recent-searches-v1', 'dayframe-ai-review-v1', 'dayframe-saved-filters-v1',
  'dayframe-dismissed-completions-v1', 'dayframe-daily-focus-v1', 'dayframe-today-folded', 'dayframe-today-order-v1',
  'dayframe-focus-guard-v1', 'dayframe-focus-meta-v1', 'dayframe-focus-session-mod', 'dayframe-focus-rest-v1',
  'dayframe-onboarding-dismissed-v1', 'dayframe-last-tab-v1', 'dayframe-habit-order-v1', 'dayframe-task-links-v1',
  'dayframe-day-type-v1', 'dayframe-routine-apps-v1', 'dayframe-insights-v1', activeResolutionKey, 'dayframe-break-ideas-v1',
  'dayframe-routine-durations-v1', 'dayframe-pomodoro-rotations-v1', 'dayframe-pomodoro-progress-v1',
  taskAppsKey, taskPomosKey, feedbackDomain,
];
/**
 * Rows of the retired quest (RPG) feature. Never synced or backed up again; their local copies (and the parts and
 * per-account shadows of the synced one) are removed once at start-up. The server's own row is simply ignored.
 */
export const retiredRecordKeys: readonly string[] = ['dayframe-rpg-state-v1', 'dayframe-rpg-state-v2'];

/** A local storage key that only holds retired data: the row itself, its chunked parts or another account's shadow. */
export function isRetiredStorageKey(key: string): boolean {
  return retiredRecordKeys.some((retired) =>
    key === retired || key.startsWith('record-parts/' + retired + '/') || (key.startsWith('account-sync/local/') && key.endsWith('/' + retired)));
}
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };
const obj = (x: Json | undefined): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const plain = new Set(['dayframe-last-tab-v1', 'dayframe-onboarding-dismissed-v1']);
export const isDailyRecord = (key: string) => key === diaryKey || key === rewriteKey || key === weeklyMemoKey
  || key === feedbackDomain;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BUILTIN_DAY_KINDS = new Set(['work', 'rest']);
export function domainOf(key: string): string {
  const slash = key.indexOf('/');
  if (slash === -1) return key;
  const domain = key.slice(0, slash);
  return isDailyRecord(domain) && ISO_DATE_RE.test(key.slice(slash + 1)) ? domain : key;
}

export function unpack(key: string, raw: string | null): Record<string, Json> {
  return readRecords(key, raw) ?? {};
}

/** What is stored under a key is broken or incomplete. It must not pass for an empty record. */
export class DamagedRecord extends Error {}

/** Like `unpack`, but `undefined` when the stored text can't be read, which is not the same as a cleared record. */
export function readRecords(key: string, raw: string | null, keepDamagedDays = false): Record<string, Json> | undefined {
  if (raw === null) return {};
  if (plain.has(key)) return { [key]: raw };
  let value: Json;
  try {
    value = JSON.parse(raw) as Json;
  } catch {
    console.warn(`[records] Ignoring corrupt JSON for ${key}`);
    return undefined;
  }
  if (key === mistakeMemoKey && typeof value !== 'string') return {};
  if (key === legacyMemoCopiesKey) return Array.isArray(value) ? { [key]: memoCopies(value) } : {};
  if (!isDailyRecord(key)) return { [key]: value };
  if (!obj(value)) {
    console.warn(`[records] Ignoring non-object diary payload for ${key}`);
    return undefined;
  }
  if (key === weeklyMemoKey || key === feedbackDomain) {
    const parse = key === weeklyMemoKey ? parseWeeklyMemo : parseFeedback;
    return Object.fromEntries(Object.entries(value).flatMap(([date, item]) => {
      const entry = parse(date, item);
      if (entry) return [[key + '/' + date, entry]];
      // The mirror needs the original for recovery. An invalid calendar key is still ignored.
      return keepDamagedDays && item != null && parse(date, { content: '' }) ? [[key + '/' + date, item]] : [];
    }));
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([date]) => ISO_DATE_RE.test(date))
      .map(([date, entry]) => [key + '/' + date, entry]),
  );
}

/** A stored diary day that is not a diary entry. Kept as it is, never sent, never taken for a deletion. */
export function brokenDay(key: string, value: Json | undefined) {
  if (value == null) return false;
  if (key.startsWith(rewriteKey + '/')) return !parseRewriteDay(key.slice(rewriteKey.length + 1), value);
  return isDailyRecord(domainOf(key)) && !(obj(value) && typeof value.content === 'string');
}

export function pack(key: string, records: Record<string, Json>): string | null {
  if (isDailyRecord(key)) {
    const dayPrefix = key + '/';
    return JSON.stringify(Object.fromEntries(Object.entries(records).filter(([k,v]) => k.startsWith(dayPrefix) && v !== null)
      .map(([k,v]) => [k.slice(dayPrefix.length),v])));
  }
  const v = records[key];
  return v == null ? null : plain.has(key) ? String(v) : JSON.stringify(v);
}

export function same(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v,i) => same(v,b[i]));
  if (!obj(a) || !obj(b)) return false;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => Object.hasOwn(b,k) && same(a[k],b[k]));
}

// Compare against the last acknowledged contents, so an unchanged, offline device cannot undo a deletion.
function mergeValue(base: Json | undefined, local: Json | undefined, remote: Json | undefined): Json | undefined {
  if (same(local,remote) || same(remote,base)) return local;
  if (same(local,base)) return remote;
  if (local === undefined || remote === undefined) return local ?? remote; // concurrent edit vs delete
  if (obj(local) && obj(remote)) {
    const pairs = Object.keys({...remote,...local}).map(k => [k, mergeValue(obj(base) ? base[k] : undefined,local[k],remote[k])] as const);
    return Object.fromEntries(pairs.filter((p): p is readonly [string,Json] => p[1] !== undefined));
  }
  if (Array.isArray(local) && Array.isArray(remote)) {
    const identity = (x: Json) => obj(x) ? x.id ?? x.token : typeof x === 'object' ? undefined : x;
    const all = [...local,...remote,...(Array.isArray(base) ? base : [])];
    if (all.every(v => typeof identity(v) === 'string' || typeof identity(v) === 'number')) {
      const asMap = (values: Json[]) => new Map(values.map(v => [identity(v),v]));
      const b = asMap(Array.isArray(base) ? base : []), l = asMap(local), r = asMap(remote);
      const result: Json[] = [];
      for (const id of new Set([...l.keys(),...r.keys()])) {
        const value = mergeValue(b.get(id),l.get(id),r.get(id));
        if (value !== undefined) result.push(value);
      }
      return result;
    }
  }
  return local;
}

function reviewTimestamp(value: Obj): string | null {
  if (typeof value.createdAt === 'string' && value.createdAt.trim()) return value.createdAt;
  if (typeof value.generatedAt === 'string' && value.generatedAt.trim()) return value.generatedAt;
  return null;
}

/**
 * Legacy builds (before custom day kinds) omit the `custom` key completely and strip custom ids from `kinds`/`week`
 * plus `hiddenBuiltins` whenever `recordAutoFreezes` writes `dayframe-day-type-v1`. Detect a legacy payload via
 * missing `custom` and preserve custom categories, hiddenBuiltins, and custom date/weekday assignments from the
 * modern side so an outdated phone can never wipe another device's custom day kinds.
 */
function mergeDayTypeRecord(base: Json, local: Obj, remote: Obj): Obj {
  const merged = joinDayTypeRecords(base, local, remote);
  const custom = merged.custom;
  const named = (item: Json): item is Obj & { id: string; label: string } => obj(item) && typeof item.id === 'string' && typeof item.label === 'string';
  if (!Array.isArray(custom) || !custom.every(named)) return merged;
  return { ...merged, custom: withFreeLabels(custom, parseHiddenBuiltins(merged.hiddenBuiltins)) };
}

function joinDayTypeRecords(base: Json, local: Obj, remote: Obj): Obj {
  const localModern = Object.hasOwn(local, 'custom');
  const remoteModern = Object.hasOwn(remote, 'custom');
  if (localModern && !remoteModern) {
    const restoredRemote: Obj = { ...remote, custom: local.custom };
    if (Object.hasOwn(local, 'hiddenBuiltins')) restoredRemote.hiddenBuiltins = local.hiddenBuiltins;
    if (obj(local.kinds)) {
      const mergedKinds: Obj = obj(remote.kinds) ? { ...remote.kinds } : {};
      for (const [date, kind] of Object.entries(local.kinds)) {
        if (typeof kind === 'string' && !BUILTIN_DAY_KINDS.has(kind) && !Object.hasOwn(mergedKinds, date)) {
          mergedKinds[date] = kind;
        }
      }
      restoredRemote.kinds = mergedKinds;
    }
    if (obj(local.week)) {
      const mergedWeek: Obj = obj(remote.week) ? { ...remote.week } : {};
      for (const [day, kind] of Object.entries(local.week)) {
        if (typeof kind === 'string' && !BUILTIN_DAY_KINDS.has(kind) && !Object.hasOwn(mergedWeek, day)) {
          mergedWeek[day] = kind;
        }
      }
      restoredRemote.week = mergedWeek;
    }
    return (mergeValue(base ?? undefined, local, restoredRemote) ?? local) as Obj;
  }
  if (!localModern && remoteModern) {
    const upgradedLocal: Obj = { ...local, custom: remote.custom };
    if (Object.hasOwn(remote, 'hiddenBuiltins')) upgradedLocal.hiddenBuiltins = remote.hiddenBuiltins;
    if (obj(remote.kinds)) {
      const mergedKinds: Obj = obj(local.kinds) ? { ...local.kinds } : {};
      for (const [date, kind] of Object.entries(remote.kinds)) {
        if (typeof kind === 'string' && !BUILTIN_DAY_KINDS.has(kind) && !Object.hasOwn(mergedKinds, date)) {
          mergedKinds[date] = kind;
        }
      }
      upgradedLocal.kinds = mergedKinds;
    }
    if (obj(remote.week)) {
      const mergedWeek: Obj = obj(local.week) ? { ...local.week } : {};
      for (const [day, kind] of Object.entries(remote.week)) {
        if (typeof kind === 'string' && !BUILTIN_DAY_KINDS.has(kind) && !Object.hasOwn(mergedWeek, day)) {
          mergedWeek[day] = kind;
        }
      }
      upgradedLocal.week = mergedWeek;
    }
    return (mergeValue(base ?? undefined, upgradedLocal, remote) ?? remote) as Obj;
  }
  return (mergeValue(base ?? undefined, local, remote) ?? local) as Obj;
}

function mergePomodoroProgress(base: Json, local: Obj, remote: Obj): Obj {
  const localDate = typeof local.date === 'string' ? local.date : '';
  const remoteDate = typeof remote.date === 'string' ? remote.date : '';
  if (localDate && remoteDate && localDate !== remoteDate) {
    return localDate > remoteDate ? local : remote;
  }
  if (remoteDate && !localDate) return remote;
  if (localDate && !remoteDate) return local;
  return (mergeValue(base ?? undefined, local, remote) ?? local) as Obj;
}

export function mergeRecord(key: string, base: Json, local: Json, remote: Json): Json {
  if (key === activeResolutionKey) {
    // The id and timestamp travel together. A clear is a dated choice too.
    const here = parseSelection(local), there = parseSelection(remote);
    if (!here || !there) return here ?? there;
    if (here.at !== there.at) return here.at > there.at ? here : there;
    // Deterministic even for simultaneous writes. A clear wins a tie.
    if (here.id === null || there.id === null) return here.id === null ? here : there;
    return here.id > there.id ? here : there;
  }
  if (key.startsWith(weeklyMemoKey + '/')) {
    const week = key.slice(weeklyMemoKey.length + 1);
    const here = parseWeeklyMemo(week, local);
    const there = parseWeeklyMemo(week, remote);
    const prior = parseWeeklyMemo(week, base);
    if (!here || !there) return here ?? there ?? prior;
    // Adopt the server's copy order after a merge, so replicas cannot trade reorders forever.
    if (same(here, prior)) return mergeWeeklyMemo(there, here, prior);
    return mergeWeeklyMemo(here, there, prior);
  }
  if (domainOf(key) === feedbackDomain) {
    const date = key.slice(feedbackDomain.length + 1);
    const here = parseFeedback(date, local), there = parseFeedback(date, remote), prior = parseFeedback(date, base);
    // Clearing writes empty content. A missing row is never a deletion.
    if (!here || !there) return here ?? there ?? prior;
    // As with the weekly memo, adopt the server's copy order when nothing changed here.
    return same(here, prior) ? mergeFeedback(there, here, prior) : mergeFeedback(here, there, prior);
  }
  if (key === legacyMemoCopiesKey) {
    const copies = memoCopies(remote, local, base);
    return copies.length ? copies : null;
  }
  if (key === mistakeMemoKey) {
    // Only old clients edit this string. The exchange archives any displaced value separately.
    return typeof remote === 'string' ? remote : typeof local === 'string' ? local : null;
  }
  if ((key === taskAppsKey || key === taskPomosKey) && obj(local) && obj(remote)) {
    // One choice per task: the package and its name, or the lengths of a 뽀모도로, travel together.
    const here = local, there = remote, prior = obj(base) ? base : {};
    return Object.fromEntries(Object.keys({ ...there, ...here }).flatMap((id) => {
      const link = same(here[id], prior[id]) ? there[id] : same(there[id], prior[id]) ? here[id] : here[id] ?? there[id];
      return link === undefined ? [] : [[id, link]];
    }));
  }
  if (key === 'dayframe-reminder-overrides' && obj(local) && obj(remote)) {
    // Old clients only write tasks and habits. Only an explicit null turns off the diary cue.
    if (Object.hasOwn(local, 'rewriteTime') && !Object.hasOwn(remote, 'rewriteTime')) {
      remote = { ...remote, rewriteTime: local.rewriteTime };
    } else if (Object.hasOwn(remote, 'rewriteTime') && !Object.hasOwn(local, 'rewriteTime')) {
      local = { ...local, rewriteTime: remote.rewriteTime };
    }
  }
  if (key.startsWith(rewriteKey + '/')) {
    const date = key.slice(rewriteKey.length + 1);
    const prior = parseRewriteDay(date, base);
    // Only legacy clients erase a whole row. They cannot confirm deletion of
    // entries or a happiness line they never saw, or retire tombstones.
    if (!prior?.happiness && (local === null || remote === null)) {
      if (obj(base) && (Array.isArray(base.more) || Array.isArray(base.deletedIds))) {
        return local ?? remote ?? base;
      }
      if (same(local, base)) return remote;
      if (same(remote, base)) return local;
      return local ?? remote;
    }
    // Older parsers can also drop a line-only day from the map entirely.
    const fallback = prior?.happiness ? prior : null;
    const here = parseRewriteDay(date, local) ?? fallback;
    const there = parseRewriteDay(date, remote) ?? fallback;
    if (!here || !there) return here ? local : there ? remote : base;
    const merged = mergeRewriteDays(here, there, prior ?? undefined);
    // Keep unmodified legacy rows byte-for-byte, including missing timestamps.
    if (there !== fallback && same(merged, there)) return remote;
    if (here !== fallback && same(merged, here)) return local;
    return merged;
  }
  if (key === 'dayframe-day-type-v1' && obj(local) && obj(remote)) {
    // Check legacy overwrite protection BEFORE the `same(local, base)` shortcut, because a legacy device
    // may have stripped `custom`/`hiddenBuiltins` from a record that this device hasn't touched since last sync.
    if (Object.hasOwn(local, 'custom') !== Object.hasOwn(remote, 'custom')) {
      return mergeDayTypeRecord(base, local, remote);
    }
  }
  if (same(local,remote) || same(remote,base)) return local;
  if (same(local,base)) return remote;
  if (local === null || remote === null) return local ?? remote;
  if (key === 'dayframe-day-type-v1' && obj(local) && obj(remote)) {
    return mergeDayTypeRecord(base, local, remote);
  }
  if (key === 'dayframe-pomodoro-progress-v1' && obj(local) && obj(remote)) {
    return mergePomodoroProgress(base, local, remote);
  }
  if (key.startsWith(diaryKey + '/') && obj(local) && obj(remote)) {
    const merged = mergeValue(base ?? undefined,local,remote) as Obj;
    const here = new Set(Array.isArray(local.otherTexts) ? local.otherTexts : []);
    const there = new Set(Array.isArray(remote.otherTexts) ? remote.otherTexts : []);
    const versions = new Set([...there, ...here]);
    // A copy both devices knew can be moved or dismissed on either one.
    if (obj(base) && Array.isArray(base.otherTexts)) {
      for (const text of base.otherTexts) if (!here.has(text) || !there.has(text)) versions.delete(text);
    }
    if (typeof remote.content !== 'string') merged.content = local.content;
    else if (local.content !== remote.content && (!obj(base) || (local.content !== base.content && remote.content !== base.content))) {
      versions.add(remote.content);
    }
    versions.delete(merged.content);
    if (versions.size) merged.otherTexts = [...versions];
    else delete merged.otherTexts;
    return merged;
  }
  if ((key === 'dayframe-daily-focus-v1' || key === 'dayframe-today-folded') && obj(local) && obj(remote)
    && typeof local.date === 'string' && typeof remote.date === 'string') {
    if (local.date !== remote.date) return local.date > remote.date ? local : remote;
    // Both phones started this date empty, even when a choice repeats yesterday's.
    if (obj(base) && base.date !== local.date) return mergeValue(undefined, local, remote) ?? local;
  }
  if (key === 'dayframe-ai-review-v1' && obj(local) && obj(remote)) {
    const localTs = reviewTimestamp(local);
    const remoteTs = reviewTimestamp(remote);
    if (remoteTs && !localTs) return remote;
    if (localTs && !remoteTs) return local;
    if (localTs && remoteTs) return remoteTs > localTs ? remote : local;
    return local;
  }
  if (key.startsWith('dayframe-focus-') && key !== 'dayframe-focus-meta-v1') return local;
  return keepBothTexts(key,base,local,remote,mergeValue(base ?? undefined,local,remote) ?? null);
}
