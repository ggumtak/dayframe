import {
  dayKey, indexKey, maxFields, type OneRM, type ProgramDraft, type ProgramIndex, programKeyKind,
  type ProgramRows, type ProgramTemplate, type Readiness, readinessFields, type SessionLog, templateKey,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { emptyIndex } from '../../../../../../packages/shared/workoutProgress.ts';
import { pageOf, type ProgramBook, programLiveKey } from './replica.ts';
import { createProgramHistorySelector, maximaOf, programDraft, programIndex, programTemplate } from './state.ts';

// Do not notify the entire tab for each durable keystroke. Editor owns the
// live values. A start, finish, source change (via v1) or page edit publishes.
export function createProgramSelector() {
  let prior: ProgramBook | undefined;
  return (book?: ProgramBook | null) => {
    if (!book) { prior = undefined; return book; }
    if (prior === book) return prior;
    if (prior && prior.size === book.size && [...book].every(([k, v]) => k === programLiveKey || prior!.get(k) === v)) {
      try {
        if (programDraft(book)?.draft.id === programDraft(prior)?.draft.id) return prior;
      } catch { /* Re-evaluate the protection state. */ }
    }
    prior = book;
    return book;
  };
}

export function recentValues<T extends Readiness | OneRM>(rows: T[], fields: readonly (keyof T)[], today: string) {
  const values: Partial<T> = {};
  for (const row of rows) {
    if (row.date > today) continue;
    for (const key of fields) if (values[key] == null && row[key] != null) values[key] = row[key];
  }
  return values;
}
const byDate = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);

export function programToday(template: ProgramTemplate, index: ProgramIndex, logs: SessionLog[], today: string,
  dateOf?: (time: number) => string) {
  const progress = index.progress.find(p => p.id === template.id);
  if (!progress) return;
  const day = progress.next && template.days.find(d => dayKey(d) === dayKey(progress.next!));
  if (progress.next && !day) return;
  const last = progress.lastSessionId && logs.find(session => session.id === progress.lastSessionId);
  const missing = !!progress.lastSessionId && !last;
  return {
    template, progress, day, missing, done: !!last && (last.date === today || dateOf?.(last.end) === today),
    conflict: index.otherProgress?.some(p => p.id === template.id) ?? false,
  };
}
export type Today = NonNullable<ReturnType<typeof programToday>>;

// Never hand a filtered book to a writer. Read healthy pages independently
// and quarantine bad ones in this view without mutating the sync snapshot.
export function createProgramView() {
  const history = createProgramHistorySelector();
  return (book: ProgramBook | null | undefined, blocked: ReadonlySet<string> | undefined, date: string,
    dateOf?: (time: number) => string) => {
    const bad = new Set(blocked);
    const readable = new Map(book);
    let current: ProgramDraft | null = null;
    let index = emptyIndex();
    const ready: Readiness[] = [];
    let conflicts = false;
    for (const key of readable.keys()) {
      const kind = programKeyKind(key);
      if (bad.has(key)) { readable.delete(key); continue; }
      if (kind === 'template') continue;
      try {
        if (key === programLiveKey) current = programDraft(readable);
        else if (key === indexKey) index = programIndex(readable);
        else {
          const page = pageOf(readable, key) as ProgramRows;
          if (page.conflicts?.length) conflicts = true;
          if (kind === 'ready') for (const item of page.rows) if (!('deleted' in item)) ready.push(item as Readiness);
        }
      } catch { bad.add(key); readable.delete(key); }
    }
    const logs = history(readable);
    const maxima = maximaOf(readable).reverse().sort(byDate);
    const max = recentValues(maxima, maxFields, date);
    const hints = recentValues(ready.reverse().sort(byDate), ['bodyweightKg', ...readinessFields], date);
    let active: Today | undefined;
    if (index.activeId) {
      const key = templateKey(index.activeId);
      if (!bad.has(key)) {
        try {
          active = programToday(programTemplate(readable, index.activeId), index, logs, date, dateOf);
          if (!active) bad.add(key);
        } catch { bad.add(key); }
      }
      if (bad.has(key)) readable.delete(key);
    }
    return { readable, current, index, logs, active, hints, max, maxima, bad, conflicts,
      protected: book === null || !!bad.size || !!active?.missing };
  };
}
export type ProgramView = ReturnType<ReturnType<typeof createProgramView>>;
