import { Temporal } from '@js-temporal/polyfill';
import { dayKey, type DayRef, type LoggedExercise, type ProgramTemplate, type SessionLog } from '../../../../../../packages/shared/workoutProgram.ts';
import { startOfWeekOf, type WeekStartDay } from '../../tasks/weekNav.ts';
import { clean, type Entry, exerciseInfo } from '../model.ts';
import { copy, groupLabel } from './copy.ts';
import { type ProgramBook, extraFor } from './state.ts';

export type WeekRow = { label: string; plan: string[]; actual: string[] };
export type WeekRequest = { name: string; template?: ProgramTemplate; block?: DayRef['block'] };

function result(kg: string, reps: string, done: boolean, rpe?: number | null, seconds?: number) {
  if (!done) return copy.gap;
  const effort = rpe ? ' @' + rpe : '';
  const amount = seconds != null ? copy.time(seconds) : reps || copy.gap;
  return (kg ? kg + '×' : '') + amount + effort;
}

function performed(ex: LoggedExercise) {
  const warmups = new Set(ex.groups.filter(g => g.kind === 'warmup').map(g => g.id));
  return ex.sets.filter(s => !warmups.has(s.groupId)).map(s =>
    result(s.kg, s.reps, s.done, s.actualRpe, s.actualSeconds)).join('  ·  ');
}

// Link a substitute back to the prescribed day and exercise. Never match
// an unrelated template just because two imported IDs share row numbers.
export function blockWeeks(name: string, template: ProgramTemplate, block: number, logs: SessionLog[]): WeekRow[] {
  const key = clean(name);
  const rows: WeekRow[] = Array.from({ length: 4 }, (_, i) => ({ label: copy.week(i + 1), plan: [], actual: [] }));
  const planned = new Set<string>();
  const targets = rows.map(() => new Map<string, number[]>());
  for (const day of template.days) {
    if (day.block !== block) continue;
    for (const item of day.items) {
      if (item.type !== 'exercise' || clean(item.name) !== key) continue;
      planned.add(dayKey(day) + '/' + item.id);
      const week = targets[day.week - 1];
      const label = item.groups.map(groupLabel).join(' · ');
      week.set(label, [...week.get(label) ?? [], day.day]);
    }
  }
  targets.forEach((week, i) => {
    for (const [label, days] of week) rows[i].plan.push(copy.daysOf(days.sort((a, b) => a - b)) + '  ' + label);
  });
  for (const log of logs) {
    if (log.program?.id !== template.id || log.program.day.block !== block) continue;
    const day = log.program.day;
    for (const ex of log.blocks.flat()) {
      const same = clean(ex.name) === key;
      if (!same && !planned.has(dayKey(day) + '/' + ex.plannedExerciseId)) continue;
      const text = performed(ex);
      if (text) rows[day.week - 1].actual.push([copy.day(day.day), !same && ex.name, text].filter(Boolean).join('  '));
    }
  }
  return rows;
}

export function calendarWeeks(name: string, date: string, start: WeekStartDay, logs: Entry[], book: ProgramBook,
  dateOf: (start: number) => string): WeekRow[] {
  const key = clean(name);
  const end = startOfWeekOf(Temporal.PlainDate.from(date), start);
  const first = end.subtract({ days: 21 });
  const firstKey = first.toString();
  const rows: WeekRow[] = Array.from({ length: 4 }, (_, i) => {
    const from = first.add({ days: 7 * i });
    const short = (d: Temporal.PlainDate) => d.month + '월 ' + d.day + '일';
    return { label: short(from) + ' – ' + short(from.add({ days: 6 })), plan: [], actual: [] };
  });
  for (const log of logs) {
    const day = dateOf(log.start);
    // The v1 history selector is newest-first. Avoid scanning years of
    // entries or reading annotations outside the visible calendar window.
    if (day < firstKey) break;
    const index = Math.floor(first.until(Temporal.PlainDate.from(day)).days / 7);
    if (index < 0 || index > 3) continue;
    const extra = extraFor(book, log);
    log.blocks.forEach((block, i) => block.forEach(([label, sets], j) => {
      if (clean(exerciseInfo(label).name) !== key) return;
      const info = extra?.blocks[i][j];
      const text = info ? performed(info) : sets.map(([kg, reps, , done]) => result(kg, reps, done)).join('  ·  ');
      if (text) rows[index].actual.push(+day.slice(5, 7) + '월 ' + +day.slice(8) + '일  ' + text);
    }));
  }
  return rows;
}
