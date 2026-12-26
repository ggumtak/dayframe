import {
  byteLimit, bytesOf, encodeProgramDraft, encodeProgramPage, indexKey, isProgramKey, ProgramError, type ProgramPage, programKeyKind,
  programLimits, readProgramDraft, readProgramPage,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { mergeProgramPages } from '../../../../../../packages/shared/workoutProgramMerge.ts';
import { type Book, type Change, type Incoming, pageStore, type ReplicaPage } from '../../sync/pages.ts';
import { resumeMemos, writingPrefix } from '../memoDraft.ts';
import { importedDeletions, keepAccountRows } from '../restore.ts';

export type ProgramBook = Book<string>;
export const programLiveKey = '.active';
export const programDiskPrefix = (owner: string) => 'local/workout-program-v1/' + encodeURIComponent(owner) + '/';
const matches = (key: string) => key === programLiveKey || isProgramKey(key);
const latest = (row: ReplicaPage<string>) => row.pending ?? row.base;
const decoded = new WeakMap<ReplicaPage<string>, ProgramPage>();
const unreadable = new WeakSet<ReplicaPage<string>>();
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
    try {
      value = readProgramPage(key, opaque(key, latest(row)));
    } catch (error) {
      unreadable.add(row);
      throw error;
    }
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

export function writePage(book: ProgramBook, key: string, page: ProgramPage, restoring = false): ProgramBook {
  // The previous format must be understood before it can be replaced.
  const prior = book.get(key);
  const before = pageOf(book, key);
  const pending = encodeProgramPage(key, page);
  if (prior && latest(prior) === pending) return book;
  if (prior && programKeyKind(key) === 'template') throw new ProgramError('conflict');
  const imported = 'rows' in page
    ? importedDeletions(before && 'rows' in before ? before.rows : [], page.rows, prior?.imported, restoring)
    : key === indexKey && restoring && (!prior || prior.imported?.includes(key)) ? [key] : undefined;
  const row = { revision: 0, ...prior, pending, imported };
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
  // Templates were validated at import. Retry only create-if-absent writes,
  // never an update, without decoding a workbook on the startup path.
  if (programKeyKind(key) === 'template') {
    const row = book.get(key);
    return !!row?.pending && !row.revision && !row.base && !unreadable.has(row) && size(row) <= byteLimit(key);
  }
  // Recheck mutable unsent edits recovered from disk.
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
      if (programKeyKind(key) === 'template') {
        // Never merge an immutable template. Only allow a replacement for
        // a remote value already found unreadable during explicit access.
        if (prior && latest(prior) !== base && (pending || !unreadable.has(prior))) throw new ProgramError('conflict');
      } else if (pending && pending !== base && !accepted) {
        const ancestor = prior?.base ? readProgramPage(key, prior.base) : undefined;
        const remote = readProgramPage(key, base);
        const local = pageOf(next, key)!;
        const value = prior?.imported && 'rows' in local && 'rows' in remote
          ? { ...local, rows: keepAccountRows(local.rows, remote.rows, prior.imported) } : local;
        const merged = mergeProgramPages(ancestor, value, remote, prior?.imported?.includes(key));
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

export const programJournalKey = 'program-live';
const pages = pageStore(programDiskPrefix, matches, opaque, receive);
export const programPages: typeof pages = {
  ...pages,
  async loadBook(owner, disk, blocked) {
    const book = await pages.loadBook(owner, disk, blocked);
    const active = book.get(programLiveKey);
    if (!active?.pending || active.pending === 'null' || active.revision || blocked?.has(programLiveKey)) return book;
    const key = writingPrefix(owner) + programJournalKey;
    const raw = await disk.getStrict(key);
    if (!raw) return book;
    // Only an interrupted memo needs replay. Never touch a program template.
    let pending: string;
    try {
      const live = readProgramDraft(active.pending);
      if (!live.program) return book;
      const draft = resumeMemos(live.draft, raw);
      pending = encodeProgramDraft({ ...live, draft });
    } catch { return book; }
    const next = new Map(book).set(programLiveKey, { revision: 0, pending });
    await pages.writeBook(owner, disk, book, next);
    await disk.removeItem(key).catch(() => {});
    return next;
  },
  async writeBook(owner, disk, before, after, blocked) {
    await pages.writeBook(owner, disk, before, after, blocked);
    if (before.get(programLiveKey) !== after.get(programLiveKey) && after.get(programLiveKey)?.pending === 'null') {
      await disk.removeItem(writingPrefix(owner) + programJournalKey).catch(() => {});
    }
  },
};
