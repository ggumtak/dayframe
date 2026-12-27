import { object, validIds } from '../bucket/list.ts';

import type { recordDisk } from './disk.ts';
import type { Json } from './records.ts';

// Account-local pages carry their own acknowledgement. An old client's account-sync/base
// cache is never proof that it read the page. A single SQLite batch commits each edit.
export type ReplicaPage<Page> = {
  revision: number;
  base?: Page;
  pending?: Page;
  // A submitted edit may have been accepted even if its response never arrived.
  // Only needed if a second edit is saved before that acknowledgement.
  unconfirmed?: Page;
  imported?: string[];
  blocked?: string[];
};
export type Book<Page> = ReadonlyMap<string, ReplicaPage<Page>>;
export type Change<Page> = { key: string; revision: number; value: Page };
export type Incoming = { record_key: string; revision: number; payload: unknown };

export function pageStore<Page extends Json>(prefixFor: (owner: string) => string, matches: (key: string) => boolean,
  readPage: (key: string, raw: unknown) => Page,
  receivePages: (book: Book<Page>, rows: Incoming[], sent: Map<string, Change<Page>>, blocked?: Set<string>) => Book<Page>) {
  const protection = '.protected';
  /** One row from the disk, checked whole. Throws what this version cannot read. */
  function readRow(key: string, raw: string): ReplicaPage<Page> {
    const row = JSON.parse(raw);
    if (!matches(key) || !object(row) || row.version !== 1 || typeof row.revision !== 'number'
      || Object.keys(row).some(k => !['version', 'revision', 'base', 'pending', 'unconfirmed', 'imported', 'blocked'].includes(k))
      || !Number.isSafeInteger(row.revision) || row.revision < 0
      || (!row.base && !row.pending && !(validIds(row.blocked) && row.blocked.length))
      || (row.revision === 0) !== (row.base === undefined) || (row.imported !== undefined && !validIds(row.imported))
      || (row.blocked !== undefined && !validIds(row.blocked))) throw new Error('Unreadable account data');
    if (row.base !== undefined) readPage(key, row.base);
    if (row.pending !== undefined) readPage(key, row.pending);
    if (row.unconfirmed !== undefined) readPage(key, row.unconfirmed);
    return row as ReplicaPage<Page>;
  }
  async function loadBook(owner: string, disk: typeof recordDisk, blocked = new Set<string>(), inventory?: readonly string[], _damaged?: Set<string>): Promise<Book<Page>> {
    const prefix = prefixFor(owner);
    const keys = (inventory ?? await disk.getAllKeys()).filter(key => key.startsWith(prefix));
    const book = new Map<string, ReplicaPage<Page>>();
    if (!keys.length) return book;
    for (const [name, raw] of await disk.multiGet(keys, true)) {
      const key = name.slice(prefix.length);
      if (key === protection) {
        const row = raw && JSON.parse(raw);
        if (!validIds(row) || !row.every(matches)) throw new Error('Unreadable protection');
        for (const name of row) blocked.add(name);
        continue;
      }
      const page = readRow(key, raw ?? 'null');
      // A process stop can lose the reply to a successful compare-and-set. The
      // first edit after restart is based on this exact pending value. Remember
      // it until the next reply, writing it only alongside an actual edit.
      if (page.pending) page.unconfirmed ??= page.pending;
      book.set(key, page);
    }
    return book;
  }

  function writes(owner: string, before: Book<Page>, after: Book<Page>, blocked?: Set<string>) {
    const pairs: [string, string][] = [];
    if (blocked) pairs.push([prefixFor(owner) + protection, JSON.stringify([...blocked])]);
    for (const [key, row] of after) {
      if (row !== before.get(key)) pairs.push([prefixFor(owner) + key, JSON.stringify({ ...row, version: 1 })]);
    }
    return pairs;
  }

  async function writeBook(owner: string, disk: typeof recordDisk, before: Book<Page>, after: Book<Page>, blocked?: Set<string>) {
    const pairs = writes(owner, before, after, blocked);
    if (pairs.length) await disk.multiSet(pairs);
  }

  // Persist the uncertain parent in the same batch as the user's edit. No extra
  // writes for normal sends, unchanged pages, or a restart with no intervening edit.
  function duringExchange(before: Book<Page>, edited: Book<Page>, sent?: Map<string, Change<Page>>): Book<Page> {
    if (!sent?.size || before === edited) return edited;
    let result: Map<string, ReplicaPage<Page>> | undefined;
    for (const [key, change] of sent) {
      const row = edited.get(key);
      if (!row || row === before.get(key) || row.revision !== change.revision || row.unconfirmed) continue;
      result ??= new Map(edited);
      result.set(key, { ...row, unconfirmed: change.value, pending: row.pending ?? row.base });
    }
    return result ?? edited;
  }

  return { prefixFor, matches, readPage, readRow, receivePages, loadBook, writeBook, writes, duringExchange };
}

// The fast path is a single batch. Isolate bad local pages on failure only.
// A remote copy must never overwrite an unreadable local pending edit.
// With `rebuildList`, a broken `.protected` list alone doesn't close the store. It only repeats what is found again:
// a damaged row right here, a newer row when the next exchange returns it (an edit on it is refused by its revision).
export function isolatedPages<Page extends Json>(pages: ReturnType<typeof pageStore<Page>>, rebuildList = false): typeof pages {
  return {
    ...pages,
    async loadBook(owner, disk, blocked = new Set<string>(), inventory, damaged = new Set<string>()) {
      const prefix = pages.prefixFor(owner);
      const keys = (inventory ?? await disk.getAllKeys()).filter(k => k.startsWith(prefix));
      async function read(keys: readonly string[]): Promise<Book<Page>> {
        try { return await pages.loadBook(owner, disk, blocked, keys); }
        catch (error) {
          if (keys.length < 2) {
            const key = keys[0]?.slice(prefix.length);
            if (rebuildList && key === '.protected') return new Map();
            if (!key || !pages.matches(key)) throw error;
            damaged.add(key);
            blocked.add(key);
            return new Map();
          }
          const mid = Math.floor(keys.length / 2);
          const left = await read(keys.slice(0, mid));
          return new Map([...left, ...await read(keys.slice(mid))]);
        }
      }
      return read(keys);
    },
  };
}
