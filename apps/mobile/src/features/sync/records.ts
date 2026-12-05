// Data written by a person or produced by using Dayframe. The existing API owns tasks,
// habits and sessions, and preferences use their existing account synchronization.
export const diaryKey = 'dayframe-diary-entries-v1';
export const mistakeMemoKey = 'dayframe-mistake-memo-v1';
export const askChatKey = 'dayframe-ask-chat-v1';
export const recordKeys = [
  diaryKey, mistakeMemoKey, askChatKey, 'dayframe-mistake-notes-v1', 'dayframe-habit-meta-v1',
  'dayframe-project-meta-v1', 'dayframe-checklist-templates', 'dayframe-reminder-overrides',
  'dayframe-recent-searches-v1', 'dayframe-ai-review-v1', 'dayframe-saved-filters-v1',
  'dayframe-dismissed-completions-v1', 'dayframe-daily-focus-v1', 'dayframe-today-folded', 'dayframe-today-order-v1',
  'dayframe-focus-guard-v1', 'dayframe-focus-meta-v1', 'dayframe-focus-session-mod', 'dayframe-focus-rest-v1',
  'dayframe-onboarding-dismissed-v1', 'dayframe-last-tab-v1', 'dayframe-habit-order-v1', 'dayframe-task-links-v1',
  'dayframe-day-type-v1', 'dayframe-routine-apps-v1', 'dayframe-insights-v1', 'dayframe-break-ideas-v1',
  'dayframe-routine-durations-v1', 'dayframe-pomodoro-rotations-v1',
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
const dayPrefix = diaryKey + '/';
export const domainOf = (key: string) => key.startsWith(dayPrefix) ? diaryKey : key;

export function unpack(key: string, raw: string | null): Record<string, Json> {
  if (raw === null) return {};
  if (plain.has(key)) return { [key]: raw };
  let value: Json;
  try {
    value = JSON.parse(raw) as Json;
  } catch {
    console.warn(`[records] Ignoring corrupt JSON for ${key}`);
    return {};
  }
  if (key !== diaryKey) return { [key]: value };
  if (!obj(value)) {
    console.warn(`[records] Ignoring non-object diary payload for ${key}`);
    return {};
  }
  return Object.fromEntries(Object.entries(value).map(([date, entry]) => [dayPrefix + date, entry]));
}

export function pack(key: string, records: Record<string, Json>): string | null {
  if (key === diaryKey) {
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

export function mergeRecord(key: string, base: Json, local: Json, remote: Json): Json {
  if (same(local,remote) || same(remote,base)) return local;
  if (same(local,base)) return remote;
  if (local === null || remote === null) return local ?? remote;
  if (key.startsWith(dayPrefix) && obj(local) && obj(remote)) {
    const merged = mergeValue(base ?? undefined,local,remote) as Obj;
    const versions = new Set([...(Array.isArray(remote.otherTexts) ? remote.otherTexts : []),
      ...(Array.isArray(local.otherTexts) ? local.otherTexts : [])]);
    if (local.content !== remote.content && (!obj(base) || (local.content !== base.content && remote.content !== base.content))) {
      versions.add(remote.content);
    }
    versions.delete(merged.content);
    if (versions.size) merged.otherTexts = [...versions];
    else delete merged.otherTexts;
    return merged;
  }
  if ((key === 'dayframe-daily-focus-v1' || key === 'dayframe-today-folded') && obj(local) && obj(remote)
    && typeof local.date === 'string' && typeof remote.date === 'string' && local.date !== remote.date) {
    return local.date > remote.date ? local : remote;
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
  return mergeValue(base ?? undefined,local,remote) ?? null;
}
