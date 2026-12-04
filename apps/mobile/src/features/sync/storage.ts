import { recordDisk } from './disk.ts';

import { diaryKey, domainOf, type Json, mergeRecord, pack, recordKeys, same, unpack } from './records.ts';

interface Row { record_key: string; revision: number; payload: Json }
interface Change { key: string; revision: number; value: Json }
interface Replica {
  id: string;
  base: Map<string, Row>;
  raw: Map<string, string | null>;
  records: Record<string, Json>;
  changed: Set<string>;
  pendingDisk: Set<string>;
}

const allowed = new Set(recordKeys);
const ownerKey = 'account-sync/mirror-owner';
const basePrefix = (id: string) => 'account-sync/base/' + id + '/';
const shadow = (id: string, key: string) => 'account-sync/local/' + id + '/' + key;
const listeners = new Map<string, Set<(raw: string | null) => void>>();
const edits = new Set<() => void>();
let replica: Replica | undefined;
let queued: Promise<unknown> = Promise.resolve();
function ordered<T>(op: () => Promise<T>): Promise<T> {
  const next = queued.then(op);
  queued = next.catch(() => {});
  return next;
}

export function onRecordChange(key: string, fn: (raw: string | null) => void) {
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set);
  set.add(fn);
  return () => { set.delete(fn); };
}
export function onRecordEdit(fn: () => void) {
  edits.add(fn);
  return () => { edits.delete(fn); };
}

export function acceptRecordRestore(key: string, raw: string) { publish(key, raw); }

function publish(key: string, raw: string | null) {
  for (const fn of listeners.get(key) ?? []) {
    try { fn(raw); } catch { /* A legacy row may be unreadable by this feature. Keep its original on disk. */ }
  }
}

function remember(r: Replica, key: string, raw: string | null) {
  r.raw.set(key, raw);
  r.changed.add(key);
}

function write(key: string, raw: string | null) {
  const r = replica;
  if (r && allowed.has(key)) {
    remember(r, key, raw);
    r.pendingDisk.add(key);
    edits.forEach(fn => fn());
  }
  const persisted = ordered(() => raw === null ? recordDisk.removeItem(key) : recordDisk.setItem(key, raw));
  return persisted.then(() => {
    if (r?.raw.get(key) === raw) r.pendingDisk.delete(key);
  });
}

export const recordStorage = {
  getItem: (key: string) => ordered(() => recordDisk.getItem(key)),
  setItem: (key: string, raw: string) => write(key, raw),
  removeItem: (key: string) => write(key, null),
};

// Back up an outgoing account's local-only changes before clearing the shared legacy keys.
export async function detachRecords(previous: string | null) {
  replica = undefined;
  await ordered(async () => {
    const marker = await recordDisk.getItem(ownerKey);
    const outgoing = marker ?? previous;
    if (outgoing) {
      const pairs = await recordDisk.multiGet(recordKeys);
      const backup: [string,string][] = pairs.map(([k,v]) => [shadow(outgoing,k),JSON.stringify(v)]);
      await recordDisk.multiSet([...backup, [ownerKey, '']]);
    } else {
      await recordDisk.setItem(ownerKey, '');
    }
    await recordDisk.multiRemove(recordKeys);
    recordKeys.forEach(key => publish(key, null));
  });
}

export async function bindRecords(id: string, previous: string | null) {
  if (replica?.id === id) return;
  await ordered(async () => {
    const raw = new Map(await recordDisk.multiGet(recordKeys));
    const marker = await recordDisk.getItem(ownerKey);
    if ((marker ?? previous) !== id) {
      raw.clear();
      recordKeys.forEach(k => raw.set(k, null));
      const saved = await recordDisk.multiGet(recordKeys.map(k => shadow(id, k)));
      for (const [i, [, data]] of saved.entries()) {
        if (data !== null) {
          try {
            const parsed: unknown = JSON.parse(data);
            if (typeof parsed === 'string' || parsed === null) raw.set(recordKeys[i], parsed);
          } catch {
            console.warn(`[recordStorage] Ignoring corrupt shadow entry for ${recordKeys[i]}`);
          }
        }
      }
      const restored: [string, string][] = [];
      raw.forEach((v,k) => { if (v !== null) restored.push([k,v]); });
      const absent = recordKeys.filter(k => raw.get(k) === null);
      if (absent.length) await recordDisk.multiRemove(absent);
      await recordDisk.multiSet([...restored,[ownerKey,id]]);
      await recordDisk.multiRemove(recordKeys.map(k => shadow(id,k)));
    }
    const prefix = basePrefix(id);
    const keys = (await recordDisk.getAllKeys()).filter(k => k.startsWith(prefix));
    const base = new Map<string, Row>();
    for (const [storageKey, value] of await recordDisk.multiGet(keys)) {
      if (value) {
        try {
          const row = JSON.parse(value) as Partial<Row> | null;
          if (row && typeof row.record_key === 'string' && typeof row.revision === 'number') {
            base.set(row.record_key, row as Row);
          }
        } catch {
          console.warn(`[recordStorage] Ignoring corrupt base row for ${storageKey}`);
        }
      }
    }
    if (marker === null && previous === id) await recordDisk.setItem(ownerKey,id);
    replica = { id, raw, base, records: {}, changed: new Set(recordKeys), pendingDisk: new Set() };
    raw.forEach((value, key) => publish(key, value));
  });
}

