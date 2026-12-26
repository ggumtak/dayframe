import {
  dayKey, type DayRef, ProgramError, type ProgramIndex, type ProgramProgress,
  type ProgramTemplate, programLimits, type SessionLog,
} from './workoutProgram.ts';

export const emptyIndex = (): ProgramIndex => ({ version: 1, programs: [], progress: [], activeId: null });
export const firstDay = (): DayRef => ({ block: 1, week: 1, day: 1 });

function dayAt(template: ProgramTemplate, ref: DayRef) {
  const day = template.days.find(d => dayKey(d) === dayKey(ref));
  if (!day) throw new ProgramError();
  return day;
}

// Imported rows need not be in display order. An optional day is an explicit
// detour, never a prerequisite for advancing the four required days.
export function nextDay(template: ProgramTemplate, current: DayRef, optional?: 5|6): DayRef | null {
  dayAt(template, current);
  const { block, week, day } = current;
  if (optional) {
    const choice = { block, week, day: optional };
    if (day < 4 || day >= optional || !dayAt(template, choice).optional) throw new ProgramError();
    return choice;
  }
  if (day < 4) return { block, week, day: (day + 1) as DayRef['day'] };
  if (week < 4) return { block, week: (week + 1) as DayRef['week'], day: 1 };
  return block < 3 ? { block: (block + 1) as DayRef['block'], week: 1, day: 1 } : null;
}

export function registerProgram(index: ProgramIndex, template: ProgramTemplate, cursorId: string, activate = true,
  limit: number = programLimits.added): ProgramIndex {
  const { id, name, importedAt } = template;
  if (index.programs.some(p => p.id === id)) throw new ProgramError('changed');
  if (index.programs.length >= limit) throw new ProgramError('limit');
  dayAt(template, firstDay());
  return {
    ...index, programs: [...index.programs, { id, name, importedAt }],
    progress: [...index.progress, { id, next: firstDay(), cursorId }],
    activeId: activate ? id : index.activeId,
  };
}

export function activateProgram(index: ProgramIndex, id: string | null): ProgramIndex {
  if (id !== null && !index.programs.some(p => p.id === id)) throw new ProgramError();
  const result = { ...index, activeId: id };
  delete result.otherActiveIds;
  return result;
}

function move(index: ProgramIndex, row: ProgramProgress) {
  return { ...index, progress: index.progress.map(p => p.id === row.id ? row : p) };
}

export function jumpTo(index: ProgramIndex, template: ProgramTemplate, next: DayRef | null,
  expectedCursorId: string, cursorId: string): ProgramIndex {
  const id = template.id;
  if (next) dayAt(template, next);
  if (cursorId === expectedCursorId || index.progress.find(p => p.id === id)?.cursorId !== expectedCursorId)
    throw new ProgramError('changed');
  const result = move(index, { id, next, cursorId, fromCursorId: expectedCursorId });
  result.otherProgress = index.otherProgress?.filter(p => p.id !== id);
  if (!result.otherProgress?.length) delete result.otherProgress;
  return result;
}

// A late finish still belongs in history. Never undo an intervening jump,
// re-advance on replay, or switch the user's active program on another device.
export function afterFinish(index: ProgramIndex, template: ProgramTemplate, log: SessionLog, optional?: 5|6): ProgramIndex {
  const source = log.program;
  if (!source || source.id !== template.id) throw new ProgramError();
  const prior = index.progress.find(p => p.id === source.id);
  if (!prior) throw new ProgramError();
  const next = nextDay(template, source.day, optional);
  if (prior.cursorId !== source.expectedCursorId || !prior.next || dayKey(prior.next) !== dayKey(source.day)
      || prior.lastSessionId === log.id || index.otherProgress?.some(p => p.id === source.id)) return index;
  return move(index, { id: source.id, next, cursorId: log.id, lastSessionId: log.id, fromCursorId: prior.cursorId });
}
