import { equalData } from '../../../../../../packages/shared/dayChanges.ts';
import { matchRegular } from '../../../../../../packages/shared/workoutActions.ts';
import { archive, type Draft, type Entry, exerciseInfo } from '../../../../../../packages/shared/workout.ts';
import {
  bytesOf, dayKey, encodeProgramDraft, groupsKey, indexKey, type Item, logKey, maxKey, type OneRM, type ProgramDraft,
  ProgramError, type ProgramIndex, programKeyKind, programLimits, type ProgramRows, type ProgramTemplate, type Readiness,
  readinessKey, readProgramDraft, type RoutineGroups, type SessionExtra, type SessionLog, templateKey,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { afterFinish, emptyIndex, registerProgram } from '../../../../../../packages/shared/workoutProgress.ts';
import { archiveBlocks } from '../rounds.ts';
import { groupOf, timed } from './live.ts';
import { pageOf, type ProgramBook, programLiveKey, writePage } from './replica.ts';

export type { ProgramBook } from './replica.ts';
export { isProgramKey } from '../../../../../../packages/shared/workoutProgram.ts';

export function programIndex(book: ProgramBook): ProgramIndex {
  return pageOf(book, indexKey) as ProgramIndex | undefined ?? emptyIndex();
}
export function programTemplate(book: ProgramBook, id: string): ProgramTemplate {
  const template = pageOf(book, templateKey(id)) as ProgramTemplate | undefined;
  if (!template || template.id !== id) throw new ProgramError('changed');
  return template;
}
export function saveIndex(book: ProgramBook, before: ProgramIndex, value: ProgramIndex) {
  if (!equalData(before, programIndex(book)) || !equalData(before.programs, value.programs)) throw new ProgramError('changed');
  for (const cursor of value.progress) {
    if (!cursor.next || equalData(cursor, before.progress.find(p => p.id === cursor.id))) continue;
    if (!programTemplate(book, cursor.id).days.some(day => dayKey(day) === dayKey(cursor.next!))) throw new ProgramError();
  }
  return writePage(book, indexKey, value);
}

function records<T extends Item>(book: ProgramBook, key: string) {
  return pageOf(book, key) as ProgramRows<T> | undefined ?? { version: 1, rows: [] };
}
const visible = <T extends Item>(page: ProgramRows<T>) => page.rows.filter((r): r is T => !('deleted' in r));
export const readinessOf = (book: ProgramBook, date: string) =>
  visible(records<Readiness>(book, readinessKey(date))).filter(row => row.date === date);
export const maximaOf = (book: ProgramBook) => visible(records<OneRM>(book, maxKey));
const originalGroups = new WeakMap<RoutineGroups, RoutineGroups>();
/** A local routine edit needs the actual row for the next save, even when the editor shows a remapped view. */
export const storedGroups = (book: ProgramBook, id: string) => visible(records<RoutineGroups>(book, groupsKey)).find(r => r.id === id);
export function groupsFor(book: ProgramBook, routine: Entry): RoutineGroups | undefined {
  return matchGroups(storedGroups(book, routine.id), routine);
}

// An assistant, a restore or an older app writes only the routine. An exercise that still has its name and its number of
// sets keeps its groups. Any other has none here and starts as plain work sets, so groups never move to different sets.
export function matchGroups(row: RoutineGroups | undefined, routine: Entry): RoutineGroups | undefined {
  if (!row || equalData(row.basis, routine)) return row;
  const places = (entry: Entry) => {
    const all = new Map<string, { block: number; exercise: number }[]>();
    entry.blocks.forEach((group, block) => group.forEach(([label, sets], exercise) => {
      const key = sets.length + '/' + exerciseInfo(label).name;
      all.set(key, [...all.get(key) ?? [], { block, exercise }]);
    }));
    return all;
  };
  const before = places(row.basis);
  const slots = [...places(routine)].flatMap(([key, now]) => {
    const old = before.get(key) ?? [];
    // The same exercise twice, and one of them came or went: which one is not known.
    if (old.length !== now.length) return [];
    return now.flatMap((place, i) => {
      const slot = row.slots.find(s => s.block === old[i].block && s.exercise === old[i].exercise);
      return slot ? [{ ...place, groups: slot.groups }] : [];
    });
  });
  // Seconds are not kinds: without them "30" would be done as 30 repetitions. An exercise that was timed throughout stays so.
  type Place = { block: number; exercise: number };
  const all = (entry: Entry) => entry.blocks.flatMap((group, block) =>
    group.map(([label, sets], exercise) => ({ block, exercise, name: exerciseInfo(label).name, sets })));
  const at = (place: Place) => (one: Place) => one.block === place.block && one.exercise === place.exercise;
  const was = all(row.basis), is = all(routine);
  const alike = equalData(row.basis.blocks.map(b => b.length), routine.blocks.map(b => b.length));
  for (const now of is) {
    if (slots.some(at(now))) continue;
    let old = was.filter(ex => ex.name === now.name);
    // Only another name, over the very same sets in the same place.
    if (!old.length && alike) old = was.filter(ex => at(now)(ex) && equalData(ex.sets, now.sets) && !is.some(e => e.name === ex.name));
    const groups = old.flatMap(ex => row.slots.find(at(ex))?.groups ?? [undefined]);
    const from = groups.find(g => g?.kind === 'work') ?? groups[0];
    if (from && groups.every(timed)) slots.push({ block: now.block, exercise: now.exercise,
      groups: [{ id: from.id, kind: 'work', sets: now.sets.length, reps: from.reps, targetRpe: null }] });
  }
  const view = { id: row.id, basis: routine, slots };
  originalGroups.set(view, row);
  return view;
}

function logKeys(book: ProgramBook, start: number, regular: boolean) {
  const prefix = logKey(start, 0, regular).slice(0, -1);
  return [...book.keys()].filter(k => k.startsWith(prefix)).sort((a, b) => +a.slice(prefix.length) - +b.slice(prefix.length));
}
const originalExtra = new WeakMap<SessionExtra, SessionExtra>();
export function extraFor(book: ProgramBook, entry: Entry) {
  for (const key of logKeys(book, entry.start, true)) {
    const extra = visible(records<SessionExtra>(book, key)).find(row => row.id === entry.id);
    if (extra) {
      const match = matchRegular(extra, entry);
      if (match && match !== extra) originalExtra.set(match, extra);
      return match;
    }
  }
}

// A changed draft, measurement or cursor does not require a history scan.
export function createProgramHistorySelector() {
  let previous = new Map(), history: SessionLog[] = [];
  return (book: ProgramBook) => {
    const keys = [...book.keys()].filter(k => programKeyKind(k) === 'log');
    if (keys.length !== previous.size || keys.some(k => previous.get(k) !== book.get(k))) {
      const logs = keys.flatMap(k => visible(records<SessionLog>(book, k)));
      history = logs.sort((a, b) => b.start - a.start);
      previous = new Map(keys.map(k => [k, book.get(k)]));
    }
    return history;
  };
}

function edit<T extends Item>(book: ProgramBook, key: string, value: T | null, before?: T): ProgramBook {
  const current = records<T>(book, key);
  const id = value?.id ?? before?.id;
  if (!id || (before && before.id !== id)) throw new ProgramError();
  const row = current.rows.find(r => r.id === id);
  const next = value ?? { id, deleted: true as const };
  if (equalData(row, next)) return book;
  if (!equalData(row, before)) throw new ProgramError('changed');
  const rows = row ? current.rows.map(r => r.id === id ? next : r) : [...current.rows, next];
  return writePage(book, key, { ...current, rows });
}

export function saveReadiness(book: ProgramBook, value: Readiness | null, before?: Readiness) {
  if (value && before && value.date !== before.date) throw new ProgramError();
  return edit(book, readinessKey((value ?? before!).date), value, before);
}
export const saveMax = (book: ProgramBook, value: OneRM | null, before?: OneRM) => edit(book, maxKey, value, before);
export const saveGroups = (book: ProgramBook, value: RoutineGroups | null, before?: RoutineGroups) =>
  edit(book, groupsKey, value, before && (originalGroups.get(before) ?? before));

export function saveSession(book: ProgramBook, value: SessionLog | SessionExtra | null, before?: SessionLog | SessionExtra) {
  const ref = value ?? before;
  if (!ref || (before && (before.start !== ref.start || ('basis' in before) !== ('basis' in ref)))) throw new ProgramError();
  const regular = 'basis' in ref;
  const keys = logKeys(book, ref.start, regular);
  const existing = keys.find(key => records(book, key).rows.some(row => row.id === ref.id));
  // A memo-only v1 rebind is a view. Compare against the exact original
  // metadata that was opened, including its old memo, on the next write.
  if (existing) return edit(book, existing, value,
    before && 'basis' in before ? originalExtra.get(before) ?? before : before);
  if (before) throw new ProgramError('changed');
  // Leave room for offline concurrent additions and future annotations.
  const last = keys.at(-1);
  if (last && records(book, last).rows.length < programLimits.rows) {
    try {
      const next = edit(book, last, value);
      if (bytesOf(next.get(last)!.pending!) <= programLimits.pageBytes / 2) return next;
    } catch (error) {
      if (!(error instanceof ProgramError && error.code === 'limit')) throw error;
    }
  }
  let part = 0;
  while (book.has(logKey(ref.start, part, regular))) part++;
  return edit(book, logKey(ref.start, part, regular), value);
}

// Import is one account-local SQLite batch. A failed validator, stale ID or
// quota check returns no partial changes to the caller of accessPrograms.
export type ProgramImport = { template: ProgramTemplate; readiness: Readiness[]; maxima: OneRM[] };
export function addProgram(book: ProgramBook, data: ProgramImport, cursorId: string, activate = true): ProgramBook {
  const { template, readiness, maxima } = data;
  const index = registerProgram(programIndex(book), template, cursorId, activate);
  let next = writePage(book, templateKey(template.id), template);
  const rowsByKey = new Map<string, (OneRM | Readiness)[]>();
  for (const row of readiness) {
    const key = readinessKey(row.date);
    if (!rowsByKey.has(key)) rowsByKey.set(key, []);
    rowsByKey.get(key)!.push(row);
  }
  if (maxima.length) rowsByKey.set(maxKey, maxima);
  for (const [key, list] of rowsByKey) {
    const page = records(next, key);
    next = writePage(next, key, { ...page, rows: [...page.rows, ...list] });
  }
  return writePage(next, indexKey, index);
}

const liveCache = new WeakMap<object, ProgramDraft>();
const timers = new WeakMap<object, number>();
// A cold read of the envelope alone should leave the OS alarm as it is.
export function programRestEnd(book: ProgramBook) {
  const row = book.get(programLiveKey);
  return !row || row.pending === 'null' ? 0 : timers.get(row);
}
const peeked = new WeakMap<object, ProgramDraft | null>();
/**
 * The program running, for a reader that is not its screen: it does not settle `programRestEnd`, so an alarm already set
 * is left as it is. An unreadable page runs nothing.
 */
export function peekProgram(book: ProgramBook): ProgramDraft | null {
  const row = book.get(programLiveKey);
  if (!row?.pending || row.revision || row.base || row.pending === 'null') return null;
  let value = liveCache.get(row) ?? peeked.get(row);
  if (value === undefined) {
    try { value = readProgramDraft(row.pending); } catch { value = null; }
    peeked.set(row, value);
  }
  return value?.program ? value : null;
}
export function programDraft(book: ProgramBook): ProgramDraft | null {
  const row = book.get(programLiveKey);
  if (!row) return null;
  if (row.revision || row.base || !row.pending) throw new ProgramError();
  if (row.pending === 'null') return null;
  let value = liveCache.get(row);
  if (!value) {
    value = readProgramDraft(row.pending);
    liveCache.set(row, value);
    timers.set(row, value.program ? value.draft.rest?.end ?? 0 : 0);
  }
  return value;
}

export function saveProgramDraft(book: ProgramBook, value: ProgramDraft | null, expectedId?: string): ProgramBook {
  const old = programDraft(book);
  if (old?.draft.id !== expectedId || (old && value && (old.draft.id !== value.draft.id || !equalData(old.program, value.program))))
    throw new ProgramError('changed');
  const pending = value ? encodeProgramDraft(value) : 'null';
  if (book.get(programLiveKey)?.pending === pending) return book;
  const row = { revision: 0, pending };
  timers.set(row, value?.program ? value.draft.rest?.end ?? 0 : 0);
  return new Map(book).set(programLiveKey, row);
}

/** The seconds of a timed set are in its notes. The shared record keeps its repetitions empty, as a connection does. */
export function withoutSeconds(blocks: Draft['blocks'], exercises: ProgramDraft['exercises']): Draft['blocks'] {
  const metadata = new Map(exercises.map(ex => [ex.id, ex]));
  return blocks.map(block => block.map(ex => ({ ...ex,
    sets: ex.sets.map(s => s.reps && timed(groupOf(metadata.get(ex.id), s.id)) ? { ...s, reps: '' } : s) })));
}
export function logFromDraft(live: ProgramDraft, end: number): SessionLog | SessionExtra {
  const { draft, date, program, readinessId } = live;
  const blocks = archiveBlocks(draft.blocks);
  const basis = archive({ ...draft, blocks: program ? blocks : withoutSeconds(blocks, live.exercises) }, false, end);
  const metadata = new Map(live.exercises.map(ex => [ex.id, ex]));
  const result: SessionLog = {
    id: basis.id, name: basis.name, date, start: basis.start, end: basis.end,
    ...(readinessId ? { readinessId } : {}),
    blocks: blocks.map((block, i) => block.map((ex, j) => {
      const meta = metadata.get(ex.id);
      if (!meta) throw new ProgramError();
      const [label, sets] = basis.blocks[i][j];
      const { name, memo } = exerciseInfo(label);
      return {
        ...meta, name, ...(memo ? { memo } : {}),
        sets: sets.map(([kg, , restSeconds, done], k) => {
          if (meta.sets[k]?.id !== ex.sets[k].id) throw new ProgramError();
          const { reps } = ex.sets[k];
          const result = { ...meta.sets[k], kg, reps, restSeconds, done };
          if (timed(meta.groups.find(g => g.id === result.groupId))) {
            if (reps) result.actualSeconds = Number(reps);
            // Those of a regular record come from a connection, or their field was never seen filled: they were not erased.
            else if (program || !done) delete result.actualSeconds;
            result.reps = '';
          }
          return result;
        }),
      };
    })),
  };
  if (program) return { ...result, program };
  return { ...result, basis, ...(draft.source ? { routineId: draft.source.id } : {}) };
}

export function finishProgram(book: ProgramBook, expectedId: string, end: number, optional?: 5|6,
  archiveOnly = false): ProgramBook {
  const live = programDraft(book);
  if (!live?.program || live.draft.id !== expectedId) throw new ProgramError('changed');
  const log = logFromDraft(live, end);
  if (archiveOnly) return saveProgramDraft(saveSession(book, log), null, expectedId);
  const index = programIndex(book);
  const cursor = afterFinish(index, programTemplate(book, live.program.id), log, optional);
  const next = saveSession(book, log);
  return saveProgramDraft(cursor === index ? next : writePage(next, indexKey, cursor), null, expectedId);
}
