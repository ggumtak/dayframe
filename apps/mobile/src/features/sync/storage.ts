import { meditationPages } from '../meditation/state.ts';
import {
  feedbackDomain, importedFeedback, parseFeedback, receiveFeedback,
} from '../../../../../packages/shared/scheduleFeedback.ts';
import { bucketDiskKey, bucketRecord, type BucketState, loadBucket, receiveBucket } from '../bucket/state.ts';
import { importRewriteDay, parseRewriteDay, rewriteEntries, rewriteId } from '../diary/rewrite.ts';
import { memoCopies } from '../diary/weeklyMemo.ts';

import { activeResolutionKey, parseSelection } from '../insights/model.ts';
import { growthPages } from '../growth/state.ts';
import {
  canSendPlanningDraft, draftConflictDate, draftConflictKey, draftConflictPrefix, planningDraftsPages, readDraftConflicts,
  wroteDraftConflicts,
} from '../planning/draft.ts';
import { canSendPlanningExtra, planningExtrasPages, type PlanningDraft } from '../planning/extras.ts';
import { planningPages } from '../planning/state.ts';
import { stepPages } from '../habitSteps/state.ts';
import { notePages, purgeExpired, type TrashSeen, trashSeen } from '../notes/state.ts';
import { ebookPages, type EbookReplica } from '../reading/ebook.ts';
import { ReadingChanged, readingPages, type ReadingReplica } from '../reading/state.ts';
import { clearFinishedJournal, liveKey, workoutPages } from '../workout/state.ts';
import { canSendProgramPage, programJournalKey, programLiveKey, programPages } from '../workout/program/replica.ts';
import { programDraft } from '../workout/program/state.ts';
import type { WorkoutPair } from '../workout/program/regular.ts';
import { createWritingJournal, writingPrefix } from '../workout/memoDraft.ts';
import { skinPages } from '../skin/state.ts';

import type { Book, Change as PageChange, pageStore } from './pages.ts';
import { recordDisk } from './disk.ts';
import { lastServerTime } from './serverTime.ts';
import {
  brokenDay, DamagedRecord, domainOf, isDailyRecord, type Json, legacyMemoCopiesKey, mergeRecord, mistakeMemoKey,
  pack, readRecords, recordKeys, rewriteKey, same, taskAppsKey, taskPomosKey, unpack, weeklyMemoKey,
} from './records.ts';

const CHANGE_BATCH = 24;
const PAGE_LIMIT = 48;
/** Letters of the pages with a `weight` (notes) in one request. A single larger page still goes, alone. */
const CHANGE_WEIGHT = 400_000;

interface Row { record_key: string; revision: number; payload: Json }
interface Change { key: string; revision: number; value: Json }
type Submission = Pick<Change, 'revision' | 'value'> & { fileDeletes?: string[] };
interface Replica {
  id: string;
  bucket?: BucketState;
  base: Map<string, Row>;
  baseLoaded: boolean;
  baseLoadPromise?: Promise<void>;
  initialKeys?: readonly string[];
  known: Record<string, number>;
  raw: Map<string, string | null>;
  records: Record<string, Json>;
  changed: Set<string>;
  dirtyDomains: Set<string>;
  dirtyRecords: Set<string>;
  /** Only the latest write may clear a pending save, even if an undo repeated an earlier value. */
  pendingDisk: Map<string, symbol>;
  /** Retry a refused download with its base revisions before saving edits built on it. */
  retryDownload?: () => Promise<void>;
  /** Raw values still exactly as read from disk at bind, not yet checked for readability. */
  fromDisk: Set<string>;
  /**
   * Domains whose local copy could not be read (a missing chunk part or corrupt JSON). Their absence is not a
   * deletion: nothing of theirs is sent, and the server's copy is merged back as if from a concurrent device.
   * Kept on disk until a pull has delivered everything, so an edit made meanwhile cannot hide the damage.
   */
  unreadable: Set<string>;
  /** Original text whose quarantine copy or unreadable marker has not reached disk yet. */
  unprotected: Map<string, string | null>;
  /** Daily writing submitted without a reply yet, by record key. Kept on disk across a restart. */
  sent: Map<string, Submission>;
  /** Changes sent since the last complete answer. The server may hold one of them although no reply said so. */
  unanswered: Map<string, Change[]>;
  /** Unreadable domains whose acknowledged revisions were dropped, so the next complete pull restores them. */
  requested: Set<string>;
  /** Diary days on disk that no store can show. Every local write puts them back. */
  broken: Map<string, Json>;
  /** Broken days written over here: their next exchange merges with the server as if from a new device. */
  rewritten: Set<string>;
  /** Diary text to copy to quarantine, with the base rows to drop: both must reach the disk before the diary row does. */
  owed: Set<{ domain: string; raw: string; keys: string[] }>;
}

const allowed = new Set(recordKeys);
const preserveIfMissing = new Set([weeklyMemoKey, legacyMemoCopiesKey, mistakeMemoKey, activeResolutionKey, feedbackDomain]);
const appliedDomains = new Set([rewriteKey, weeklyMemoKey, legacyMemoCopiesKey, activeResolutionKey, feedbackDomain, taskAppsKey, taskPomosKey].filter(key => allowed.has(key)));
const needsAppliedMarker = (key: string) => appliedDomains.has(domainOf(key));
const ownerKey = 'account-sync/mirror-owner';
const basePrefix = (id: string) => 'account-sync/base/' + id + '/';
const shadow = (id: string, key: string) => 'account-sync/local/' + id + '/' + key;
const unreadableKey = (id: string) => 'account-sync/unreadable/' + id;
const quarantinePrefix = (id: string, key: string) => 'account-sync/quarantine/' + id + '/' + key + '/';
const sentKey = (id: string) => 'account-sync/sent/' + id;
// Older builds change mirror-owner without moving records they don't know. Keep the resolution and schedule
// feedback, and what a task opens and its 뽀모도로, in their owner's shadow even while signed in, using the normal wire key in memory.
const scopedKeys = [feedbackDomain, taskAppsKey, taskPomosKey];
export const ownerKeys: ReadonlySet<string> = new Set([activeResolutionKey, ...scopedKeys]);
const mirrorKeys = recordKeys.filter(key => !ownerKeys.has(key));
const diskKey = (id: string, key: string) => ownerKeys.has(key) ? shadow(id, key) : key;
const listeners = new Map<string, Set<(raw: string | null) => void>>();
const edits = new Set<(slow?: boolean) => void>();
const editors = new Set<() => void>();
let replica: Replica | undefined;
let queued: Promise<unknown> = Promise.resolve();
function ordered<T>(op: () => Promise<T>): Promise<T> {
  const next = queued.then(op);
  queued = next.catch(() => {});
  return next;
}

export function onRecordChange(key: string, fn: (raw: string | null) => void, includeCurrent = false) {
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set);
  set.add(fn);
  // Stores first loaded after the account opened need the same starting value as earlier subscribers.
  if (includeCurrent && replica?.raw.has(key)) fn(replica.raw.get(key) ?? null);
  return () => { set.delete(fn); if (!set.size) listeners.delete(key); };
}
/** `slow`: an edit that will be followed by more within seconds, such as a long text being typed. */
export function onRecordEdit(fn: (slow?: boolean) => void) {
  edits.add(fn);
  return () => { edits.delete(fn); };
}

/** Sends what is waiting now instead of at the slow pace of typing. */
export function syncSoon() { edits.forEach(fn => fn()); }
/** An editor with a debounced draft saves it when asked, before its account is detached or backed up. */
export function onRecordFlush(fn: () => void) {
  editors.add(fn);
  return () => { editors.delete(fn); };
}
export function flushRecordEditors() {
  for (const fn of editors) {
    try { fn(); } catch { /* One editor cannot keep the others, or a sign-out, from finishing. */ }
  }
}
/** The account whose records are open here, or undefined between accounts. */
export const recordOwner = () => replica?.id;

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

