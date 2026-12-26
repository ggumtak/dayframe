import { equalData } from '../../../../../../packages/shared/dayChanges.ts';
import {
  indexKey, isProgramKey, logKey, ProgramError, programKeyKind, programLimits, type ProgramPage, programPrefix, type ProgramRows,
  readProgramDraft, readProgramPage, templateKey,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { mergeProgramPages } from '../../../../../../packages/shared/workoutProgramMerge.ts';
import { liveOf, monthKey, saveLive } from '../state.ts';
import type { WorkoutPair } from './regular.ts';
import { checkQuota, pageOf, type ProgramBook, programLiveKey, writePage } from './replica.ts';
import { programDraft, saveProgramDraft } from './state.ts';

// Only the explicit owner-checked file path uses this key. Never put a draft
// in the device mirror or the exchange, even while restoring offline.
const draftKey = 'dayframe-program-draft-backup-v1';
export const isProgramBackupKey = (key: string) => isProgramKey(key) || key === draftKey;
type FileValues = Record<string, string>;

export function exportPrograms(book: ProgramBook): FileValues {
  const file: FileValues = {};
  for (const [key, row] of book) {
    const raw = row.pending ?? row.base;
    if (!raw) throw new ProgramError();
    if (isProgramKey(key)) file[key] = raw;
    if (key === programLiveKey && raw !== 'null') file[draftKey] = raw;
  }
  return file;
}

function fileBook(file: FileValues): ProgramBook {
  const book = new Map();
  for (const [key, raw] of Object.entries(file)) {
    if (key === draftKey) {
      readProgramDraft(raw);
      book.set(programLiveKey, { revision: 0, pending: raw });
    } else if (key.startsWith(programPrefix)) {
      if (!isProgramKey(key) || book.size > programLimits.pages) throw new ProgramError();
      readProgramPage(key, raw);
      book.set(key, { revision: 0, pending: raw });
    }
  }
  checkQuota(book);
  // A partial offline snapshot can contain a log before its template arrives.
  // Keep that log. If both halves are present, reject mismatched identities.
  const index = pageOf(book, indexKey);
  if (index && 'programs' in index) {
    for (const card of index.programs) {
      const template = pageOf(book, templateKey(card.id));
      if (template && (!('days' in template) || template.name !== card.name || template.importedAt !== card.importedAt))
        throw new ProgramError();
    }
  }
  return book;
}

export function checkedProgramBackup(file: FileValues) {
  return exportPrograms(fileBook(file));
}

// Two devices can fill the same month's pages in a different order. Send
// each restored session and its alternatives to the page that owns its ID.
function* restorePages(book: ProgramBook, incoming: ProgramBook): Generator<[string, ProgramPage]> {
  const months = new Map<string, Map<string, string>>();
  for (const key of incoming.keys()) {
    if (!isProgramKey(key)) continue;
    const page = pageOf(incoming, key)!;
    const kind = programKeyKind(key);
    if ((kind !== 'log' && kind !== 'extra') || !('rows' in page)) {
      yield [key, page];
      continue;
    }
    const prefix = key.slice(0, key.lastIndexOf('-') + 1);
    let owners = months.get(prefix);
    if (!owners) {
      months.set(prefix, owners = new Map());
      for (const part of book.keys()) if (part.startsWith(prefix)) {
        const prior = pageOf(book, part);
        if (prior && 'rows' in prior) for (const row of prior.rows) owners.set(row.id, part);
      }
    }
    const parts = new Map<string, ProgramRows>();
    for (const row of page.rows) {
      const part = owners.get(row.id) ?? key;
      owners.set(row.id, part);
      if (!parts.has(part)) parts.set(part, { version: 1, rows: [] });
      parts.get(part)!.rows.push(row);
    }
    for (const row of page.conflicts ?? []) (parts.get(owners.get(row.id)!)!.conflicts ??= []).push(row);
    if (!parts.size || (parts.size === 1 && parts.has(key))) yield [key, page];
    else yield* parts;
  }
}

export function importPrograms(book: ProgramBook, file: FileValues): ProgramBook {
  const incoming = fileBook(file);
  let next = book;
  for (const [key, saved] of restorePages(book, incoming)) {
    const prior = pageOf(next, key);
    const value = prior ? mergeProgramPages(undefined, saved, prior, true) : saved;
    if (!equalData(prior, value)) next = writePage(next, key, value, true);
  }
  const draft = programDraft(incoming);
  if (!draft || programDraft(book)) return next;
  const keyPrefix = logKey(draft.draft.start, 0, !draft.program).slice(0, -1);
  for (const key of next.keys()) {
    if (!programKeyKind(key) || !key.startsWith(keyPrefix)) continue;
    const page = pageOf(next, key);
    if (page && 'rows' in page && page.rows.some(r => r.id === draft.draft.id)) return next;
  }
  return saveProgramDraft(next, draft);
}

export function programBackupChanges(current: FileValues, incoming: FileValues): FileValues {
  if (!Object.keys(incoming).some(isProgramBackupKey)) return {};
  const before = fileBook(current);
  const next = importPrograms(before, incoming);
  return exportPrograms(new Map([...next].filter(([key, row]) => before.get(key) !== row)));
}

export function restoreProgramBackup(pair: WorkoutPair, file: FileValues): WorkoutPair {
  const prior = programDraft(pair.programs);
  const programs = importPrograms(pair.programs, file);
  const draft = programDraft(programs);
  if (prior || !draft || draft.program) return { ...pair, programs };
  // v1 backups omit .active. Recreate it only for a restored regular draft
  // that wasn't already finished/deleted or superseded on this device.
  const page = pair.workouts.get(monthKey(draft.draft.start));
  const current = page?.pending ?? page?.base;
  if (liveOf(pair.workouts) || (current && 'rows' in current && current.rows.some(row => row.id === draft.draft.id))) {
    return { ...pair, programs: saveProgramDraft(programs, null, draft.draft.id) };
  }
  return { workouts: saveLive(pair.workouts, draft.draft, undefined), programs };
}
