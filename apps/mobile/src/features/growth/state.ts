import { object, validIds } from '../bucket/list.ts';
import type { recordDisk } from '../sync/disk.ts';
import { same } from '../sync/records.ts';

import { emptyPage, isGrowthKey, type Item, keyOf, type Page, readPage } from './model.ts';

// Account-local pages carry their own acknowledgement. An old client's account-sync/base
// cache is never proof that it read the page. A single SQLite batch commits each edit.
type ReplicaPage = {
  revision: number;
  base?: Page;
  pending?: Page;
  // A submitted edit may have been accepted even if its response never arrived.
  // Only needed if a second edit is saved before that acknowledgement.
  unconfirmed?: Page;
  imported?: string[];
  blocked?: string[];
};
export type Book = ReadonlyMap<string, ReplicaPage>;
export type Change = { key: string; revision: number; value: Page };
export type Incoming = { record_key: string; revision: number; payload: unknown };
export const growthPrefix = (owner: string) => 'local/growth-v1/' + encodeURIComponent(owner) + '/';
export const current = (row?: ReplicaPage) => row?.pending ?? row?.base ?? emptyPage();
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const protection = '.protected';
export async function loadBook(owner: string, disk: typeof recordDisk, blocked = new Set<string>()): Promise<Book> {
  const prefix = growthPrefix(owner);
  const keys = (await disk.getAllKeys()).filter(key => key.startsWith(prefix));
  const book = new Map<string, ReplicaPage>();
  if (!keys.length) return book;
  for (const [name, raw] of await disk.multiGet(keys, true)) {
    const key = name.slice(prefix.length);
    const row = raw && JSON.parse(raw);
    if (key === protection) {
      if (!validIds(row) || !row.every(isGrowthKey)) throw new Error('Unreadable protection');
      for (const name of row) blocked.add(name);
      continue;
    }
    if (!isGrowthKey(key) || !object(row) || row.version !== 1 || typeof row.revision !== 'number'
      || Object.keys(row).some(k => !['version', 'revision', 'base', 'pending', 'unconfirmed', 'imported', 'blocked'].includes(k))
      || !Number.isSafeInteger(row.revision) || row.revision < 0
      || (!row.base && !row.pending && !(validIds(row.blocked) && row.blocked.length))
      || (row.revision === 0) !== (row.base === undefined) || (row.imported !== undefined && !validIds(row.imported))
      || (row.blocked !== undefined && !validIds(row.blocked))) throw new Error('Unreadable growth data');
    if (row.base !== undefined) readPage(key, row.base);
    if (row.pending !== undefined) readPage(key, row.pending);
    if (row.unconfirmed !== undefined) readPage(key, row.unconfirmed);
    const page = row as ReplicaPage;
    // A process stop can lose the reply to a successful compare-and-set. The
    // first edit after restart is based on this exact pending value. Remember
    // it until the next reply, writing it only alongside an actual edit.
    if (page.pending) page.unconfirmed ??= page.pending;
    book.set(key, page);
  }
  return book;
}

export async function writeBook(owner: string, disk: typeof recordDisk, before: Book, after: Book, blocked?: Set<string>) {
  const pairs: [string, string][] = [];
  if (blocked) pairs.push([growthPrefix(owner) + protection, JSON.stringify([...blocked])]);
  for (const [key, row] of after) {
    if (row !== before.get(key)) pairs.push([growthPrefix(owner) + key, JSON.stringify({ ...row, version: 1 })]);
  }
  if (pairs.length) await disk.multiSet(pairs);
}

// Persist the uncertain parent in the same batch as the user's edit. No extra
// writes for normal sends, unchanged pages, or a restart with no intervening edit.
export function duringExchange(before: Book, edited: Book, sent?: Map<string, Change>): Book {
  if (!sent?.size || before === edited) return edited;
  let result: Map<string, ReplicaPage> | undefined;
  for (const [key, change] of sent) {
    const row = edited.get(key);
    if (!row || row === before.get(key) || row.revision !== change.revision || row.unconfirmed) continue;
    result ??= new Map(edited);
    result.set(key, { ...row, unconfirmed: change.value, pending: current(row) });
  }
  return result ?? edited;
}

export class Changed extends Error {}

function pending(row: ReplicaPage, value: Page): ReplicaPage {
  return { ...row, pending: same(row.base, value) ? undefined : value };
}