/**
 * Keeps one copy of each different unreadable text, never overwritten, so a later fault can't replace an earlier one.
 * Damage that stays on disk is found again on every start: the same text is not copied again. Copies are never
 * deleted. What could not be read can't be proven to be in the synced record, and may be its only surviving version.
 */
async function quarantine(id: string, key: string, raw: string) {
  const prefix = quarantinePrefix(id, key);
  try {
    const names = (await recordDisk.getAllKeys()).filter(name => name.startsWith(prefix));
    if (names.length && (await recordDisk.multiGet(names)).some(([, text]) => text === raw)) return;
  } catch { /* An extra copy is better than none. */ }
  let at = Date.now();
  while (await recordDisk.getItem(prefix + at) !== null) at++;
  await recordDisk.setItem(prefix + at, raw);
}

/** A replacement must wait for the original and its recovery marker, including on a disk retry. */
async function payOwed(r: Replica, key?: string) {
  for (const [domain, raw] of r.unprotected) {
    if (key && domain !== key) continue;
    if (raw) await quarantine(r.id, domain, raw);
    await saveUnreadable(r.id, r.unreadable);
    r.unprotected.delete(domain);
  }
  for (const copy of r.owed) {
    const { domain, raw, keys } = copy;
    if (key && domain !== key) continue;
    await quarantine(r.id, domain, raw);
    if (keys.length) await recordDisk.multiRemove(keys);
    r.owed.delete(copy);
  }
}

async function saveUnreadable(id: string, domains: ReadonlySet<string>) {
  if (domains.size) await recordDisk.setItem(unreadableKey(id), JSON.stringify([...domains]));
  else await recordDisk.removeItem(unreadableKey(id));
}

// Copy what could not be read, and remember the domain on disk, before any later write can replace it.
function markUnreadable(r: Replica, key: string, raw: string | null) {
  if (r.unprotected.has(key)) return;
  r.unreadable.add(key);
  r.unprotected.set(key, raw);
  void ordered(() => payOwed(r, key)).catch(() => { /* Retried before any replacement. */ });
}

function noteBroken(r: Replica, domain: string, records: Record<string, Json>) {
  for (const key of r.broken.keys()) if (domainOf(key) === domain) r.broken.delete(key);
  for (const [key, value] of Object.entries(records)) {
    if (key.startsWith(domain + '/') && brokenDay(key, value)) r.broken.set(key, value);
  }
}
/** Every diary write passes here first. A day she writes over keeps a copy, and its next exchange has no base to trust. */
function keepBroken(r: Replica, domain: string, raw: string) {
  const days = readRecords(domain, raw, true);
  if (!days) return raw;
  // A restored backup can bring its own version of a day that still can't be read.
  for (const [key] of r.broken) if (brokenDay(key, days[key])) r.broken.set(key, days[key]);
  const over = [...r.broken].filter(([key]) => days[key] !== undefined && !brokenDay(key, days[key]));
  for (const [key] of over) {
    r.broken.delete(key);
    r.rewritten.add(key);
  }
  if (over.length) {
    // After a restart the missing base row says the same as `rewritten`.
    r.owed.add({ domain, raw: pack(domain, Object.fromEntries(over))!, keys: over.map(([key]) => basePrefix(r.id) + key) });
  }
  return pack(domain, { ...Object.fromEntries(r.broken), ...days });
}

/** What the disk refused and nothing tries again: rows of this phone alone, such as a draft. Stored later, it is off this list. */
const refused = new Set<string>();

function write(key: string, raw: string | null) {
  const r = replica;
  const ticket = Symbol();
  // Account store resets run after detach and must leave offline choices intact.
  if (ownerKeys.has(key) && !r) return Promise.resolve();
  if (r && allowed.has(key)) {
    const before = r.raw.get(key) ?? null;
    if (raw === before && !r.pendingDisk.has(key)) return Promise.resolve();
    // A store that could not parse its row saves its empty state over it. Check the row first.
    if (r.fromDisk.delete(key) && before !== null) {
      const entries = readRecords(key, before, true);
      if (!entries) markUnreadable(r, key, before);
      else if (isDailyRecord(key)) noteBroken(r, key, entries);
    }
    if (isDailyRecord(key) && raw !== null && r.broken.size) raw = keepBroken(r, key, raw);
    remember(r, key, raw);
    r.pendingDisk.set(key, ticket);
    edits.forEach(fn => fn());
  }
  const target = r ? diskKey(r.id, key) : key;
  const persisted = ordered(async () => {
    if (r?.retryDownload && allowed.has(key)) await r.retryDownload();
    if (r && (r.owed.size || r.unprotected.has(key))) await payOwed(r, key);
    await (raw === null ? recordDisk.removeItem(target) : recordDisk.setItem(target, raw));
  });
  if (!r || !allowed.has(key)) return persisted.then(() => { refused.delete(target); }, (error) => {
    refused.add(target);
    throw error;
  });
  return persisted.then(() => {
    if (r.pendingDisk.get(key) === ticket) r.pendingDisk.delete(key);
  });
}

// Only apply a previewed account record if no local edit or incoming sync has changed it.
export async function restoreRecord(owner: string, key: string, expected: string | null, raw: string): Promise<void> {
  const r = replica;
  const unchanged = () => replica === r && r?.id === owner && allowed.has(key) && (r.raw.get(key) ?? null) === expected;
  if (!r || !unchanged()) throw new Error('changed');
  if (isDailyRecord(key)) {
    await markImported(r, key, raw);
    if (!unchanged()) throw new Error('changed');
  }
  const written = write(key, raw), kept = r.raw.get(key) ?? null;
  await written;
  if (replica === r && r.raw.get(key) === kept) publish(key, kept);
}

