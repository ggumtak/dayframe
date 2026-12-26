import {
  defaultPlanning, isPlanningKey, planningDayKey, planningKey, readPlanning, readPlanningDay, readPlanningSettings,
  type PlanningDay, type PlanningOptions, type PlanningPage, type PlanningSettings,
} from '../../../../../packages/shared/planning.ts';
import { type Book, type Change, type Incoming, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';

export * from '../../../../../packages/shared/planning.ts';

export type PlanningBook = Book<PlanningPage>;
export const planningPrefix = (owner: string) => 'local/planning-v1/' + encodeURIComponent(owner) + '/';

function current(book: PlanningBook, key: string) {
  const row = book.get(key);
  return row?.pending ?? row?.base;
}
export const planningSettings = (book: PlanningBook) => (current(book, planningKey) as PlanningSettings | undefined) ?? defaultPlanning;
export const planningDay = (book: PlanningBook, date: string) => current(book, planningDayKey(date)) as PlanningDay | undefined;

function put(book: PlanningBook, key: string, value: PlanningPage, imported?: string[]): PlanningBook {
  if (same(current(book, key), value)) return book;
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending: value, imported });
}

export function changePlanning(book: PlanningBook, patch: Partial<PlanningOptions>): PlanningBook {
  const { enabled, openOnBoot, quietUntilDone, cutoffMinutes } = planningSettings(book);
  const options = { enabled, openOnBoot, quietUntilDone, cutoffMinutes };
  if (Object.keys(patch).some(k => !Object.hasOwn(options, k))) throw new Error('Unknown planning option');
  const next = readPlanningSettings({ version: 1, ...options, ...patch });
  const imported = book.get(planningKey)?.imported?.filter(k => !Object.hasOwn(patch, k));
  return same(next, { version: 1, ...options }) ? book : put(book, planningKey, next, imported);
}

// No synthetic pending day, implicit resets or edits to a finished day's timestamp.
// An explicit completion can upgrade a skip, including one recorded on another device.
export function recordPlanningDay(book: PlanningBook, entry: PlanningDay): PlanningBook {
  const key = planningDayKey(entry.date);
  const value = readPlanningDay(key, entry);
  const here = planningDay(book, entry.date);
  return here && (here.status === 'done' || value.status === 'skipped') ? book : put(book, key, value);
}

function merge(local: PlanningPage, remote: PlanningPage, base?: PlanningPage, imported?: string[]): PlanningPage {
  if ('status' in local && 'status' in remote) {
    if (imported) return remote;
    return local.status === 'done' && remote.status !== 'done' ? local : remote;
  }
  if (!('enabled' in local) || !('enabled' in remote)) throw new Error('Planning page mismatch');
  const before = base && 'enabled' in base ? base : imported ? remote : defaultPlanning;
  const result = { ...remote };
  // Only rebase fields deliberately changed offline. A disable survives an unrelated
  // concurrent edit. For conflicting cutoffs prefer the earlier safety release.
  for (const k of ['enabled', 'openOnBoot', 'quietUntilDone'] as const) {
    if (imported?.includes(k)) continue;
    if (local[k] !== before[k]) result[k] = remote[k] === before[k] ? local[k] : local[k] && remote[k];
  }
  if (!imported?.includes('cutoffMinutes') && local.cutoffMinutes !== before.cutoffMinutes) {
    result.cutoffMinutes = remote.cutoffMinutes === before.cutoffMinutes
      ? local.cutoffMinutes : Math.min(local.cutoffMinutes, remote.cutoffMinutes);
  }
  if (same(result, remote)) return remote;
  delete result.writeId;
  return result;
}

function receive(book: PlanningBook, rows: Incoming[], sent: Map<string, Change<PlanningPage>>): PlanningBook {
  const next = new Map(book);
  for (const { record_key: key, revision, payload } of rows) {
    const prior = next.get(key);
    if (!Number.isSafeInteger(revision) || revision <= (prior?.revision ?? 0)) throw new Error('Invalid revision');
    const base = readPlanning(key, payload);
    const local = prior?.pending;
    const accepted = same(sent.get(key)?.value, base) || same(prior?.unconfirmed, base);
    const value = local && !accepted ? merge(local, base, prior?.base, prior?.imported) : local;
    next.set(key, { revision, base, pending: same(value, base) ? undefined : value });
  }
  return next;
}

export const planningPages = pageStore(planningPrefix, isPlanningKey, readPlanning, receive);

export function exportPlanning(book: PlanningBook): Record<string, string> {
  return Object.fromEntries([...book.keys()].map(key => [key, JSON.stringify(current(book, key))]));
}

// The backup is additive. It contains neither grant state nor permission to enroll this device.
export function importPlanning(book: PlanningBook, key: string, raw: string): PlanningBook {
  const value = readPlanning(key, JSON.parse(raw));
  return current(book, key) ? book : put(book, key, value, Object.keys(value));
}
