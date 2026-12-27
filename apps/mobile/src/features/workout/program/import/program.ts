import {
  dayKey, type DayRef, type PlanExercise, type ProgramDay, programLimits, type RepTarget, type SetGroup, validRpe,
} from '../../../../../../../packages/shared/workoutProgram.ts';
import { ensure, type Yield } from './limits.ts';
import type { Cells, Sheet } from './sheet.ts';

const compact = (s = '') => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
// Every word the app ever used for these stays: a file written with the old ones reads as it always did.
const isNote = (s: string) => /^(?:notes?|비고|루틴메모|노트|참고사항)[:：]?$/.test(compact(s));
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

export type UnreadRow = Pick<DayRef, 'block'|'week'> & { day?: number; row: number; text: string };

// RIR and RPE have different scales. Never infer an RPE from a reserve
// value, or multiply a sets column by an embedded set count a second time.
export function prescription(sets: string, reps: string, rpe: string) {
  const value = compact(reps);
  const side = /^(?:(\d{1,3})[x×])?(\d{1,4})\/side$/.exec(value);
  const embedded = side?.[1] && number(side[1], programLimits.sets);
  const count = number(compact(sets), programLimits.sets) ?? (!sets && embedded);
  if (!count) return;
  const each = side && number(side[2], 9999);
  const target = each || repTarget(reps);
  const effort = compact(rpe);
  const reserve = /^rir(\d{1,2}(?:\.[05])?)$/.exec(effort);
  const rating = /^@?(?:rpe)?(\d{1,2}(?:\.[05])?)$/.exec(effort);
  const n = rating ? Number(rating[1]) : null;
  const result: Omit<SetGroup, 'id'|'kind'> = {
    sets: count, reps: target, targetRpe: validRpe(n) ? n : null,
  };
  if (each) result.perSide = true;
  if (value === 'amrap') result.amrap = true;
  else if (reps && (!target || (side?.[1] && count !== embedded))) result.rawReps = reps;
  if (reserve && +reserve[1] <= 10) result.targetRir = +reserve[1];
  else if (rpe && result.targetRpe === null) result.rawRpe = rpe;
  return result;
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
        /^(?:top|탑|톱|최고무게)(?:세트|set)?$/.test(type) ? 'top' :
        /^(?:back-?off|백오프|감량)(?:세트|set)?$/.test(type) ? 'backoff' : 'work';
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