export const recordStorage = {
  getItem: (key: string) => ordered(async () => {
    const r = replica;
    if (ownerKeys.has(key) && !r) return null;
    // A store reload must build its next edit on the pending value, even when the old disk row reads fine.
    if (r?.pendingDisk.has(key)) return r.raw.get(key) ?? null;
    try {
      return await recordDisk.getItem(r ? diskKey(r.id, key) : key);
    } catch (error) {
      // A store that takes a failed read for an empty record saves the next edit alone, and sync then deletes the rest
      // everywhere. The account's rows were read when it was bound, so answer with that.
      if (!r || replica !== r || !r.raw.has(key)) throw error;
      return r.raw.get(key) ?? null;
    }
  }),
  /** For showing or handing over the whole record: rejects with DamagedRecord where `getItem` answers null for lost parts. */
  getWhole: (key: string) => ordered(async () => {
    // Marked: parts were lost, and the server's copy has not filled them in yet.
    if (replica?.unreadable.has(key)) throw new DamagedRecord();
    const damaged = new Map<string, string>();
    const [[, raw]] = await recordDisk.multiGet([replica ? diskKey(replica.id, key) : key], false, damaged);
    if (damaged.size) throw new DamagedRecord();
    return raw;
  }),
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

// Separate account-local books share the disk queue, exchange and retry machinery.
// Quarantine a newer book independently so other features continue to sync.
function scopedStore<P extends Json>(pages: ReturnType<typeof pageStore<P>> & { weight?: (page: P) => number; slow?: true }, deviceOnly?: string,
  independentPage?: (key: string, book: Book<P>, blocked?: ReadonlySet<string>) => boolean) {
  const { prefixFor, matches, loadBook, writeBook, duringExchange, receivePages, readPage, weight, slow } = pages;
  type State = {
    book?: Book<P>;
    blocked?: Set<string>;
    damaged?: Set<string>;
    needsRead?: boolean;
    erased?: boolean;
    /** Edited since the last exchange began. */
    fresh: Set<string>;
    sent: Map<string, PageChange<P>>;
    checking: Set<string>;
  };
  const states = new WeakMap<Replica, State>();
  function get(r: Replica): State {
    let state = states.get(r);
    if (!state) {
      state = { sent: new Map(), fresh: new Set(), checking: new Set() };
      states.set(r, state);
    }
    return state;
  }

  // As with the bucket, never put a private page in the shared dayframe-* mirror.
  // Publish only a durable version, and never let a late editor write into another account.
  function snapshot(owner: string) {
    const r = replica;
    const state = r && get(r);
    return !owner || r?.id !== owner || !state ? undefined : state.erased || (!independentPage && state.blocked?.size) ? null : state.book;
  }

  // A re-read of a bad remote row must never make it writable in the interim.
  function retry(owner: string) {
    const r = replica;
    if (!owner || r?.id !== owner) return;
    const state = get(r);
    if (state.erased) return;
    if (state.damaged?.size) state.needsRead = true;
    for (const key of state.blocked ?? []) delete r.known[key];
    edits.forEach(fn => fn());
  }

  async function persist(r: Replica, before: Book<P>, after: Book<P>, blocked?: Set<string>) {
    const state = get(r);
    try {
      await writeBook(r.id, recordDisk, before, after, blocked);
    } catch (error) {
      // A failed reply doesn't prove the SQLite batch failed. Leave the editor
      // open but re-read the durable pages before any later edit or exchange.
      state.needsRead = true;
      throw error;
    }
  }

  function access(owner: string, change?: (current: Book<P>) => Book<P>): Promise<Book<P>> {
    const r = replica;
    return ordered(async () => {
      if (!owner || !r || replica !== r || r.id !== owner) throw new Error('Record unavailable');
      const state = get(r);
      if (state.erased) throw new Error('Record unavailable');
      if (!state.book || state.needsRead) {
        const blocked = new Set<string>();
        const damaged = new Set<string>();
        const loaded = await loadBook(owner, recordDisk, blocked, state.needsRead ? undefined : r.initialKeys, damaged);
        state.damaged = damaged;
        if (replica !== r || state.erased) throw new Error('Record account changed');
        for (const key of Object.keys(r.known)) if (matches(key)) delete r.known[key];
        state.book = loaded;
        state.needsRead = false;
        state.blocked = blocked;
        publish(prefixFor(owner), null);
      }
      if (!independentPage && state.blocked?.size) throw new Error('Record unavailable');
      const before = state.book;
      const next = change ? duringExchange(before, change(before), state.sent) : before;
      if (before !== next) {
        for (const key of state.blocked ?? []) if (before.get(key) !== next.get(key)) throw new Error('Record unavailable');
        await persist(r, before, next);
        if (replica !== r || state.erased) throw new Error('Record account changed');
        if (slow) for (const [key, row] of next) if (row !== before.get(key)) state.fresh.add(key);
        if (!deviceOnly || [...next].some(([k, v]) => k !== deviceOnly && before.get(k) !== v)) edits.forEach(fn => fn(slow));
      }
      if (state.book !== next) {
        state.book = next;
        publish(prefixFor(owner), null);
      }
      return next;
    });
  }

  // An explicit local erase is different from switching accounts, which must retain unsynced edits.
  // Also remove any opaque copies cached by older versions, including chunked parts.
  function erase(owner: string) {
    if (!owner) throw new Error('Missing owner');
    const r = replica;
    if (r?.id === owner) {
      const state = get(r);
      state.book = undefined;
      state.erased = true;
      state.sent.clear();
      publish(prefixFor(owner), null);
    }
    return ordered(async () => {
      const prefix = prefixFor(owner);
      const mirror = basePrefix(owner);
      const keys = (await recordDisk.getAllKeys()).filter(k => {
        const name = k.startsWith('record-parts/') ? k.slice('record-parts/'.length, k.lastIndexOf('/')) : k;
        return name.startsWith(prefix) || (name.startsWith(mirror) && matches(name.slice(mirror.length)));
      });
      if (keys.length) await recordDisk.multiRemove(keys);
    });
  }

  async function prepare(r: Replica) {
    const state = get(r);
    if (!state.book || state.needsRead) {
      try { await access(r.id); } catch { /* Other domains still sync. */ }
    }
  }

  function sendable(state: State, key: string) {
    if (!state.book || state.needsRead || key === deviceOnly || state.blocked?.has(key)) return false;
    return independentPage ? independentPage(key, state.book, state.blocked) : !state.blocked?.size;
  }

  function collect(r: Replica, changes: Change[], known: Record<string, number>) {
    const state = get(r);
    state.sent.clear();
    state.checking.clear();
    state.fresh.clear();
    let room = CHANGE_WEIGHT;
    for (const [key, { revision, pending, unconfirmed }] of state.book ?? []) {
      if (key === deviceOnly) continue;
      if (revision && !state.blocked?.has(key)) known[key] = revision;
      if (!pending || changes.length >= CHANGE_BATCH || !sendable(state, key)) continue;
      // The disk envelope remembers one possible parent. Resolve it before risking a second lost reply.
      if (unconfirmed && !same(unconfirmed, pending)) {
        state.checking.add(key);
        continue;
      }
      if (weight) {
        const size = weight(pending);
        if (size > room && state.sent.size) continue;
        room -= size;
      }
      const change = { key, revision, value: pending };
      changes.push(change);
      state.sent.set(key, change);
    }
  }

  // A slow page edited during the exchange has set its own timer. Sending it at once would send a text being typed back
  // to back wherever an exchange takes longer than a pause.
  function pending(r: Replica) {
    const state = get(r);
    return state.book && [...state.book].some(([key, row]) => row.pending && !state.fresh.has(key) && sendable(state, key));
  }

  async function receive(r: Replica, rows: Row[]) {
    const state = get(r);
    const incoming = rows.filter(row => row.record_key !== deviceOnly && matches(row.record_key));
    const checked = rows.length < PAGE_LIMIT && state.checking.size > 0;
    if (replica === r && !state.erased && !state.needsRead && (incoming.length || checked)) {
      const valid: Row[] = [];
      // Quarantine incompatible revisions for this exchange session. Still advance past
      // a full page of them, and try a replacement as soon as its revision changes.
      const blocked = new Set(state.blocked);
      for (const row of incoming) {
        try {
          if (!state.book) {
            // Local data is unreadable. Page past it for this session only.
            r.known[row.record_key] = row.revision;
            continue;
          }
          if (state.damaged?.has(row.record_key)) continue;
          readPage(row.record_key, row.payload);
          valid.push(row);
          blocked.delete(row.record_key);
        } catch {
          blocked.add(row.record_key);
        }
      }
      if (state.book) {
        let current = state.book;
        const retire = new Set<string>();
        if (checked) {
          // Absent from a complete answer: the earlier submission did not land. Clear the hint on disk
          // before sending the correction, even when the answer contained no other pages.
          for (const key of state.checking) {
            if (current.get(key)?.unconfirmed && !incoming.some(item => item.record_key === key)) retire.add(key);
          }
        }
        // A compare-and-set can only produce the next revision. The same value later belongs to a peer.
        for (const { record_key: key, revision, payload } of valid) {
          const prior = current.get(key);
          if (revision <= (prior?.revision ?? 0) + 1) continue;
          state.sent.delete(key);
          if (prior?.unconfirmed && same(prior.unconfirmed, payload)) retire.add(key);
        }
        if (retire.size) {
          const confirmed = new Map(current);
          for (const key of retire) confirmed.set(key, { ...current.get(key)!, unconfirmed: undefined });
          current = confirmed;
        }
        const next = receivePages(current, valid, state.sent, blocked);
        const changed = blocked.size !== state.blocked?.size || [...blocked].some(key => !state.blocked?.has(key));
        await persist(r, state.book, next, changed ? blocked : undefined);
        if (replica === r && !state.erased) {
          state.book = next;
          state.blocked = blocked;
          for (const row of incoming) {
            if (blocked.has(row.record_key)) r.known[row.record_key] = row.revision;
            else delete r.known[row.record_key];
            state.sent.delete(row.record_key);
          }
        }
      }
      publish(prefixFor(r.id), null);
    }
  }

  return { snapshot, access, retry, erase, prepare, collect, pending, receive, matches, prefixFor, get };
}

const growth = scopedStore(growthPages);
const planning = scopedStore(planningPages);
// Role bindings (and later drafts) beside the strict 3.6.0 planning book, each page protected on its own.
const planningExtras = scopedStore(planningExtrasPages, undefined, canSendPlanningExtra);
const steps = scopedStore(stepPages, undefined, () => true);
export const { snapshot: stepSnapshot, access: accessSteps, retry: retrySteps } = steps;
export function stepProtection(owner: string): ReadonlySet<string> | undefined {
  return replica?.id === owner ? steps.get(replica).blocked : undefined;
}
export const eraseSteps = steps.erase;
const reading = scopedStore(readingPages);
export const { snapshot: readingSnapshot, access: accessReading, retry: retryReading, erase: eraseReading } = reading;
const notes = scopedStore(notePages, undefined, () => true);
export const { snapshot: notesSnapshot, access: accessNotes, retry: retryNotes } = notes;
const trashKey = (owner: string) => 'local/notes-trash-v1/' + encodeURIComponent(owner);
export async function eraseNotes(owner: string) {
  await notes.erase(owner);
  await ordered(() => recordDisk.multiRemove([trashKey(owner)]));
}
/** Removes for good what has been in the trash for 30 days. Without the server's time it does nothing: the next visit will. */
export async function cleanNotes(owner: string, uuid: () => string) {
  // In this order: every deletion the server is known to have is older than its last answer.
  const book = await accessNotes(owner), now = lastServerTime(), key = trashKey(owner);
  if (now === undefined) return;
  const raw = await ordered(() => recordDisk.getItem(key));
  let before: TrashSeen = {};
  // An unreadable list starts the 30 days again.
  try { before = (JSON.parse(raw ?? '{}') ?? {}) as TrashSeen; } catch { /* Later is fine. */ }
  const seen = trashSeen(book, before, now), next = JSON.stringify(seen);
  if (next !== (raw ?? '{}')) await ordered(() => recordDisk.setItem(key, next));
  if (Object.keys(seen).length) await accessNotes(owner, current => purgeExpired(current, uuid, now, seen));
}
/** Keys of notes this version could not read. They stay as they are and nothing is written over them. */
export function notesProtection(owner: string): ReadonlySet<string> | undefined {
  return replica?.id === owner ? notes.get(replica).blocked : undefined;
}
// The e-book pages typed beside reading bookmarks. Each book's row is protected on its own.
const ebooks = scopedStore(ebookPages, undefined, () => true);
export const { snapshot: ebookSnapshot, access: accessEbooks } = ebooks;
export function ebookProtection(owner: string): ReadonlySet<string> | undefined {
  return replica?.id === owner ? ebooks.get(replica).blocked : undefined;
}
export async function eraseReadingData(owner: string) {
  await Promise.all([eraseReading(owner), ebooks.erase(owner)]);
}
/**
 * A bookmark and the e-book page typed for it, in one disk transaction. The page is only a note: if its row can't be
 * read or written here, the bookmark is saved alone. A save that is nothing but a note fails instead.
 */
export async function accessReadingWithEbooks(owner: string, change: (current: ReadingReplica) => ReadingReplica,
  annotate: (current: EbookReplica) => EbookReplica): Promise<ReadingReplica> {
  const r = replica;
  await accessReading(owner);
  await accessEbooks(owner).catch(() => {});
  return ordered(async () => {
    if (!r || replica !== r || r.id !== owner) throw new Error('Record account changed');
    const log = reading.get(r), notes = ebooks.get(r);
    const before = log.book;
    if (!before || log.needsRead || log.erased || log.blocked?.size) throw new Error('Record unavailable');
    const next = readingPages.duringExchange(before, change(before), log.sent);
    const prior = notes.erased || notes.needsRead ? undefined : notes.book;
    let noted = prior;
    try {
      if (!prior) throw new Error('Record unavailable');
      noted = ebookPages.duringExchange(prior, annotate(prior), notes.sent);
      for (const key of notes.blocked ?? []) if (prior.get(key) !== noted.get(key)) throw new Error('Record unavailable');
    } catch (error) {
      if (next === before || error instanceof ReadingChanged) throw error;
      noted = prior;
    }
    const pairs = prior && noted ? ebookPages.writes(owner, prior, noted) : [];
    try {
      if (next === before) { if (pairs.length) await recordDisk.multiSet(pairs); }
      else await readingPages.writeBook(owner, { ...recordDisk, multiSet: rows => recordDisk.multiSet([...rows, ...pairs]) }, before, next);
    } catch (error) {
      log.needsRead = notes.needsRead = true;
      throw error;
    }
    if (replica !== r || log.erased || notes.erased) throw new Error('Record account changed');
    log.book = next;
    notes.book = noted;
    if (next !== before) publish(readingPages.prefixFor(owner), null);
    if (noted !== prior) publish(ebookPages.prefixFor(owner), null);
    if (next !== before || noted !== prior) edits.forEach(fn => fn());
    return next;
  });
}
const skin = scopedStore(skinPages);
// Commit the device draft and archive together. Never send or acknowledge the draft.
const workouts = scopedStore(workoutPages, liveKey);
const programs = scopedStore(programPages, programLiveKey, canSendProgramPage);
// B: evening drafts, one page per target day, each protected on its own.
const planningDrafts = scopedStore({
  ...planningDraftsPages,
  async writeBook(owner, disk, before, after, blocked) {
    await planningDraftsPages.writeBook(owner, disk, before, after, blocked);
    // Only a save that lost to another device's tells an open screen to read the copies again.
    if (wroteDraftConflicts(after)) publish(draftConflictPrefix(owner), null);
  },
}, undefined, canSendPlanningDraft);
const meditation = scopedStore(meditationPages);
export const { snapshot: meditationSnapshot, access: accessMeditation, retry: retryMeditation, erase: eraseMeditation } = meditation;
const books = [meditation, growth, skin, workouts, programs, planning, planningExtras, planningDrafts, reading, ebooks, steps, notes];
export const { snapshot: planningSnapshot, access: accessPlanning, retry: retryPlanning, erase: erasePlanning } = planning;
export const {
  snapshot: planningExtrasSnapshot, access: accessPlanningExtras, retry: retryPlanningExtras, erase: erasePlanningExtras,
} = planningExtras;
/** Keys of this account's planning extras quarantined as unreadable (for example a newer version's page). */
export function planningExtrasProtection(owner: string): ReadonlySet<string> | undefined {
  return replica?.id === owner ? planningExtras.get(replica).blocked : undefined;
}
export const { snapshot: planningDraftsSnapshot, access: accessPlanningDrafts, retry: retryPlanningDrafts } = planningDrafts;
/** Draft keys quarantined as unreadable, for example a newer version's draft. Those days can't be edited here. */
export function planningDraftsProtection(owner: string): ReadonlySet<string> | undefined {
  return replica?.id === owner ? planningDrafts.get(replica).blocked : undefined;
}
/** An explicit local erase also removes the local conflict copies. Switching accounts keeps both. */
export async function erasePlanningDrafts(owner: string) {
  await planningDrafts.erase(owner);
  await ordered(async () => {
    const prefix = draftConflictPrefix(owner);
    const keys = (await recordDisk.getAllKeys()).filter(k => k.startsWith(prefix) || k.startsWith('record-parts/' + prefix));
    if (keys.length) await recordDisk.multiRemove(keys);
  });
}
function conflictGuard(owner: string) {
  if (!owner || replica?.id !== owner) throw new Error('Record unavailable');
}
/**
 * Local copies of drafts for `date` that lost to a concurrent save on another device, newest first. Copies for
 * days before `today` are past use and are removed here (the only place that lists them).
 */
export function planningDraftConflicts(owner: string, date: string, today: string): Promise<PlanningDraft[]> {
  return ordered(async () => {
    conflictGuard(owner);
    const prefix = draftConflictPrefix(owner);
    const keys = (await recordDisk.getAllKeys()).filter(k => k.startsWith(prefix));
    const past = keys.filter(k => { const day = draftConflictDate(owner, k); return !!day && day < today; });
    if (past.length) await recordDisk.multiRemove(past);
    const wanted = keys.filter(k => draftConflictDate(owner, k) === date);
    const pairs = wanted.length ? await recordDisk.multiGet(wanted) : [];
    conflictGuard(owner);
    return readDraftConflicts(owner, date, pairs);
  });
}
/** Keeps (`save`) or forgets one conflict copy. Restoring one keeps the replaced draft the same way. */
export function changePlanningDraftConflict(owner: string, draft: PlanningDraft, save: boolean): Promise<void> {
  return ordered(async () => {
    conflictGuard(owner);
    const key = draftConflictKey(owner, draft);
    if (save) await recordDisk.setItem(key, JSON.stringify(draft));
    else await recordDisk.removeItem(key);
    publish(draftConflictPrefix(owner), null);
  });
}
export const { snapshot: programSnapshot, access: accessPrograms, retry: retryPrograms } = programs;
export function programProtection(owner: string) {
  return replica?.id === owner ? programs.get(replica).blocked : undefined;
}
export const { snapshot: workoutSnapshot, access: accessWorkouts, retry: retryWorkouts } = workouts;

// Only ordinary workouts with annotations span two namespaces. Commit their
// exact v1 record and its separate metadata in a single disk transaction.
// The usual workout and program-only edit paths remain independent.
export async function accessWorkoutPair(owner: string, change?: (current: WorkoutPair) => WorkoutPair): Promise<WorkoutPair> {
  const r = replica;
  const [v1, extra] = await Promise.all([accessWorkouts(owner), accessPrograms(owner)]);
  if (!r || r !== replica || r.id !== owner) throw new Error('Record account changed');
  if (!change) return { workouts: v1, programs: extra };
  return ordered(async () => {
    const w = workouts.get(r), p = programs.get(r);
    const before = workoutSnapshot(owner), prior = programSnapshot(owner);
    if (replica !== r || !before || !prior || w.needsRead || p.needsRead) throw new Error('Record unavailable');
    const value = change({ workouts: before, programs: prior });
    const next = workoutPages.duringExchange(before, value.workouts, w.sent);
    const metadata = programPages.duringExchange(prior, value.programs, p.sent);
    for (const key of p.blocked ?? []) if (prior.get(key) !== metadata.get(key)) throw new Error('Record unavailable');
    const writes = [...workoutPages.writes(owner, before, next), ...programPages.writes(owner, prior, metadata)];
    if (writes.length) {
      try { await recordDisk.multiSet(writes); }
      catch (error) {
        w.needsRead = p.needsRead = true;
        throw error;
      }
      await clearFinishedJournal(owner, recordDisk, before, next);
      if (r !== replica || w.erased || p.erased) throw new Error('Record account changed');
      w.book = next;
      p.book = metadata;
      if (before !== next) publish(workoutPages.prefixFor(owner), null);
      if (prior !== metadata) publish(programPages.prefixFor(owner), null);
      if ([...next].some(([key, row]) => key !== liveKey && before.get(key) !== row) ||
        [...metadata].some(([key, row]) => key !== programLiveKey && prior.get(key) !== row)) edits.forEach(fn => fn());
    }
    return { workouts: next, programs: metadata };
  });
}

// Share the account guard and write ordering with finish, discard and
// explicit device erasure. Never publish a keystroke or enqueue it for sync.
export function workoutJournal(owner: string, program = false) {
  return createWritingJournal(owner, fn => ordered(async () => {
    if (program) {
      const programs = programSnapshot(owner);
      if (!programs) throw new Error('Record unavailable');
      const current = programDraft(programs);
      return fn(recordDisk, current?.program ? current.draft.id : undefined);
    }
    const book = workoutSnapshot(owner);
    if (!book) throw new Error('Record unavailable');
    const row = book.get(liveKey);
    const page = row?.pending ?? row?.base;
    return fn(recordDisk, page && 'live' in page ? page.live?.id : undefined);
  }), program ? programJournalKey : 'live');
}

export async function eraseWorkouts(owner: string) {
  await Promise.all([workouts.erase(owner), programs.erase(owner)]);
  await ordered(async () => {
    const prefix = writingPrefix(owner);
    const keys = (await recordDisk.getAllKeys()).filter(k => k.startsWith(prefix) || k.startsWith('record-parts/' + prefix));
    if (keys.length) await recordDisk.multiRemove(keys);
  });
}
// Years of days are the most keys by far, and no page store keeps those.
const privateKey = (key: string) => !isDailyRecord(domainOf(key)) && books.some(b => b.matches(key));
export const { snapshot: growthSnapshot, access: accessGrowth, retry: retryGrowth, erase: eraseGrowth } = growth;
export const { snapshot: skinSnapshot, access: accessSkin, retry: retrySkin, erase: eraseSkin } = skin;

// Back up an outgoing account's local-only changes before clearing the shared legacy keys.
export async function detachRecords(previous: string | null) {
  flushRecordEditors();
  // A last try for a failed save, while the disk key and account still belong together.
  if (replica?.pendingDisk.size) void savePending(replica).catch(() => {});
  const account = replica?.id;
  replica = undefined;
  if (account) for (const book of books) publish(book.prefixFor(account), null);
  await ordered(async () => {
    const marker = await recordDisk.getItem(ownerKey);
    const outgoing = marker ?? previous;
    if (outgoing) {
      const pairs = await recordDisk.multiGet(mirrorKeys);
      const backup: [string,string][] = pairs.map(([k,v]) => [shadow(outgoing,k),JSON.stringify(v)]);
      await recordDisk.multiSet([...backup, [ownerKey, '']]);
    } else {
      await recordDisk.setItem(ownerKey, '');
    }
    await recordDisk.multiRemove(recordKeys);
    recordKeys.forEach(key => publish(key, null));
  });
}

async function loadResolution(key: string, raw: string | null) {
  if (raw === null) return null;
  let choice = null;
  try {
    // Previous shadows wrapped the raw JSON in an extra JSON string.
    const value: unknown = JSON.parse(raw);
    choice = parseSelection(typeof value === 'string' ? JSON.parse(value) : value);
  } catch { /* Recover an unreadable marker from the server. */ }
  if (!choice) {
    await recordDisk.removeItem(key);
    return null;
  }
  const normalized = JSON.stringify(choice);
  if (raw !== normalized) await recordDisk.setItem(key, normalized);
  return normalized;
}

export async function bindRecords(id: string, previous: string | null) {
  if (replica?.id === id) return;
  await ordered(async () => {
    let damaged = new Map<string, string>();
    const raw = new Map(await recordDisk.multiGet(recordKeys, false, damaged));
    const resolutionKey = diskKey(id, activeResolutionKey);
    const lostScoped = new Map<string, string>();
    const [[, marker], [, selection], [, flagged], ...scoped] = await recordDisk.multiGet(
      [ownerKey, resolutionKey, unreadableKey(id), ...scopedKeys.map(key => diskKey(id, key))], false, lostScoped);
    const unreadable = new Set<string>();
    try {
      const listed: unknown = flagged === null ? [] : JSON.parse(flagged);
      if (Array.isArray(listed)) for (const key of listed) if (typeof key === 'string' && allowed.has(key)) unreadable.add(key);
    } catch { /* Damage that is still there is found again below. */ }
    // An unscoped value left by a previous build has no trustworthy owner.
    if (raw.get(activeResolutionKey) != null) await recordDisk.removeItem(activeResolutionKey);
    const switching = (marker ?? previous) !== id;
    if (switching) {
      raw.clear();
      mirrorKeys.forEach(k => raw.set(k, null));
      // The rows on disk belong to the previous account. Only this account's shadows count.
      damaged = new Map();
      const lost = new Map<string, string>();
      const saved = await recordDisk.multiGet(mirrorKeys.map(k => shadow(id, k)), false, lost);
      for (const [i, [shadowKey, data]] of saved.entries()) {
        if (lost.has(shadowKey)) damaged.set(mirrorKeys[i], lost.get(shadowKey)!);
        if (data !== null) {
          try {
            const parsed: unknown = JSON.parse(data);
            if (typeof parsed === 'string' || parsed === null) raw.set(mirrorKeys[i], parsed);
          } catch {
            console.warn(`[recordStorage] Ignoring corrupt shadow entry for ${mirrorKeys[i]}`);
            damaged.set(mirrorKeys[i], data);
          }
        }
      }
    }
    // Whatever is under the unscoped key has no trustworthy owner either.
    for (const [i, key] of scopedKeys.entries()) {
      const [shadowKey, value] = scoped[i];
      raw.set(key, value);
      damaged.delete(key);
      if (lostScoped.has(shadowKey)) damaged.set(key, lostScoped.get(shadowKey)!);
    }
    // Keep what could not be read before the shadows are removed or a store saves over the row.
    for (const [key, text] of damaged) {
      if (!allowed.has(key)) continue;
      unreadable.add(key);
      if (text) await quarantine(id, key, text);
    }
    if (damaged.size) await saveUnreadable(id, unreadable);
    if (switching) {
      const restored: [string, string][] = [];
      raw.forEach((v,k) => { if (v !== null && !ownerKeys.has(k)) restored.push([k,v]); });
      const absent = mirrorKeys.filter(k => raw.get(k) === null);
      if (absent.length) await recordDisk.multiRemove(absent);
      await recordDisk.multiSet([...restored,[ownerKey,id]]);
      await recordDisk.multiRemove(mirrorKeys.map(k => shadow(id,k)));
    }
    if (marker === null && previous === id) await recordDisk.setItem(ownerKey,id);
    raw.set(activeResolutionKey, await loadResolution(resolutionKey, selection));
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
      pendingDisk: new Map(),
      // Another row may have saved the recovery marker before this row's own copy succeeded.
      fromDisk: new Set([...raw].filter(([, value]) => value !== null).map(([key]) => key)),
      unreadable,
      unprotected: new Map(),
      sent: new Map(),
      unanswered: new Map(),
      requested: new Set(),
      broken: new Map(),
      rewritten: new Set(),
      owed: new Set(),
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
    const keys = allKeys.filter(k => k.startsWith(prefix) && k !== prefix + bucketRecord && !privateKey(k.slice(prefix.length)));
    const pairs = keys.length ? await ordered(() => recordDisk.multiGet(keys)) : [];
    if (replica !== r) return;
    for (const [storageKey, value] of pairs) {
      if (value) {
        try {
          const row = JSON.parse(value) as (Partial<Row> & { applied?: boolean }) | null;
          if (row && typeof row.record_key === 'string' && storageKey === prefix + row.record_key
            && typeof row.revision === 'number' && Number.isSafeInteger(row.revision) && row.revision > 0 && 'payload' in row) {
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
    await loadSent(r);
    if (replica !== r) return;
    // Reuse the first exchange's inventory for unopened account stores.
    r.initialKeys = allKeys;
    r.baseLoaded = true;
    for (const key of listeners.keys()) if (key.endsWith('-previous-v1') && r.base.has(key)) publish(key, null);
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

// Recovery keys stay opaque to the legacy mirror, even after an upgrade.
// Read the acknowledged rows without registering a new editable domain.
export function syncedRows(owner: string, keys: readonly string[]) {
  const r = replica;
  if (!r || r.id !== owner || !r.baseLoaded) throw new Error('Sync required');
  return keys.map(key => {
    const row = r.base.get(key);
    const domain = domainOf(key);
    if (allowed.has(domain)) {
      const raw = r.raw.get(domain);
      const value = domain === key ? (raw == null ? null : JSON.parse(raw)) : unpack(domain, raw ?? null)[key] ?? null;
      if (r.pendingDisk.has(domain) || !same(value, row?.payload ?? null)) {
        throw new Error('Unsynced edit');
      }
    }
    return row;
  });
}

export function recoveryRow(owner: string, key: string) {
  return replica?.id === owner ? replica.base.get(key) : undefined;
}

function refreshRecords(r: Replica) {
  for (const key of r.changed) {
    const raw = r.raw.get(key) ?? null;
    const entries = readRecords(key, raw, true);
    r.fromDisk.delete(key);
    if (!entries) markUnreadable(r, key, raw);
    // Only a daily domain holds more than one record. Looking through years of days for each of the others is slow.
    if (!isDailyRecord(key)) delete r.records[key];
    else for (const k of Object.keys(r.records)) if (domainOf(k) === key) delete r.records[k];
    Object.assign(r.records, entries);
    if (isDailyRecord(key) && entries) noteBroken(r, key, entries);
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

// A short page means the server sent every row this device didn't know, including the dropped revisions
// of each requested unreadable domain. Those domains are whole again; rescan them to send merged edits.
async function settleUnreadable(r: Replica): Promise<boolean> {
  if (r.unprotected.size) await ordered(() => payOwed(r));
  const done = [...r.requested].filter(key => r.unreadable.has(key));
  r.requested.clear();
  if (!done.length || replica !== r) return false;
  for (const key of done) {
    r.unreadable.delete(key);
    r.dirtyDomains.add(key);
  }
  try { await ordered(() => saveUnreadable(r.id, r.unreadable)); } catch { /* Marked again next start; harmless. */ }
  return true;
}

// An undo can restore the exact previous value. Remember the interrupted write across a restart
// so its acknowledgement doesn't look like a newer edit from another phone.
const undoRecords = new Set([
  'dayframe-daily-focus-v1', 'dayframe-today-folded', 'dayframe-today-order-v1', 'dayframe-habit-order-v1',
  'dayframe-task-links-v1', 'dayframe-day-type-v1', taskAppsKey, 'dayframe-dismissed-completions-v1',
  'dayframe-saved-filters-v1', 'dayframe-project-meta-v1',
]);
const rememberSubmission = (key: string) => undoRecords.has(key) || (domainOf(key) !== key && isDailyRecord(domainOf(key)));
async function loadSent(r: Replica) {
  const raw = await ordered(() => recordDisk.getItem(sentKey(r.id)));
  try {
    for (const [key, item] of Object.entries(JSON.parse(raw ?? '{}') as Record<string, Submission>)) {
      const domain = domainOf(key);
      if (!rememberSubmission(key) || !Number.isSafeInteger(item?.revision)) continue;
      if (domain === feedbackDomain) {
        const value = parseFeedback(key.slice(feedbackDomain.length + 1), item.value);
        if (value) r.sent.set(key, { revision: item.revision, value });
      } else if ((item.revision === (r.base.get(key)?.revision ?? 0) ||
          (item.revision === importedFeedback && isDailyRecord(domain) && (domain === rewriteKey || !r.base.has(key)))) && item.value !== undefined) {
        r.sent.set(key, item);
      }
    }
  } catch { /* Only the hint is lost. The merge then keeps both texts. */ }
}
const packSent = (r: Replica, sent: ReadonlyMap<string, Submission>): [string, string] =>
  [sentKey(r.id), JSON.stringify(Object.fromEntries(sent))];
const rememberSent = (r: Replica, added: ReadonlyMap<string, Submission>) => ordered(async () => {
  if (r.retryDownload) await r.retryDownload();
  const sent = new Map([...r.sent, ...added]);
  await recordDisk.multiSet([packSent(r, sent)]);
  r.sent = sent;
});
/** Runs inside the disk queue, in the same batch as the rows that settled these submissions. */
async function commitSettled(r: Replica, settled: ReadonlySet<string>, pairs: [string, string][]) {
  const left = new Map([...r.sent].filter(([key]) => !settled.has(key)));
  if (left.size !== r.sent.size) pairs.push(packSent(r, left));
  if (pairs.length) await recordDisk.multiSet(pairs);
  r.sent = left;
}

function mergeUnsettled(key: string, base: Json, local: Json, row: Row, sent?: Submission): Json | undefined {
  if (!sent || !isDailyRecord(domainOf(key))) return;
  const domain = domainOf(key), date = key.slice(domain.length + 1);
  if (domain !== feedbackDomain) {
    if (!row.payload || brokenDay(key, row.payload)) return;
    const untouched = sent.revision === importedFeedback && same(local, sent.value);
    if (domain === rewriteKey) {
      if (!untouched && !Array.isArray(sent.fileDeletes)) return;
      const here = parseRewriteDay(date, local), there = parseRewriteDay(date, row.payload);
      if (!here || !there) return;
      if (untouched) return importRewriteDay(there, here);
      // Another entry may have been written locally since import. Only a
      // deletion from the file must stand aside for unseen account writing.
      const deleted = new Set(sent.fileDeletes);
      const saved = new Set(rewriteEntries(there).map(rewriteId));
      const deletedIds = here.deletedIds?.filter(id => !deleted.has(id) || !saved.has(id));
      if (deletedIds && deletedIds.length !== here.deletedIds?.length) {
        return mergeRecord(key, base, { ...here, deletedIds }, row.payload);
      }
    } else if (untouched) return mergeRecord(key, base, row.payload, local);
    return;
  }
  const here = parseFeedback(date, local), value = parseFeedback(date, row.payload);
  const earlier = parseFeedback(date, sent.value);
  return here && value && earlier ? receiveFeedback(here, { revision: row.revision, value }, parseFeedback(date, base),
    { revision: sent.revision, value: earlier }) : undefined;
}

// A backup can be opened before the server's row for a day has been downloaded. That row stays the main text.
async function markImported(r: Replica, domain: string, raw: string) {
  await ensureBaseLoaded(r);
  const before = unpack(domain, r.raw.get(domain) ?? null);
  const added = new Map<string, Submission>();
  for (const [key, value] of Object.entries(unpack(domain, raw))) {
    if (!value || same(value, before[key]) || brokenDay(key, value)) continue;
    let prior = r.sent.get(key);
    if (!before[key] && !r.base.has(key) && !prior) {
      prior = { revision: importedFeedback, value };
      added.set(key, prior);
    }
    if (domain === rewriteKey) {
      const date = key.slice(domain.length + 1);
      const existing = new Set(parseRewriteDay(date, before[key])?.deletedIds);
      const ids = parseRewriteDay(date, value)?.deletedIds?.filter(id => !existing.has(id));
      if (ids?.length) {
        // Keep a real submission intact when the import follows an interrupted upload.
        const receipt = prior ?? { revision: importedFeedback, value: null };
        added.set(key, { ...receipt, fileDeletes: [...new Set([...(prior?.fileDeletes ?? []), ...ids])] });
      }
    }
  }
  if (added.size) await rememberSent(r, added);
}

function savePending(r: Replica) {
  const pending = [...r.pendingDisk];
  return ordered(async () => {
    if (r.retryDownload) await r.retryDownload();
    for (const [key, ticket] of pending) {
      if (r.pendingDisk.get(key) !== ticket) continue;
      const raw = r.raw.get(key) ?? null;
      if (r.owed.size || r.unprotected.has(key)) await payOwed(r, key);
      if (raw === null) await recordDisk.removeItem(diskKey(r.id, key));
      else await recordDisk.setItem(diskKey(r.id, key),raw);
      if (r.pendingDisk.get(key) === ticket) r.pendingDisk.delete(key);
    }
  });
}

/**
 * Puts what is still being typed, and anything a failed write left only in memory, on disk. Returns the values the disk
 * still refuses, so a backup holds them exactly when it is needed most.
 */
export async function saveRecordEdits(owner: string): Promise<[string, string | null][]> {
  const r = replica;
  if (r?.id !== owner) return [];
  flushRecordEditors();
  await queued;
  if (r.pendingDisk.size) await savePending(r).catch(() => {});
  return [...r.pendingDisk.keys()].map(key => [key, r.raw.get(key) ?? null]);
}

/** Lets a restart come: saves what the editors still hold back and waits for the disk. */
export async function settleRecords(): Promise<void> {
  flushRecordEditors();
  await queued;
}

// An exchange that carries changes, from the request until its answer is on disk.
let sending = false;

/**
 * Whether a restart now could lose an edit, or meet an answer whose request it no longer knows. What waits on disk to
 * be sent is safe: it is compared with its base again at the next start.
 */
export function recordsAtRisk(): boolean {
  return !replica || sending || replica.pendingDisk.size > 0 || replica.unanswered.size > 0 || refused.size > 0;
}

/** Tries a failed write again. An exchange does so first, but none runs offline or in the background, where the app may be killed next. */
export async function retryFailedSaves(owner: string): Promise<void> {
  const r = replica;
  if (r?.id === owner && r.pendingDisk.size) await savePending(r).catch(() => {});
}

type Exchange = (known: Record<string, number>, changes: Change[]) => Promise<Row[]>;

let exchangeQueue: Promise<unknown> = Promise.resolve();

// Serialize exchanges across background sync and manual sync so concurrent calls never race on dirty sets or base rows.
export function exchangeRecords(id: string, exchange: Exchange): Promise<boolean> {
  const run = exchangeQueue.then(() => exchangeRecordsOnce(id, exchange));
  exchangeQueue = run.catch(() => {}).finally(() => { sending = false; });
  return run;
}

// Re-read edited domains after the request, so typing during a download is merged against the version actually on screen.
async function exchangeRecordsOnce(id: string, exchange: Exchange): Promise<boolean> {
  const r = replica;
  if (!r || r.id !== id) throw new Error('Account storage is not ready');
  await queued;
  // Retry a local I/O failure before acknowledging that version to the server.
  if (r.pendingDisk.size) await savePending(r);
  if (r !== replica) return false;
  await ensureBaseLoaded(r);
  if (r !== replica) return false;
  let bucketError: unknown;
  // Load lazily. A corrupt bucket must not prevent other account records syncing.
  if (!r.bucket) {
    try { await accessBucket(id); } catch (error) { bucketError = error; }
  }
  for (const book of books) await book.prepare(r);
  r.initialKeys = undefined;
  if (replica !== r) return false;
  refreshRecords(r);

  const changes: Change[] = [];
  const bucket = r.bucket;
  const checkingBucket = bucket?.unconfirmed && !same(bucket.pending, bucket.unconfirmed);
  if (bucket?.pending && !checkingBucket) {
    bucket.unconfirmed ??= bucket.pending;
    changes.push({ key: bucketRecord, revision: bucket.revision, value: bucket.pending });
  }
  const pageRevisions: Record<string, number> = {};
  for (const book of books) book.collect(r, changes, pageRevisions);
  const remainingDirty: string[] = [];
  if (r.dirtyDomains.size > 0 || r.dirtyRecords.size > 0) {
    for (const domain of r.dirtyDomains) if (r.unreadable.has(domain)) r.requested.add(domain);
    for (const key of collectCandidateKeys(r)) {
      if (r.rewritten.delete(key)) {
        r.base.delete(key);
        delete r.known[key];
      }
      const row = r.base.get(key);
      const value = r.records[key] ?? null;
      // Send nothing this device could not read, not even an edit made on top of it. Pull the server's copy.
      if (r.unreadable.has(domainOf(key))) {
        r.requested.add(domainOf(key));
        if (row) delete r.known[key];
        continue;
      }
      // Never send what this device can't read. Pull the server's copy if that one is whole.
      if (r.broken.has(key)) {
        if (row && !brokenDay(key, row.payload)) delete r.known[key];
        continue;
      }
      // A downgrade may have applied the first entry but stripped its siblings
      // on disk. Pull the acknowledged day before submitting that legacy edit.
      if (domainOf(key) === rewriteKey && row?.payload && !same(value, row.payload)
        && !same(value, mergeRecord(key, row.payload, value, row.payload))) {
        delete r.known[key];
        continue;
      }
      // Clearing a memo writes empty content. Clearing a selection writes a dated object.
      if (value === null && preserveIfMissing.has(domainOf(key))) {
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
  // Never send a newer text while an older submission is unresolved: either could be the server's. Ask first.
  const asked: string[] = [];
  const restoreDirty = () => {
    for (const c of changes) if (c.key !== bucketRecord && !privateKey(c.key)) r.dirtyRecords.add(c.key);
    for (const key of [...remainingDirty, ...asked]) r.dirtyRecords.add(key);
  };
  const unsettled = new Map(r.sent);
  const tracked = changes.filter(change => rememberSubmission(change.key));
  if (tracked.length) {
    const sending = new Map<string, Submission>();
    for (const change of tracked) {
      const earlier = r.sent.get(change.key);
      if (!earlier) {
        sending.set(change.key, { revision: change.revision, value: change.value });
      } else if (!same(earlier.value, change.value) || (earlier.revision === importedFeedback && domainOf(change.key) !== feedbackDomain)) {
        asked.push(change.key);
        changes.splice(changes.indexOf(change), 1);
      }
    }
    try {
      if (sending.size) await rememberSent(r, sending);
    } catch (error) {
      // As with any other failed local save, nothing is sent until the disk works again.
      restoreDirty();
      throw error;
    }
    if (replica !== r) return false;
  }
  const hasMoreLocalChanges = remainingDirty.length > 0;

  for (const change of changes) if (change.key !== bucketRecord && !privateKey(change.key)) {
    const { key, revision, value } = change;
    r.unanswered.set(key, [...(r.unanswered.get(key) ?? []).filter(c => c.revision !== revision || !same(c.value, value)).slice(-7), change]);
  }
  let rows: Row[];
  try {
    const known = { ...r.known, ...pageRevisions };
    if (bucket?.revision) known[bucketRecord] = bucket.revision;
    sending = changes.length > 0;
    rows = await exchange(known, changes);
    if (replica === r && checkingBucket && rows.length < PAGE_LIMIT && !rows.some(row => row.record_key === bucketRecord)) {
      // No previous upload arrived. Retire its hint on disk before risking another lost reply.
      await accessBucket(id, current => ({ ...current, unconfirmed: undefined }));
    }
  } catch (error) {
    restoreDirty();
    throw error;
  }
  if (replica !== r) return false;
  // A short page settles even an edit undone back to the base, for which there was nothing new to send.
  const settledSent = new Set(rows.length < PAGE_LIMIT ? unsettled.keys() : []);
  if (!rows.length) {
    r.unanswered.clear();
    restoreDirty();
    if (settledSent.size) await ordered(() => commitSettled(r, settledSent, []));
    const checking = books.filter(book => book.get(r).checking.size);
    if (checking.length) await ordered(async () => {
      for (const book of checking) await book.receive(r, rows);
    });
    const settled = await settleUnreadable(r);
    if (bucketError) throw bucketError;
    return settled || asked.length > 0 || checking.length > 0 || !!checkingBucket;
  }

  for (const key of [...remainingDirty, ...asked]) r.dirtyRecords.add(key);
  const hadConcurrentEdit = r.changed.size > 0 || r.dirtyDomains.size > 0;
  refreshRecords(r);
  const nextRecords = { ...r.records };
  const touched = new Set<string>();
  const sent = new Map(changes.map(c => [c.key,c]));
  const returnedKeys = new Set<string>();
  const replaced: Record<string, Json> = {};
  let hasUnpushedMerged = false;

  for (const row of rows) {
    const key = row.record_key;
    returnedKeys.add(key);
    const domain = domainOf(key);
    if (!allowed.has(domain) || isDailyRecord(key)) continue;
    const broken = r.broken.has(key);
    const current = broken ? null : nextRecords[key] ?? null;
    // Written over while this exchange was on its way: the row merges now, without the old base.
    const lost = r.rewritten.delete(key) || broken;
    // What this device sent itself is common to both sides, even when the reply was lost and it was edited since. The
    // same value at any other revision was written elsewhere.
    const earlier = unsettled.get(key);
    const ours = (earlier && row.revision === earlier.revision + 1 && same(earlier.value, row.payload))
      || r.unanswered.get(key)?.some(c => row.revision === c.revision + 1 && same(c.value,row.payload));
    // An unreadable domain has no trustworthy base. Merge as with an unknown device: absence takes the server's copy.
    const base = lost || r.unreadable.has(domain) ? null
      : ours ? row.payload : (r.base.get(key)?.payload ?? null);
    const merged = mergeUnsettled(key, base, current, row, unsettled.get(key)) ?? mergeRecord(key, base, current, row.payload);
    settledSent.add(key);
    if (key === mistakeMemoKey && typeof current === 'string' && current && current !== merged) {
      // Keep the old client's row a string; save the displaced text in the same disk batch.
      const copies = memoCopies(nextRecords[legacyMemoCopiesKey], [current]);
      if (!same(copies, nextRecords[legacyMemoCopiesKey])) {
        nextRecords[legacyMemoCopiesKey] = copies;
        touched.add(legacyMemoCopiesKey);
        r.dirtyRecords.add(legacyMemoCopiesKey);
      }
    }
    if (broken) replaced[key] = nextRecords[key];
    else if (current !== null && brokenDay(key, row.payload)) {
      // The server's row is the one that can't be read. Merging can drop parts of either side.
      replaced[key] = current;
      r.owed.add({ domain, raw: pack(domain, { [key]: row.payload })!, keys: [] });
    }
    if (broken || !same(merged,current)) {
      nextRecords[key] = merged;
      touched.add(domain);
    }
    if (!same(merged, row.payload) && !(merged === null && preserveIfMissing.has(domain))) {
      r.dirtyRecords.add(key);
      hasUnpushedMerged = true;
    }
  }
  if (rows.length >= PAGE_LIMIT) {
    for (const c of changes) {
      if (c.key !== bucketRecord && !privateKey(c.key) && !returnedKeys.has(c.key)) r.dirtyRecords.add(c.key);
    }
  }

  // Queue all disk writes before publishing, so an edit triggered by a subscriber is always later.
  const updates = [...touched].map(k => [k, pack(k,nextRecords)] as const);
  const incomingBucket = rows.find(row => row.record_key === bucketRecord);
  const mirrorRows = rows.filter(row => row !== incomingBucket && !privateKey(row.record_key));
  for (const domain of new Set(Object.keys(replaced).map(domainOf))) {
    r.owed.add({ domain, raw: pack(domain, replaced)!, keys: [] });
  }
  const ticket = Symbol();
  const saveDownload = async () => {
    await payOwed(r);
    const pairs: [string,string][] = [];
    const removes: string[] = [];
    for (const [key,raw] of updates) {
      if (raw === null) removes.push(diskKey(id, key));
      else pairs.push([diskKey(id, key),raw]);
    }
    if (removes.length) await recordDisk.multiRemove(removes);
    // Commit the visible values and their acknowledged revisions in one
    // Android multiSet. A restart between separate writes used to look like
    // an offline edit of a just-downloaded calendar or weekly memo.
    for (const row of mirrorRows) pairs.push([
      basePrefix(id) + row.record_key,
      JSON.stringify(needsAppliedMarker(row.record_key) ? { ...row, applied: true } : row),
    ]);
    await commitSettled(r, settledSent, pairs);
    r.retryDownload = undefined;
    for (const [key] of updates) if (r.pendingDisk.get(key) === ticket) r.pendingDisk.delete(key);
    for (const row of mirrorRows) {
      r.base.set(row.record_key,row);
      r.known[row.record_key] = row.revision;
      r.unanswered.delete(row.record_key);
      if (replica === r && row.record_key.endsWith('-previous-v1')) publish(row.record_key, null);
    }
  };
  const persisted = ordered(async () => {
    if (updates.length) r.retryDownload = saveDownload;
    await saveDownload();
    for (const book of books) await book.receive(r, rows);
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
  for (const domain of touched) if (isDailyRecord(domain)) noteBroken(r, domain, nextRecords);
  for (const [key,raw] of updates) {
    r.raw.set(key,raw);
    r.pendingDisk.set(key, ticket);
    publish(key,raw);
  }
  await persisted;
  if (replica !== r) return false;
  // After a complete answer, whatever did not come back never reached the server.
  if (rows.length < PAGE_LIMIT) r.unanswered.clear();
  const settled = rows.length < PAGE_LIMIT && await settleUnreadable(r);
  if (bucketError) throw bucketError;
  return settled
    || hasMoreLocalChanges
    || !!r.bucket?.pending
    || books.some(book => book.pending(r))
    || rows.length >= PAGE_LIMIT
    || hasUnpushedMerged
    || hadConcurrentEdit
    || r.dirtyDomains.size > 0
    || r.dirtyRecords.size > 0;
}
