import { equalData } from './dayChanges.ts';
import {
  type Item, ProgramError, type ProgramIndex, type ProgramPage, type ProgramRows, type Tombstone,
} from './workoutProgram.ts';
import { emptyIndex } from './workoutProgress.ts';

type Row = Item | Tombstone;
const byId = <T extends { id: string }>(items: T[] = []) => new Map(items.map(item => [item.id, item]));

// Keep both incompatible versions until explicitly resolved. Replaying a merge
// or a personal backup must not keep adding the same conflict.
function add<T>(all: T[], item: T) {
  if (!all.some(prior => equalData(prior, item))) all.push(item);
}
function alternatives<T>(base: T[] = [], local: T[] = [], remote: T[] = []) {
  const result: T[] = [];
  for (const value of [...remote, ...local]) {
    if (!base.some(v => equalData(value, v)) ||
      (local.some(v => equalData(value, v)) && remote.some(v => equalData(value, v)))) add(result, value);
  }
  return result;
}

function mergeIndex(base: ProgramIndex, local: ProgramIndex, remote: ProgramIndex, restore: boolean): ProgramIndex {
  const cards = byId(remote.programs), progress = byId(remote.progress), prior = byId(base.progress);
  for (const card of local.programs) {
    const other = cards.get(card.id);
    if (other && !equalData(other, card)) throw new ProgramError('conflict');
    cards.set(card.id, card);
  }
  const choices = alternatives(base.otherProgress, local.otherProgress, remote.otherProgress);
  for (const p of local.progress) {
    const other = progress.get(p.id);
    if (!other || (!restore && equalData(other, prior.get(p.id)))) progress.set(p.id, p);
    else if (!equalData(p, prior.get(p.id)) && !equalData(other, p)) {
      // Two offline finishes of the same day produce two logs, one advance.
      const sameAdvance = p.lastSessionId && other.lastSessionId && p.fromCursorId &&
        p.fromCursorId === other.fromCursorId && equalData(p.next, other.next);
      if (!sameAdvance) add(choices, p);
    }
  }
  const active = alternatives(base.otherActiveIds, local.otherActiveIds, remote.otherActiveIds);
  let activeId = remote.activeId;
  if (!restore && activeId === base.activeId) activeId = local.activeId;
  else if (local.activeId !== activeId && (restore || local.activeId !== base.activeId)) add(active, local.activeId);
  const result: ProgramIndex = { version: 1, activeId, programs: [...cards.values()], progress: [...progress.values()] };
  const otherProgress = choices.filter(p => !equalData(p, progress.get(p.id)));
  const otherActiveIds = active.filter(id => id !== activeId);
  if (otherProgress.length) result.otherProgress = otherProgress;
  if (otherActiveIds.length) result.otherActiveIds = otherActiveIds;
  return result;
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Disjoint edits to the same set can commute. Never align two different
// structures by position (a swap, regrouping, different target or deletion).
function combine(base: unknown, local: unknown, remote: unknown): unknown {
  if (equalData(base, local) || equalData(local, remote)) return remote;
  if (equalData(base, remote)) return local;
  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote) &&
      base.length === local.length && base.length === remote.length) {
    return base.map((item, i) => {
      if (record(item) && (!item.id || item.id !== local[i]?.id || item.id !== remote[i]?.id)) throw new ProgramError('conflict');
      return combine(item, local[i], remote[i]);
    });
  }
  if (record(base) && record(local) && record(remote)) {
    const result: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
      const value = combine(base[key], local[key], remote[key]);
      if (value !== undefined) result[key] = value;
    }
    return result;
  }
  throw new ProgramError('conflict');
}

function combineRows(base: Row, local: Item, remote: Item) {
  if ('deleted' in base) return;
  // A v1 basis and its annotations must travel together.
  if ('basis' in base && (!('basis' in local) || !('basis' in remote) ||
    !equalData(base.basis, local.basis) || !equalData(base.basis, remote.basis))) return;
  if ('blocks' in base) {
    const layout = (row: Item) => 'blocks' in row && row.blocks.map(b => b.map(ex => ({
      id: ex.id, name: ex.name, groups: ex.groups, plannedExerciseId: ex.plannedExerciseId,
      sets: ex.sets.map(s => [s.id, s.groupId]),
    })));
    if (!equalData(layout(base), layout(local)) || !equalData(layout(base), layout(remote))) return;
  }
  try { return combine(base, local, remote) as Item; } catch { return; }
}

function mergeRows(base: ProgramRows | undefined, local: ProgramRows, remote: ProgramRows, restore: boolean): ProgramRows {
  const prior = byId(base?.rows), rows = byId(remote.rows);
  const copies = alternatives(base?.conflicts, local.conflicts, remote.conflicts);
  for (const value of local.rows) {
    const original = prior.get(value.id), other = rows.get(value.id);
    if (!other || (!restore && equalData(original, other))) rows.set(value.id, value);
    else if (!equalData(value, original) && !equalData(value, other)) {
      if ('deleted' in value) {
        if (!restore && !('deleted' in other)) {
          rows.set(value.id, value);
          add(copies, other);
        }
      } else {
        const merged = original && !('deleted' in other) && combineRows(original, value, other);
        if (merged) rows.set(value.id, merged);
        else add(copies, value);
      }
    }
  }
  const result: ProgramRows = { version: 1, rows: [...rows.values()] };
  const conflicts = copies.filter(row => !equalData(row, rows.get(row.id)));
  if (conflicts.length) result.conflicts = conflicts;
  return result;
}

// For restore, local is the file and remote is the current account. Keep the
// current selection, tombstones and edited records. Never infer a deletion
// from a missing row. The boundary encoder checks the merged page and quota.
export function mergeProgramPages(base: ProgramPage | undefined, local: ProgramPage, remote: ProgramPage,
  restore = false): ProgramPage {
  if (equalData(local, remote)) return remote;
  if ('programs' in local && 'programs' in remote && (!base || 'programs' in base))
    return mergeIndex(base ?? emptyIndex(), local, remote, restore);
  if ('rows' in local && 'rows' in remote && (!base || 'rows' in base))
    return mergeRows(base, local, remote, restore);
  // Import creates immutable templates with fresh IDs. A collision is unsafe.
  throw new ProgramError('conflict');
}

export function resolveRow<T extends Item>(page: ProgramRows<T>, chosen: T | Tombstone): ProgramRows<T> {
  if (!page.conflicts?.some(r => r.id === chosen.id)) throw new ProgramError('changed');
  const rows = page.rows.map(r => r.id === chosen.id ? chosen : r);
  const remaining = page.conflicts.filter(r => r.id !== chosen.id);
  return remaining.length ? { version: 1, rows, conflicts: remaining } : { version: 1, rows };
}
