import {
  dayKey, type DayRef, type PlanExercise, type ProgramDay, programLimits, type RepTarget, type SetGroup, validRpe,
} from '../../../../../../../packages/shared/workoutProgram.ts';
import { ensure, type Yield } from './limits.ts';
import type { Cells, Sheet } from './sheet.ts';

const compact = (s = '') => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const isNote = (s: string) => /^(?:notes?|비고|노트|참고사항)[:：]?$/.test(compact(s));
const number = (text: string, max: number) => {
  const n = Number(text);
  return /^\d+(?:\.0+)?$/.test(text) && n > 0 && n <= max ? n : undefined;
};
export function repTarget(input: string): RepTarget | null {
  const value = compact(input);
  const count = number(value, 9999);
  if (count) return count;
  const duration = /^(\d{1,5})(s|sec|초)$/.exec(value);
  if (duration && +duration[1] > 0 && +duration[1] <= 86400) return { seconds: +duration[1] };
  const range = /^(\d{1,4})[~∼–—-](\d{1,4})$/.exec(value);
  return range && +range[1] > 0 && +range[2] >= +range[1] ? { min: +range[1], max: +range[2] } : null;
}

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
  let unknown = 0;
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
        unknown++;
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
      const count = number(compact(sets), programLimits.sets);
      if (current.optional && title && (!count || title.includes('\n'))) {
        addText('choice', cellsToKeep.join('\n'));
        exercise = undefined;
        continue;
      }
      const continuation = !title && exercise && lastExerciseRow + 1 === n;
      if (!count || (!continuation && !title) || /[\n\r\u2028\u2029]/.test(title) || title.length > programLimits.name) {
        addText('note', cellsToKeep.join('\n'));
        unknown++;
        exercise = undefined;
        continue;
      }
      const target = repTarget(reps);
      const effort = Number(compact(rpe).replace(/^@/, ''));
      const targetRpe = validRpe(effort) ? effort : null;
      const type = compact(heading);
      const kind = /^(?:warm-?up|워밍업|웜업|준비)(?:세트|set)?$/.test(type) ? 'warmup' :
        /^(?:top|탑|톱)(?:세트|set)?$/.test(type) ? 'top' :
        /^(?:back-?off|백오프)(?:세트|set)?$/.test(type) ? 'backoff' : 'work';
      const other = [kind === 'work' ? heading : '', !target && reps, !targetRpe && rpe].filter(Boolean).join(' · ');
      const group: SetGroup = { id: 'g' + n, kind, sets: count, reps: target, targetRpe };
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
      if (other) {
        unknown++;
        exercise.note = [exercise.note, other].filter(Boolean).join('\n');
        ensure(exercise.note.length <= programLimits.text, 'limit');
      }
    }
    for (let d = 1; d <= 4; d++) ensure(seen.has(d), 'days');
  }
  for (const day of days) {
    ensure(day.items.length && (day.optional || day.items.some(item => item.type === 'exercise')), 'days');
  }
  return { days, unknown };
}
