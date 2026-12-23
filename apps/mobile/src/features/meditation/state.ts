import { defaults, type Meditation, meditationKey as key, readMeditation } from '../../../../../packages/shared/meditation.ts';
import { type Book, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';

export * from '../../../../../packages/shared/meditation.ts';

export const meditationPrefix = (owner: string) => 'local/meditation-v1/' + encodeURIComponent(owner) + '/';
export function settings(book?: Book<Meditation> | null) {
  const row = book?.get(key);
  return readMeditation(key, row?.pending ?? row?.base ?? defaults);
}

export function changeSettings(book: Book<Meditation>, patch: Partial<Meditation>): Book<Meditation> {
  const value = readMeditation(key, { ...settings(book), ...patch, ...(patch.completionTarget && { bindingConflict: false }) });
  if (book.has(key) && same(value, settings(book))) return book;
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending: value });
}

const conflicts = new Set<() => void>();
export function onSettingConflict(fn: () => void) {
  conflicts.add(fn);
  return () => { conflicts.delete(fn); };
}

export function mergeSettings(before: Meditation, local: Meditation, server: Meditation) {
  before = readMeditation(key, before);
  local = readMeditation(key, local);
  server = readMeditation(key, server);
  const next = { ...server };
  for (const field of ['durationMinutes', 'intervalBellMinutes', 'fadeAfterMinutes', 'soundVolume', 'bellVolume', 'endBell', 'soundId'] as const) {
    if (local[field] === before[field] || local[field] === server[field]) continue;
    if (server[field] === before[field]) Object.assign(next, { [field]: local[field] });
    else conflicts.forEach(fn => fn());
  }
  const binding = (s: Meditation) => ({ completionTarget: s.completionTarget, bindingConflict: s.bindingConflict });
  if (!same(binding(local), binding(before)) && !same(binding(local), binding(server))) {
    if (same(binding(server), binding(before))) Object.assign(next, binding(local));
    else Object.assign(next, { completionTarget: { kind: 'none' }, bindingConflict: true });
  }
  return next;
}

export const meditationPages = pageStore<Meditation>(meditationPrefix, k => k === key, readMeditation, (book, rows, sent) => {
  const next = new Map(book);
  for (const { revision, record_key, payload } of rows) {
    const prior = next.get(key);
    if (!Number.isSafeInteger(revision) || revision <= (prior?.revision ?? 0)) throw new Error('Invalid revision');
    const base = readMeditation(record_key, payload);
    let pending = prior?.pending;
    if (pending && !same(sent.get(key)?.value, base) && !same(prior?.unconfirmed, base)) {
      pending = mergeSettings(prior?.base ?? defaults, pending, base);
    }
    next.set(key, { revision, base, pending: same(pending, base) ? undefined : pending });
  }
  return next;
});

export function exportMeditation(book: Book<Meditation>): Record<string, string> {
  return book.has(key) ? { [key]: JSON.stringify(settings(book)) } : {};
}
export function importMeditation(book: Book<Meditation>, raw: string) {
  if (book.has(key)) return book;
  return changeSettings(book, { ...readMeditation(key, JSON.parse(raw)), completionTarget: { kind: 'none' } });
}