const widgetRecordKeys = ['dayframe-focus-session-mod', 'dayframe-focus-rest-v1'] as const;

// A home-screen widget can run in a second JS runtime while the app sleeps.
export async function reloadWidgetRecord(id: string) {
  const r = replica;
  if (!r || r.id !== id) return;
  for (const key of widgetRecordKeys) {
    if (replica !== r) return;
    const before = r.raw.get(key);
    const raw = await recordStorage.getItem(key);
    if (replica === r && r.raw.get(key) === before && raw !== before) {
      remember(r, key, raw);
      publish(key, raw);
    }
  }
}

function refreshRecords(r: Replica) {
  for (const key of r.changed) {
    const entries = unpack(key, r.raw.get(key) ?? null);
    for (const k of Object.keys(r.records)) if (domainOf(k) === key) delete r.records[k];
    Object.assign(r.records, entries);
    r.changed.delete(key);
  }
}

type Exchange = (known: Record<string, number>, changes: Change[]) => Promise<Row[]>;

// Only a single exchange per mounted account runs at once. Re-read edited domains after the
// request, so typing during a download is merged against the version actually on the screen.
export async function exchangeRecords(id: string, exchange: Exchange): Promise<boolean> {
  const r = replica;
  if (!r || r.id !== id) throw new Error('Account storage is not ready');
  await queued;
  // Retry a local I/O failure before acknowledging that version to the server.
  if (r.pendingDisk.size) {
    const pending = [...r.pendingDisk].map(key => [key,r.raw.get(key) ?? null] as const);
    await ordered(async () => {
      for (const [key,raw] of pending) {
        if (r.raw.get(key) !== raw) continue;
        if (raw === null) await recordDisk.removeItem(key);
        else await recordDisk.setItem(key,raw);
        if (r.raw.get(key) === raw) r.pendingDisk.delete(key);
      }
    });
  }
  if (r !== replica) return false;
  refreshRecords(r);
  const changes: Change[] = [];
  for (const key of new Set([...Object.keys(r.records), ...r.base.keys()])) {
    const row = r.base.get(key);
    const value = r.records[key] ?? null;
    if (allowed.has(domainOf(key)) && !same(value, row?.payload ?? null)) {
      changes.push({ key, revision: row?.revision ?? 0, value });
      if (changes.length === 24) break;
    }
  }
  const known = Object.fromEntries([...r.base].map(([k,v]) => [k,v.revision]));
  const rows = await exchange(known, changes);
  if (replica !== r || !rows.length) return false;
  refreshRecords(r);
  const nextRecords = { ...r.records };
  const touched = new Set<string>();
  const sent = new Map(changes.map(c => [c.key,c]));
  for (const row of rows) {
    const key = row.record_key;
    const domain = domainOf(key);
    if (!allowed.has(domain) || (domain === diaryKey && key === domain)) continue;
    const current = nextRecords[key] ?? null;
    const submitted = sent.get(key);
    const base = submitted && same(submitted.value,row.payload) ? row.payload : (r.base.get(key)?.payload ?? null);
    const merged = mergeRecord(key, base, current, row.payload);
    if (!same(merged,current)) {
      nextRecords[key] = merged;
      touched.add(domain);
    }
  }
  // Queue all disk writes before publishing, so an edit triggered by a subscriber is always later.
  const updates = [...touched].map(k => [k, pack(k,nextRecords)] as const);
  const persisted = ordered(async () => {
    const pairs: [string,string][] = [];
    const removes: string[] = [];
    for (const [key,raw] of updates) {
      if (raw === null) removes.push(key);
      else pairs.push([key,raw]);
    }
    if (removes.length) await recordDisk.multiRemove(removes);
    if (pairs.length) await recordDisk.multiSet(pairs);
    await recordDisk.multiSet(rows.map(row => [basePrefix(id) + row.record_key, JSON.stringify(row)]));
  });
  r.records = nextRecords;
  for (const [key,raw] of updates) {
    r.raw.set(key,raw);
    r.pendingDisk.add(key);
    publish(key,raw);
  }
  await persisted;
  for (const [key,raw] of updates) if (r.raw.get(key) === raw) r.pendingDisk.delete(key);
  for (const row of rows) r.base.set(row.record_key,row);
  return true;
}
