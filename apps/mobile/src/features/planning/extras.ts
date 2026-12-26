import {
  bindingConflicts, isPlanningExtraKey, mergeBindings, planningBindingsKey, readPlanningExtra, setPlanningBinding,
  type PlanningBindings, type PlanningExtra, type PlanningRole,
} from '../../../../../packages/shared/planningExtras.ts';
import { type Book, type Change, type Incoming, pageStore } from '../sync/pages.ts';
import { same } from '../sync/records.ts';

export * from '../../../../../packages/shared/planningExtras.ts';

export type PlanningExtrasBook = Book<PlanningExtra>;
// Never under `local/planning-v1/`: a rolled-back 3.6.0 rejects every unfamiliar page there.
export const planningExtrasPrefix = (owner: string) => 'local/planning-extras-v1/' + encodeURIComponent(owner) + '/';

function current(book: PlanningExtrasBook, key: string) {
  const row = book.get(key);
  return row?.pending ?? row?.base;
}

/** Undefined means never configured. A cleared record is a real record with two nulls. */
export const planningBindings = (book: PlanningExtrasBook) => current(book, planningBindingsKey) as PlanningBindings | undefined;

function put(book: PlanningExtrasBook, key: string, value: PlanningExtra): PlanningExtrasBook {
  if (same(current(book, key), value)) return book;
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending: value });
}

export function bindRole(book: PlanningExtrasBook, role: PlanningRole, habitId: string | null): PlanningExtrasBook {
  const before = planningBindings(book);
  const next = setPlanningBinding(before, role, habitId);
  if (before && before.morningHabitId === next.morningHabitId && before.eveningHabitId === next.eveningHabitId) return book;
  return put(book, planningBindingsKey, next);
}

// Concurrent different choices for one role need the owner to choose again. Kept in memory
// only: the record itself stays readable by every version.
let conflicts: readonly PlanningRole[] = [];
const watchers = new Set<() => void>();
export const bindingConflict = () => conflicts;
export function onBindingConflict(fn: () => void) {
  watchers.add(fn);
  return () => { watchers.delete(fn); };
}
export function clearBindingConflict(role?: PlanningRole) {
  const next = role ? conflicts.filter(r => r !== role) : [];
  if (next.length === conflicts.length) return;
  conflicts = next;
  watchers.forEach(fn => fn());
}
function noteConflict(roles: PlanningRole[]) {
  const next = [...new Set([...conflicts, ...roles])];
  if (next.length === conflicts.length) return;
  conflicts = next;
  watchers.forEach(fn => fn());
}

function receive(book: PlanningExtrasBook, rows: Incoming[], sent: Map<string, Change<PlanningExtra>>): PlanningExtrasBook {
  const next = new Map(book);
  for (const { record_key: key, revision, payload } of rows) {
    const prior = next.get(key);
    if (!Number.isSafeInteger(revision) || revision <= (prior?.revision ?? 0)) throw new Error('Invalid revision');
    const base = readPlanningExtra(key, payload);
    const local = prior?.pending;
    const accepted = same(sent.get(key)?.value, base) || same(prior?.unconfirmed, base);
    let value = local;
    if (local && !accepted) {
      // Only edits since the file was opened, including an explicit unbind, are local changes.
      const before: PlanningBindings | undefined = prior?.imported ? {
        version: 1,
        morningHabitId: prior.imported.find(id => id.startsWith('morning/'))?.slice('morning/'.length) || null,
        eveningHabitId: prior.imported.find(id => id.startsWith('evening/'))?.slice('evening/'.length) || null,
      } : prior?.base;
      const found = bindingConflicts(before, local, base);
      if (found.length) noteConflict(found);
      value = mergeBindings(before, local, base);
    }
    next.set(key, { revision, base, pending: same(value, base) ? undefined : value });
  }
  return next;
}

const extrasStore = pageStore(planningExtrasPrefix, isPlanningExtraKey, readPlanningExtra, receive);
/**
 * Only the bindings route here: evening drafts have their own book (draft.ts). A protection list saved by the
 * version that quarantined drafts here still loads; its draft names are dropped, so nothing in this book stays
 * blocked for them.
 */
export const planningExtrasPages: typeof extrasStore = {
  ...extrasStore,
  matches: key => key === planningBindingsKey,
  async loadBook(owner, disk, blocked = new Set(), inventory) {
    const found = new Set<string>();
    const book = await extrasStore.loadBook(owner, disk, found, inventory);
    if (found.has(planningBindingsKey)) blocked.add(planningBindingsKey);
    return book;
  },
};

/** Independent page protection: an unreadable draft never holds back the bindings. */
export function canSendPlanningExtra(key: string, book: PlanningExtrasBook) {
  return key === planningBindingsKey && !!book.get(key)?.pending;
}

export function exportPlanningExtras(book: PlanningExtrasBook): Record<string, string> {
  return Object.fromEntries([...book.keys()].flatMap(key => {
    const value = current(book, key);
    return value ? [[key, JSON.stringify(value)]] : [];
  }));
}

// Additive, like the planning book. A local choice (including an explicit clear) is kept.
export function importPlanningExtras(book: PlanningExtrasBook, key: string, raw: string): PlanningExtrasBook {
  const value = readPlanningExtra(key, JSON.parse(raw));
  if (current(book, key)) return book;
  const { writeId: _drop, ...fresh } = value;
  void _drop;
  const imported = ['morning/' + (fresh.morningHabitId ?? ''), 'evening/' + (fresh.eveningHabitId ?? '')];
  return new Map(book).set(key, { revision: 0, ...book.get(key), pending: fresh, imported });
}
