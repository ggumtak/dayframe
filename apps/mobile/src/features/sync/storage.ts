import { bucketDiskKey, bucketRecord, type BucketState, loadBucket, receiveBucket } from '../bucket/state.ts';
import { memoCopies } from '../diary/weeklyMemo.ts';

import { isGrowthKey, readPage } from '../growth/model.ts';
import {
  type Book, type Change as GrowthChange, duringExchange, growthPrefix, loadBook, receivePages, writeBook,
} from '../growth/state.ts';

import { recordDisk } from './disk.ts';
import {
  domainOf, isDailyRecord, type Json, legacyMemoCopiesKey, mergeRecord, mistakeMemoKey,
  pack, recordKeys, rewriteKey, same, unpack, weeklyMemoKey,
} from './records.ts';

const CHANGE_BATCH = 24;
const PAGE_LIMIT = 48;

interface Row { record_key: string; revision: number; payload: Json }
interface Change { key: string; revision: number; value: Json }
interface Replica {
  id: string;
  bucket?: BucketState;
  growth?: Book;
  growthNeedsRead?: boolean;
  blockedGrowth?: Set<string>;
  growthSubmitted?: Map<string, GrowthChange>;
  growthErased?: boolean;
  base: Map<string, Row>;
  baseLoaded: boolean;
  baseLoadPromise?: Promise<void>;
  known: Record<string, number>;
  raw: Map<string, string | null>;
  records: Record<string, Json>;
  changed: Set<string>;
  dirtyDomains: Set<string>;
  dirtyRecords: Set<string>;
  pendingDisk: Set<string>;
}

const allowed = new Set(recordKeys);
const memoDomains = new Set([weeklyMemoKey, legacyMemoCopiesKey, mistakeMemoKey]);
const needsAppliedMarker = (key: string) => [rewriteKey, weeklyMemoKey, legacyMemoCopiesKey].includes(domainOf(key));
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
  r.dirtyDomains.add(key);
}

function write(key: string, raw: string | null) {
  const r = replica;
  if (r && allowed.has(key)) {
    const before = r.raw.get(key) ?? null;
    if (raw === before && !r.pendingDisk.has(key)) return Promise.resolve();
    remember(r, key, raw);
    r.pendingDisk.add(key);
    edits.forEach(fn => fn());
  }
  const persisted = ordered(() => raw === null ? recordDisk.removeItem(key) : recordDisk.setItem(key, raw));
  return persisted.then(() => {
    if (r?.raw.get(key) === raw) r.pendingDisk.delete(key);
  });
}

// Only apply a previewed account record if no local edit or incoming sync has changed it.
export async function restoreRecord(owner: string, key: string, expected: string | null, raw: string): Promise<void> {
  const r = replica;
  if (!r || r.id !== owner || !allowed.has(key) || (r.raw.get(key) ?? null) !== expected) {
    throw new Error('changed');
  }
  await write(key, raw);
  if (replica === r && r.raw.get(key) === raw) publish(key, raw);
}

export const recordStorage = {
  getItem: (key: string) => ordered(() => recordDisk.getItem(key)),
  setItem: (key: string, raw: string) => write(key, raw),
  removeItem: (key: string) => write(key, null),
};

// Bucket data already lives under the owner's key. Keep it out of the shared legacy
// mirror, but use the same disk queue, exchange, retry timer and account-change guard.
export function accessBucket(owner: string, change?: (before: BucketState) => BucketState): Promise<BucketState> {
  const r = replica;
  const synthetic = !r && process.env.EXPO_PUBLIC_SELF_CHECK === '1' && owner.startsWith('self-check-');
  function guard() {
    if (replica !== r || (!synthetic && r?.id !== owner)) throw new Error('Bucket account changed');
  }
  return ordered(async () => {
    guard();
    const before = r?.bucket ?? await loadBucket(owner, recordDisk);
    guard();
    const next = change ? change(before) : before;
    if (next !== before) {
      const key = bucketDiskKey(owner);
      await recordDisk.setItem(key, JSON.stringify(next));
      guard();
      if (r) r.bucket = next;
      publish(key, null);
      if (r) edits.forEach(fn => fn());
    } else if (r) r.bucket = before;
    return next;
  });
}

