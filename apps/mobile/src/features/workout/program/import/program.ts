import {
  dayKey, type DayRef, type PlanExercise, type ProgramDay, programLimits, type SetGroup,
} from '../../../../../../../packages/shared/workoutProgram.ts';
import { compact, prescription } from '../../../../../../../packages/shared/workoutPlan.ts';
import { ensure, type Yield } from './limits.ts';
import type { Cells, Sheet } from './sheet.ts';

export { prescription, repTarget } from '../../../../../../../packages/shared/workoutPlan.ts';

const isNote = (s: string) => /^(?:notes?|비고|노트|참고사항)[:：]?$/.test(compact(s));
export type UnreadRow = Pick<DayRef, 'block'|'week'> & { day?: number; row: number; text: string };

function bands(sheet: Sheet) {
  for (const [row, cells] of sheet.rows.slice(0, 32)) {
    const columns: number[] = [];
    for (const [c, text] of cells) {
      if (c > 1 && /^(?:exercise|exercises|운동|운동명|운동종류)$/.test(compact(text))
          && /^(sets?|세트|세트수)$/.test(compact(cells.get(c + 1)))
          && /^(reps?|횟수|반복횟수)$/.test(compact(cells.get(c + 2)))
          && /^@?(?:목표)?rpe$/.test(compact(cells.get(c + 3)))) columns.push(c);
    }
    columns.sort((a, b) => a - b);
    if (columns.length === 4 && columns.every((c, i) => !i || c >= columns[i - 1] + 8)) return { row, columns };
  }
  ensure(false, 'header');
}

function label(text: string, block: number, week: number) {
  const clean = compact(text).replace(/\((?:선택사항|선택|optional)\)/g, '');
  const match = /^w(\d{1,2})d(\d{1,2})$/.exec(clean);
  if (!match) return;
  ensure((+match[1] === week || +match[1] === (block - 1) * 4 + week) && +match[2] >= 1 && +match[2] <= 6, 'days');
  return +match[2] as DayRef['day'];
}

// Only the plan columns are imported. Load, aReps and memo are intentionally
// excluded, including for unknown rows that become notes.
function values(cells: Cells, c: number) {
  return [c - 1, c, c + 1, c + 2, c + 3].map(col => cells.get(col) ?? '');
}

export async function programDays(sheet: Sheet, block: DayRef['block'], pause: Yield) {
  const header = bands(sheet);
  const days: ProgramDay[] = [];
  const unread: UnreadRow[] = [];
  for (const [i, column] of header.columns.entries()) {
    const week = (i + 1) as DayRef['week'];
    const seen = new Set<number>();
    const leading: { type: 'note'; id: string; text: string }[] = [];
    let current: ProgramDay | undefined, exercise: PlanExercise | undefined, lastExerciseRow = -1, visited = 0;
    for (const [n, cells] of sheet.rows) {
      if (n <= header.row) continue;
      if (++visited % 32 === 0) await pause();
      const [marker, title, sets, reps, rpe] = values(cells, column);
      const day = label(marker, block, week);
      if (day) {
        ensure(!seen.has(day), 'days');
        seen.add(day);
        current = { block, week, day, optional: day > 4, items: leading.splice(0) };
        days.push(current);
        exercise = undefined;
      }
      const heading = day ? '' : marker;
      const cellsToKeep = [heading, title, sets, reps, rpe].filter(Boolean);
      if (!cellsToKeep.length) continue;
      if (!current) {
        const text = cellsToKeep.join('\n');
        ensure(text.length <= programLimits.text && leading.length < programLimits.items, 'limit');
        leading.push({ type: 'note', id: [block, week, 'intro', n].join('-'), text });
        unread.push({ block, week, row: n, text });
        continue;
      }
      const id = dayKey(current) + '-' + n;
      const addText = (type: 'guidance'|'choice'|'note', text: string) => {
        if (!text) return;
        ensure(text.length <= programLimits.text, 'limit');
        current!.items.push({ type, id, text });
      };
      ensure(current.items.length < programLimits.items, 'limit');
      if (isNote(heading) || isNote(title)) {
        addText('note', cellsToKeep.filter(s => !isNote(s)).join('\n'));
        exercise = undefined;
        continue;
      }
      if (/저강도유산소/.test(compact(title || heading))) {
        addText('guidance', cellsToKeep.join('\n'));
        exercise = undefined;
        continue;
      }
      const target = prescription(sets, reps, rpe);
      if (current.optional && title && (!target || title.includes('\n'))) {
        addText('choice', cellsToKeep.join('\n'));
        exercise = undefined;
        continue;
      }
      const continuation = !title && exercise && lastExerciseRow + 1 === n;
      if (!target || (!continuation && !title) || /[\n\r\u2028\u2029]/.test(title) || title.length > programLimits.name) {
        addText('note', cellsToKeep.join('\n'));
        unread.push({ block, week, day: current.day, row: n, text: cellsToKeep.join('\n') });
        exercise = undefined;
        continue;
      }
      const type = compact(heading);
      const kind = /^(?:warm-?up|워밍업|웜업|준비)(?:세트|set)?$/.test(type) ? 'warmup' :
        /^(?:top|탑|톱)(?:세트|set)?$/.test(type) ? 'top' :
        /^(?:back-?off|백오프)(?:세트|set)?$/.test(type) ? 'backoff' : 'work';
      const group: SetGroup = { id: 'g' + n, kind, ...target };
      if (kind === 'work' && heading) group.rawLabel = heading;
      if (title) {
        exercise = { type: 'exercise', id, name: title, groups: [] };
        current.items.push(exercise);
      } else if (exercise) {
        const previous = exercise.groups.at(-1);
        if (kind !== 'warmup' && kind !== 'top') {
          if (previous?.kind === 'work') previous.kind = 'top';
          if (previous?.kind !== 'warmup') group.kind = 'backoff';
        }
      }
      ensure(exercise, 'days');
      ensure(exercise.groups.length < programLimits.sets, 'limit');
      exercise.groups.push(group);
      lastExerciseRow = n;
      if (group.rawLabel || group.rawReps || group.rawRpe) {
        unread.push({ block, week, day: current.day, row: n, text: cellsToKeep.join('\n') });
      }
    }
    for (let d = 1; d <= 4; d++) ensure(seen.has(d), 'days');
  }
  for (const day of days) {
    ensure(day.items.length && (day.optional || day.items.some(item => item.type === 'exercise')), 'days');
  }
  return { days, unread };
}
