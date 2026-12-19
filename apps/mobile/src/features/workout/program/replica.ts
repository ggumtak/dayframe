import {
  byteLimit, bytesOf, encodeProgramPage, indexKey, isProgramKey, ProgramError, type ProgramPage, programKeyKind,
  programLimits, readProgramPage,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { mergeProgramPages } from '../../../../../../packages/shared/workoutProgramMerge.ts';
import { type Book, type Change, type Incoming, pageStore, type ReplicaPage } from '../../sync/pages.ts';

export type ProgramBook = Book<string>;
export const programLiveKey = '.active';
export const programDiskPrefix = (owner: string) => 'local/workout-program-v1/' + encodeURIComponent(owner) + '/';
const matches = (key: string) => key === programLiveKey || isProgramKey(key);
const latest = (row: ReplicaPage<string>) => row.pending ?? row.base;
const decoded = new WeakMap<ReplicaPage<string>, ProgramPage>();
const sizes = new WeakMap<ReplicaPage<string>, number>();

// The disk envelope and exchange only see an opaque string. No decoding the
// template or history during account binding or an ordinary incoming sync.
function opaque(key: string, value: unknown) {
  if (!matches(key) || typeof value !== 'string' || !value || value.length > byteLimit(key)) throw new ProgramError();
  return value;
}

export function pageOf(book: ProgramBook, key: string): ProgramPage | undefined {
  const row = book.get(key);
  if (!row) return;
  let value = decoded.get(row);
  if (!value) {
    value = readProgramPage(key, opaque(key, latest(row)));
    decoded.set(row, value);
  }
  return value;
}

function size(row: ReplicaPage<string>) {
  let n = sizes.get(row);
  if (n === undefined) {
    n = bytesOf(latest(row)!);
    sizes.set(row, n);
  }
  return n;
}

export function checkQuota(book: ProgramBook) {
  let bytes = 0, pages = 0, templates = 0;
  for (const [key, row] of book) {
    if (key === programLiveKey) continue;
    if (programKeyKind(key) === 'template') templates++;
    const length = size(row);
    bytes += length;
    if (++pages > programLimits.pages || templates > programLimits.templates || length > byteLimit(key) ||
        bytes > programLimits.accountBytes) throw new ProgramError('limit');
  }
}

export function writePage(book: ProgramBook, key: string, page: ProgramPage): ProgramBook {
  // The previous format must be understood before it can be replaced.
  const prior = book.get(key);
  if (prior) pageOf(book, key);
  const pending = encodeProgramPage(key, page);
  if (prior && latest(prior) === pending) return book;
  if (prior && programKeyKind(key) === 'template') throw new ProgramError('conflict');
  const row = { revision: 0, ...prior, pending };
  const next = new Map(book).set(key, row);
  checkQuota(next);
  return next;
}

// Do not advertise a cursor or new import before its data survives a separate
// exchange, including when a batch or the response is truncated.
export function canSendProgramPage(key: string, book: ProgramBook, blocked?: ReadonlySet<string>) {
  if (key === programLiveKey) return false;
  if (key === indexKey && (blocked?.size || [...book].some(([k, row]) =>
    k !== indexKey && k !== programLiveKey && row.pending))) return false;
  // Recheck an unsent local edit recovered from disk. Remote-only pages stay lazy.
  try { return !!pageOf(book, key); } catch { return false; }
}

function receive(book: ProgramBook, incoming: Incoming[], sent: Map<string, Change<string>>, blocked?: Set<string>): ProgramBook {
  const next = new Map(book);
  for (const { record_key: key, revision, payload } of incoming) {
    const prior = next.get(key);
    try {
      if (!isProgramKey(key) || !Number.isSafeInteger(revision) || revision <= (prior?.revision ?? 0)) throw new ProgramError();
      const base = opaque(key, payload);
      let pending = prior?.pending;
      const accepted = sent.get(key)?.value === base || prior?.unconfirmed === base;
      if (!pending && prior?.base && prior.base !== base && programKeyKind(key) === 'template') {
        // A published template is immutable. Don't rebind every historical
        // reference to unrelated plan data if a writer reuses an ID.
        let previous: ProgramPage | undefined;
        try { previous = pageOf(next, key); } catch { /* A corrected unreadable template can be pulled. */ }
        if (previous) mergeProgramPages(undefined, previous, readProgramPage(key, base));
      }
      if (pending && pending !== base && !accepted) {
        const ancestor = prior?.base ? readProgramPage(key, prior.base) : undefined;
        const remote = readProgramPage(key, base);
        const merged = mergeProgramPages(ancestor, pageOf(next, key)!, remote);
        pending = merged === remote ? base : encodeProgramPage(key, merged);
      }
      next.set(key, pending && pending !== base ? { revision, base, pending } : { revision, base });
      checkQuota(next);
    } catch {
      // Preserve the exact local parent and unsent child. Quarantining only
      // this key also lets later pages and unrelated account data make progress.
      if (prior) next.set(key, prior);
      else next.delete(key);
      if (!blocked) throw new ProgramError('conflict');
      blocked.add(key);
    }
  }
  return next;
}

export const programPages = pageStore(programDiskPrefix, matches, opaque, receive);