// Compare to the actual item the editor opened, not merely the page revision.
export function update(book: Book, before: Item | undefined, after: Item | undefined): Book {
  const item = before ?? after;
  if (!item || (after && (item.id !== after.id || keyOf(item) !== keyOf(after)))) throw new Changed();
  if (before?.kind === 'entry' && after?.kind === 'entry' && before.practiceId !== after.practiceId) throw new Changed();
  const key = keyOf(item);
  const row = book.get(key) ?? { revision: 0 };
  const page = current(row);
  const previous = page.items.find(v => v.id === item.id);
  if (!same(previous, before) || page.deletedIds.includes(item.id) || row.blocked?.includes(item.id)) throw new Changed();
  const items = page.items.filter(v => v.id !== item.id);
  const next: Page = { ...page, items };
  if (after) items.push(clean(after));
  else {
    next.deletedIds = [...page.deletedIds, item.id];
    if (page.copies) next.copies = page.copies.filter(v => v.id !== item.id);
  }
  // Keep a deliberate undo until the server has confirmed which version it holds.
  // An owner edit to a file addition is now real work. Preserve it in the
  // normal conflict path if the original ID is found on another device.
  const imported = row.imported?.filter(id => id !== item.id);
  return new Map(book).set(key, { ...row, imported, pending: readPage(key, next) });
}

const index = (page: Page) => new Map(page.items.map(v => [v.id, v]));
export function mergePage(row: ReplicaPage, remote: Page, submitted?: Page): Page {
  const local = current(row);
  if (same(submitted, remote) || same(row.unconfirmed, remote)) return local;
  if (!row.pending || same(local, remote)) return remote;
  const base = index(row.base ?? emptyPage());
  const imported = new Set(row.imported);
  const deleted = new Set([...remote.deletedIds, ...local.deletedIds]);
  const incoming = index(remote);
  const copies = [...(remote.copies ?? [])];
  for (const copy of local.copies ?? []) if (!copies.some(v => same(v, copy))) copies.push(copy);
  for (const here of local.items) {
    const there = incoming.get(here.id);
    if (deleted.has(here.id)) continue;
    if (!there) { incoming.set(here.id, here); continue; }
    const old = base.get(here.id);
    if (same(here, there) || same(old, here) || imported.has(here.id)) continue;
    if (same(old, there) || (there.kind === 'entry' && there.pending)) {
      incoming.set(here.id, here);
      continue;
    }
    if (here.kind === 'entry' && here.pending) continue;
    // Keep a simultaneous alternative, without counting the same practice twice.
    const winner = here.updatedAt > there.updatedAt ? here : there;
    incoming.set(here.id, winner);
    const other = winner === here ? there : here;
    if (!copies.some(v => same(v, other))) copies.push(other);
  }
  const items = [...incoming.values()].filter(item => !deleted.has(item.id));
  const kept = copies.filter(v => !deleted.has(v.id) && !same(incoming.get(v.id), v));
  return { version: 1, items, deletedIds: [...deleted], ...(kept.length ? { copies: kept } : {}) };
}

export function receivePages(book: Book, rows: Incoming[], sent: Map<string, Change>): Book {
  const next = new Map(book);
  for (const row of rows) {
    const key = row.record_key;
    const previous = next.get(key) ?? { revision: 0 };
    if (!Number.isSafeInteger(row.revision) || row.revision <= previous.revision) throw new Error('Invalid growth revision');
    const base = readPage(key, row.payload);
    const seen = new Set([...base.items.map(v => v.id), ...base.deletedIds]);
    const merged = mergePage(previous, base, sent.get(key)?.value);
    next.set(key, pending({
      revision: row.revision, base,
      blocked: previous.blocked?.filter(id => !seen.has(id)),
      imported: previous.imported?.filter(id => !seen.has(id)),
    }, merged));
  }
  return next;
}

// Files are additive. A file tombstone never deletes a stored item, even one
// not downloaded yet. Imported IDs yield to the matching server version.
export function importPage(book: Book, key: string, file: Page): Book {
  const row = book.get(key) ?? { revision: 0 };
  const page = current(row);
  const known = new Set([...page.deletedIds, ...page.items.map(v => v.id), ...(row.blocked ?? [])]);
  const additions = file.items.filter(v => !known.has(v.id));
  const blocked = file.deletedIds.filter(id => !known.has(id));
  if (!additions.length && !blocked.length) return book;
  const imported = additions.map(v => v.id);
  const copies = [...(page.copies ?? []), ...(file.copies ?? []).filter(item => imported.includes(item.id))];
  const value = { ...page, items: [...page.items, ...additions], ...(copies.length ? { copies } : {}) };
  const updated = { ...row, blocked: [...(row.blocked ?? []), ...blocked], imported: [...(row.imported ?? []), ...imported] };
  return new Map(book).set(key, additions.length ? pending(updated, value) : updated);
}

export function exportPages(book: Book): Record<string, string> {
  return Object.fromEntries([...book].map(([key, row]) => {
    const page = current(row);
    return [key, JSON.stringify({ ...page, deletedIds: [...page.deletedIds, ...(row.blocked ?? [])] })];
  }));
}