// As with the bucket, never put a private page in the shared dayframe-* mirror.
// Publish only a durable version, and never let a late editor write into another account.
export function growthSnapshot(owner: string) {
  const r = replica;
  return !owner || r?.id !== owner ? undefined : r.growthErased || r.blockedGrowth?.size ? null : r.growth;
}

// A re-read of a bad remote row must never make it writable in the interim.
export function retryGrowth(owner: string) {
  const r = replica;
  if (!owner || r?.id !== owner || r.growthErased) return;
  for (const key of r.blockedGrowth ?? []) delete r.known[key];
  edits.forEach(fn => fn());
}

async function persistGrowth(r: Replica, before: Book, after: Book, blocked?: Set<string>) {
  try {
    await writeBook(r.id, recordDisk, before, after, blocked);
  } catch (error) {
    // A failed reply doesn't prove the SQLite batch failed. Leave the editor
    // open but re-read the durable pages before any later edit or exchange.
    r.growthNeedsRead = true;
    throw error;
  }
}

export function accessGrowth(owner: string, change?: (current: Book) => Book): Promise<Book> {
  const r = replica;
  return ordered(async () => {
    if (!owner || !r || replica !== r || r.id !== owner || r.growthErased) throw new Error('Growth unavailable');
    if (!r.growth || r.growthNeedsRead) {
      const blocked = new Set<string>();
      const loaded = await loadBook(owner, recordDisk, blocked);
      if (replica !== r || r.growthErased) throw new Error('Growth account changed');
      for (const key of Object.keys(r.known)) if (isGrowthKey(key)) delete r.known[key];
      r.growth = loaded;
      r.growthNeedsRead = false;
      r.blockedGrowth = blocked;
      publish(growthPrefix(owner), null);
    }
    if (r.blockedGrowth?.size) throw new Error('Growth unavailable');
    const before = r.growth;
    const next = change ? duringExchange(before, change(before), r.growthSubmitted) : before;
    if (before !== next) {
      await persistGrowth(r, before, next);
      if (replica !== r || r.growthErased) throw new Error('Growth account changed');
      edits.forEach(fn => fn());
    }
    if (r.growth !== next) {
      r.growth = next;
      publish(growthPrefix(owner), null);
    }
    return next;
  });
}

// An explicit local erase is different from switching accounts, which must retain unsynced edits.
// Also remove any opaque copies cached by older versions, including chunked parts.
export function eraseGrowth(owner: string) {
  if (!owner) throw new Error('Missing owner');
  const r = replica;
  if (r?.id === owner) {
    r.growth = undefined;
    r.growthErased = true;
    r.growthSubmitted = undefined;
    publish(growthPrefix(owner), null);
  }
  return ordered(async () => {
    const prefix = growthPrefix(owner);
    const mirror = basePrefix(owner);
    const keys = (await recordDisk.getAllKeys()).filter(k => {
      const name = k.startsWith('record-parts/') ? k.slice('record-parts/'.length, k.lastIndexOf('/')) : k;
      return name.startsWith(prefix) || (name.startsWith(mirror) && isGrowthKey(name.slice(mirror.length)));
    });
    if (keys.length) await recordDisk.multiRemove(keys);
  });
}

// Back up an outgoing account's local-only changes before clearing the shared legacy keys.
export async function detachRecords(previous: string | null) {
  const outgoingGrowth = replica?.id;
  replica = undefined;
  if (outgoingGrowth) publish(growthPrefix(outgoingGrowth), null);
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
    if (marker === null && previous === id) await recordDisk.setItem(ownerKey,id);
    // Defer loading `account-sync/base/*` until the first `exchangeRecords()` so cold start stays fast.
    replica = {
      id,
      raw,
      base: new Map(),
      baseLoaded: false,
      known: {},
      records: {},
      changed: new Set(recordKeys),
      dirtyDomains: new Set(recordKeys),
      dirtyRecords: new Set(),
      pendingDisk: new Set(),
    };
    raw.forEach((value, key) => publish(key, value));
  });
}

