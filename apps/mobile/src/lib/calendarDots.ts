import { Temporal } from '@js-temporal/polyfill';

import { dueDate } from './dayMath.ts';
import { type NextOccurrence, occurrenceDates } from './occurrences.ts';
import type { Task } from './shared.ts';

export interface DayDotMeta {
  /** Real scheduled open tasks on this date (renders solid dots). */
  real?: number;
  /** Repeat-preview-only occurrences on this date (renders hollow dots). */
  preview?: number;
  /** Overdue open tasks on this date (renders danger red dot). */
  overdue?: boolean;
}

type DotKind = 'overdue' | 'real' | 'preview';

/** The same compact workload marks in the two week strips and the month picker. */
export function calendarDots({ real = 0, preview = 0, overdue = false }: DayDotMeta = {}): DotKind[] {
  if (overdue && real) return real >= 3 ? ['overdue', 'overdue'] : ['overdue'];
  if (real) return real >= 3 ? ['real', 'real'] : preview ? ['real', 'preview'] : ['real'];
  return preview >= 3 ? ['preview', 'preview'] : preview ? ['preview'] : [];
}

export function calendarDotLabel({ real = 0, preview = 0, overdue = false }: DayDotMeta = {}): string {
  const scheduled = real ? `, ${overdue ? '기한 지난 ' : ''}일정 ${real}개` : '';
  return preview ? scheduled + `, 반복 예정 ${preview}개` : scheduled;
}

/** A dated subtask is real. Only future occurrences of a repeating parent are previews. */
export function taskDayDots(
  tasks: readonly Task[], first: Temporal.PlainDate, last: Temporal.PlainDate, today: Temporal.PlainDate, next: NextOccurrence,
): Map<string, DayDotMeta> {
  const map = new Map<string, DayDotMeta>();
  const previewFrom = Temporal.PlainDate.compare(first, today) > 0 ? first : today.add({ days: 1 });
  const hasPreviewWindow = Temporal.PlainDate.compare(previewFrom, last) <= 0;
  const touch = (key: string): DayDotMeta => {
    let entry = map.get(key);
    if (!entry) {
      entry = {};
      map.set(key, entry);
    }
    return entry;
  };
  for (const task of tasks) {
    const on = dueDate(task);
    if (on && Temporal.PlainDate.compare(on, first) >= 0 && Temporal.PlainDate.compare(on, last) <= 0) {
      const meta = touch(on.toString());
      meta.real = (meta.real ?? 0) + 1;
      if (Temporal.PlainDate.compare(on, today) < 0) meta.overdue = true;
    }
    if (!task.parent_task_id && task.recurrence_rule && hasPreviewWindow) {
      for (const repeat of occurrenceDates(task, previewFrom, last, next)) {
        if (on && Temporal.PlainDate.compare(repeat, on) === 0) continue;
        const meta = touch(repeat.toString());
        meta.preview = (meta.preview ?? 0) + 1;
      }
    }
  }
  return map;
}
