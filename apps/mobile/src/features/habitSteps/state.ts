import {
  appendStep, catalogKey, checksKey, emptySteps, isStepKey, projectSteps, readSteps, stepIndex, unionSteps,
  type StepAction, type StepPage,
} from '../../../../../packages/shared/habitSteps.ts';
import { type Book, type Incoming, pageStore } from '../sync/pages.ts';

export type StepBook = Book<StepPage>;
export const stepPrefix = (owner: string) => 'local/habit-steps-v1/' + encodeURIComponent(owner) + '/';
export const currentPage = (book: StepBook, key: string) => {
  const row = book.get(key);
  return row?.pending ?? row?.base ?? emptySteps;
};

// An assistant proposal may outlive a goal migration. Only follow an
// unambiguous, explicit successor chain to a currently present parent.
export function activeStepHabit<T>(book: StepBook, id: string, live: ReadonlyMap<string, T>): T | undefined {
  const { links } = stepIndex(currentPage(book, catalogKey));
  const seen = new Set<string>();
  while (!live.has(id)) {
    const targets = links.get(id);
    if (seen.has(id) || targets?.size !== 1) return;
    seen.add(id);
    id = [...targets][0];
  }
  return live.get(id);
}

export function viewSteps(book: StepBook, habit: string, date: string) {
  return projectSteps(currentPage(book, catalogKey), currentPage(book, checksKey(date)), habit, date);
}

export function editStep(book: StepBook, habit: string, date: string, action: StepAction, op: string) {
  const { key, page, last } = appendStep(currentPage(book, catalogKey), currentPage(book, checksKey(date)), habit, date, action, op);
  const next = page === currentPage(book, key) ? book : new Map(book).set(key, { revision: 0, ...book.get(key), pending: page });
  return { next, last };
}

export function receiveSteps(book: StepBook, rows: Incoming[], _sent?: unknown, blocked?: Set<string>): StepBook {
  if (!rows.length) return book;
  const next = new Map(book);
  for (const { record_key: key, revision, payload } of rows) {
    try {
      const prior = next.get(key);
      if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Invalid revision');
      if (prior && revision <= prior.revision) continue;
      const base = readSteps(key, payload);
      const merged = unionSteps(key, base, prior?.base, prior?.pending, prior?.unconfirmed);
      next.set(key, merged === base ? { revision, base } : { revision, base, pending: merged });
    } catch (error) {
      if (!blocked) throw error;
      blocked.add(key);
    }
  }
  return next;
}

const pages = pageStore<StepPage>(stepPrefix, isStepKey, readSteps, receiveSteps);
export const stepPages = {
  ...pages,
  // The fast path is a single batch. Isolate bad local pages on failure only.
  // A remote copy must never overwrite an unreadable local pending edit.
  async loadBook(owner: string, disk: Parameters<typeof pages.loadBook>[1], blocked = new Set<string>(),
    inventory?: readonly string[], damaged = new Set<string>()): Promise<StepBook> {
    const prefix = stepPrefix(owner);
    const keys = (inventory ?? await disk.getAllKeys()).filter(k => k.startsWith(prefix));
    async function read(keys: readonly string[]): Promise<StepBook> {
      try { return await pages.loadBook(owner, disk, blocked, keys); }
      catch (error) {
        if (keys.length < 2) {
          const key = keys[0]?.slice(prefix.length);
          if (!key || !isStepKey(key)) throw error;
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

export function exportSteps(book: StepBook) {
  const data: Record<string, string> = {};
  for (const key of book.keys()) data[key] = JSON.stringify(readSteps(key, currentPage(book, key)));
  return data;
}

export function importSteps(book: StepBook, entries: [string, string][], skipped?: Set<string>): StepBook {
  const next = new Map(book);
  for (const [key, raw] of entries) {
    if (skipped?.has(key)) continue;
    const prior = currentPage(next, key);
    const incoming = readSteps(key, JSON.parse(raw));
    try {
      const pending = unionSteps(key, prior, incoming);
      if (pending !== prior) next.set(key, { revision: 0, ...next.get(key), pending });
    } catch (error) {
      if (!skipped) throw error;
      skipped.add(key);
    }
  }
  return next;
}

export type Tap = { step: string; checked: boolean; op: string; date: string };

// Preserve the explicit value and identity when the UI still shows the pre-write projection.
export function checkboxIntent(previous: Tap | undefined, row: { id: string; checked: boolean },
  date: string, uuid: () => string): Tap {
  if (previous?.date === date && previous.step === row.id && previous.checked !== row.checked) return previous;
  return { step: row.id, checked: !row.checked, date, op: uuid() };
}

export function confirmedTap(book: StepBook, habit: string, tap: Tap) {
  const event = currentPage(book, checksKey(tap.date)).ops[tap.op];
  return event?.kind === 'set' && event.habit === habit && event.step === tap.step && event.checked === tap.checked;
}