async function ensureBaseLoaded(r: Replica): Promise<void> {
  if (r.baseLoaded) return;
  r.baseLoadPromise ??= (async () => {
    const prefix = basePrefix(r.id);
    const allKeys = await ordered(() => recordDisk.getAllKeys());
    if (replica !== r) return;
    // 3.4.1 cached unknown records without applying them. Its revision does
    // not acknowledge a bucket until this version actually merges the row.
    const keys = allKeys.filter(k => k.startsWith(prefix) && k !== prefix + bucketRecord && !isGrowthKey(k.slice(prefix.length)));
    const pairs = keys.length ? await ordered(() => recordDisk.multiGet(keys)) : [];
    if (replica !== r) return;
    for (const [storageKey, value] of pairs) {
      if (value) {
        try {
          const row = JSON.parse(value) as (Partial<Row> & { applied?: boolean }) | null;
          if (row && typeof row.record_key === 'string' && typeof row.revision === 'number') {
            // Older builds cached unknown rows without applying them. Comparing an empty
            // local diary to that revision on upgrade would submit a deletion.
            if (needsAppliedMarker(row.record_key) && !row.applied) continue;
            r.base.set(row.record_key, row as Row);
            r.known[row.record_key] = row.revision;
          }
        } catch {
          console.warn(`[recordStorage] Ignoring corrupt base row for ${storageKey}`);
        }
      }
    }
    r.baseLoaded = true;
  })().finally(() => {
    if (!r.baseLoaded) r.baseLoadPromise = undefined;
  });
  await r.baseLoadPromise;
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

function collectCandidateKeys(r: Replica): Set<string> {
  const candidates = new Set<string>(r.dirtyRecords);
  for (const domain of r.dirtyDomains) {
    if (!allowed.has(domain)) continue;
    if (!isDailyRecord(domain)) {
      candidates.add(domain);
    } else {
      const dayPrefix = domain + '/';
      for (const k of Object.keys(r.records)) if (k.startsWith(dayPrefix)) candidates.add(k);
      for (const k of r.base.keys()) if (k.startsWith(dayPrefix)) candidates.add(k);
    }
  }
  return candidates;
}

type Exchange = (known: Record<string, number>, changes: Change[]) => Promise<Row[]>;

let exchangeQueue: Promise<unknown> = Promise.resolve();

// Serialize exchanges across background sync and manual sync so concurrent calls never race on dirty sets or base rows.
export function exchangeRecords(id: string, exchange: Exchange): Promise<boolean> {
  const run = exchangeQueue.then(() => exchangeRecordsOnce(id, exchange));
  exchangeQueue = run.catch(() => {});
  return run;
}

// Re-read edited domains after the request, so typing during a download is merged against the version actually on screen.
async function exchangeRecordsOnce(id: string, exchange: Exchange): Promise<boolean> {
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
  await ensureBaseLoaded(r);
  if (r !== replica) return false;
  let bucketError: unknown;
  // Load lazily. A corrupt bucket must not prevent other account records syncing.
  if (!r.bucket) {
    try { await accessBucket(id); } catch (error) { bucketError = error; }
  }
  if (!r.growth || r.growthNeedsRead) {
    try { await accessGrowth(id); } catch { /* Leave unreadable pages intact. Other domains still sync. */ }
  }
  if (replica !== r) return false;
  refreshRecords(r);

  const changes: Change[] = [];
  const bucket = r.bucket;
  if (bucket?.pending) {
    bucket.unconfirmed ??= bucket.pending;
    changes.push({ key: bucketRecord, revision: bucket.revision, value: bucket.pending });
  }
  const growthSent = new Map<string, GrowthChange>();
  if (r.growth && !r.growthNeedsRead && !r.blockedGrowth?.size) {
    for (const [key, { revision, pending }] of r.growth) {
      if (!pending) continue;
      const change = { key, revision, value: pending };
      changes.push(change);
      growthSent.set(key, change);
      if (changes.length === CHANGE_BATCH) break;
    }
  }
  r.growthSubmitted = growthSent;
  const remainingDirty: string[] = [];
  if (r.dirtyDomains.size > 0 || r.dirtyRecords.size > 0) {
    for (const key of collectCandidateKeys(r)) {
      const row = r.base.get(key);
      const value = r.records[key] ?? null;
      // A downgrade may have applied the first entry but stripped its siblings
      // on disk. Pull the acknowledged day before submitting that legacy edit.
      if (domainOf(key) === rewriteKey && row?.payload && !same(value, row.payload)
        && !same(value, mergeRecord(key, row.payload, value, row.payload))) {
        delete r.known[key];
        continue;
      }
      // Clearing a weekly memo writes {content: ''}. Missing maps never imply a delete.
      if (value === null && memoDomains.has(domainOf(key))) {
        if (row?.payload != null) delete r.known[key];
        continue;
      }
      if (allowed.has(domainOf(key)) && !same(value, row?.payload ?? null)) {
        if (changes.length < CHANGE_BATCH) {
          changes.push({ key, revision: row?.revision ?? 0, value });
        } else {
          remainingDirty.push(key);
        }
      }
    }
    r.dirtyDomains.clear();
    r.dirtyRecords.clear();
  }
  const hasMoreLocalChanges = remainingDirty.length > 0;
  const restoreDirty = () => {
    for (const c of changes) if (c.key !== bucketRecord && !growthSent.has(c.key)) r.dirtyRecords.add(c.key);
    for (const key of remainingDirty) r.dirtyRecords.add(key);
  };

  let rows: Row[];
  try {
    const known = { ...r.known };
    if (bucket?.revision) known[bucketRecord] = bucket.revision;
    for (const [key, row] of r.growth ?? []) {
      if (row.revision && !r.blockedGrowth?.has(key)) known[key] = row.revision;
    }
    rows = await exchange(known, changes);
  } catch (error) {
    restoreDirty();
    throw error;
  }
  if (replica !== r) return false;
  if (!rows.length) {
    restoreDirty();
    if (bucketError) throw bucketError;
    return false;
  }

  for (const key of remainingDirty) r.dirtyRecords.add(key);
  const hadConcurrentEdit = r.changed.size > 0 || r.dirtyDomains.size > 0;
  refreshRecords(r);
  const nextRecords = { ...r.records };
  const touched = new Set<string>();
  const sent = new Map(changes.map(c => [c.key,c]));
  const returnedKeys = new Set<string>();
  let hasUnpushedMerged = false;

  for (const row of rows) {
    const key = row.record_key;
    returnedKeys.add(key);
    const domain = domainOf(key);
    if (!allowed.has(domain) || isDailyRecord(key)) continue;
    const current = nextRecords[key] ?? null;
    const submitted = sent.get(key);
    const base = submitted && same(submitted.value,row.payload) ? row.payload : (r.base.get(key)?.payload ?? null);
    const merged = mergeRecord(key, base, current, row.payload);
    if (key === mistakeMemoKey && typeof current === 'string' && current && current !== merged) {
      // Keep the old client's row a string; save the displaced text in the same disk batch.
      const copies = memoCopies(nextRecords[legacyMemoCopiesKey], [current]);
      if (!same(copies, nextRecords[legacyMemoCopiesKey])) {
        nextRecords[legacyMemoCopiesKey] = copies;
        touched.add(legacyMemoCopiesKey);
        r.dirtyRecords.add(legacyMemoCopiesKey);
      }
    }
    if (!same(merged,current)) {
      nextRecords[key] = merged;
      touched.add(domain);
    }
    if (!same(merged, row.payload) && !(merged === null && memoDomains.has(domain))) {
      r.dirtyRecords.add(key);
      hasUnpushedMerged = true;
    }
  }
  if (rows.length >= PAGE_LIMIT) {
    for (const c of changes) {
      if (c.key !== bucketRecord && !growthSent.has(c.key) && !returnedKeys.has(c.key)) r.dirtyRecords.add(c.key);
    }
  }

  // Queue all disk writes before publishing, so an edit triggered by a subscriber is always later.
  const updates = [...touched].map(k => [k, pack(k,nextRecords)] as const);
  const incomingBucket = rows.find(row => row.record_key === bucketRecord);
  const incomingGrowth = rows.filter(row => isGrowthKey(row.record_key));
  const mirrorRows = rows.filter(row => row !== incomingBucket && !isGrowthKey(row.record_key));
  const persisted = ordered(async () => {
    const pairs: [string,string][] = [];
    const removes: string[] = [];
    for (const [key,raw] of updates) {
      if (raw === null) removes.push(key);
      else pairs.push([key,raw]);
    }
    if (removes.length) await recordDisk.multiRemove(removes);
    if (pairs.length) await recordDisk.multiSet(pairs);
    if (mirrorRows.length) await recordDisk.multiSet(mirrorRows.map(row => [
      basePrefix(id) + row.record_key,
      JSON.stringify(needsAppliedMarker(row.record_key) ? { ...row, applied: true } : row),
    ]));
    if (replica === r && !r.growthErased && !r.growthNeedsRead && incomingGrowth.length) {
      const valid: Row[] = [];
      // Quarantine incompatible revisions for this exchange session. Still advance past
      // a full page of them, and try a replacement as soon as its revision changes.
      const blocked = new Set(r.blockedGrowth);
      for (const row of incomingGrowth) {
        try {
          if (!r.growth) {
            // Local data is unreadable. Page past it for this session only.
            r.known[row.record_key] = row.revision;
            continue;
          }
          readPage(row.record_key, row.payload);
          valid.push(row);
          blocked.delete(row.record_key);
        } catch {
          blocked.add(row.record_key);
        }
      }
      if (r.growth) {
        const changed = blocked.size !== r.blockedGrowth?.size || [...blocked].some(key => !r.blockedGrowth?.has(key));
        const next = receivePages(r.growth, valid, growthSent);
        await persistGrowth(r, r.growth, next, changed ? blocked : undefined);
        if (replica === r && !r.growthErased) {
          r.growth = next;
          r.blockedGrowth = blocked;
          for (const row of incomingGrowth) {
            if (blocked.has(row.record_key)) r.known[row.record_key] = row.revision;
            else delete r.known[row.record_key];
            r.growthSubmitted?.delete(row.record_key);
          }
        }
      }
      publish(growthPrefix(id), null);
    }
    if (replica === r && r.bucket && incomingBucket) {
      try {
        const { revision, payload } = incomingBucket;
        const next = receiveBucket(r.bucket, revision, payload, sent.get(bucketRecord)?.value);
        const key = bucketDiskKey(id);
        // Persist content and acknowledgement together, never advancing on a failed write.
        await recordDisk.setItem(key, JSON.stringify(next));
        if (replica === r) {
          r.bucket = next;
          publish(key, null);
        }
      } catch (error) { bucketError = error; }
    }
  });
  r.records = nextRecords;
  for (const [key,raw] of updates) {
    r.raw.set(key,raw);
    r.pendingDisk.add(key);
    publish(key,raw);
  }
  await persisted;
  if (replica !== r) return false;
  for (const [key,raw] of updates) if (r.raw.get(key) === raw) r.pendingDisk.delete(key);
  for (const row of mirrorRows) {
    r.base.set(row.record_key,row);
    r.known[row.record_key] = row.revision;
  }
  if (bucketError) throw bucketError;
  return hasMoreLocalChanges
    || !!r.bucket?.pending
    || (!!r.growth && !r.growthNeedsRead && !r.blockedGrowth?.size && [...r.growth.values()].some(row => row.pending))
    || rows.length >= PAGE_LIMIT
    || hasUnpushedMerged
    || hadConcurrentEdit
    || r.dirtyDomains.size > 0
    || r.dirtyRecords.size > 0;
}
