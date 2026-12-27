import { equalData } from '../../../../../../../packages/shared/dayChanges.ts';
import { parseRecordDate } from '../../../../../../../packages/shared/recordDate.ts';
import {
  type OneRM, type ProgramTemplate, programLimits, type Readiness, validMeasurement, validScore,
} from '../../../../../../../packages/shared/workoutProgram.ts';
import { ensure, xlsxLimits as limit, type Yield } from './limits.ts';
import type { Cells, Sheet } from './sheet.ts';

const normalized = (s = '') => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  .replace(/\((?:kg|1[-~–]10|점)\)|[:：]$/g, '');
const fields = {
  date: ['date', '날짜', '일자', '운동일'],
  bodyweightKg: ['bodyweight', 'weight', '체중', '몸무게'],
  overall: ['overall', '컨디션', '전체컨디션'],
  sleep: ['sleep', '수면', '수면상태', '수면의질'],
  nutrition: ['nutrition', '영양', '영양상태', '식사', '식단'],
  motivation: ['motivation', '동기', '동기부여', '의욕', '운동의욕'],
  confidence: ['confidence', '자신감'],
  stress: ['stress', '스트레스'],
  fatigue: ['fatigue', '피로', '피로도'],
};
type Field = keyof typeof fields;
type MaxField = 'squatKg'|'benchKg'|'deadliftKg';
function header(cells: Cells) {
  const columns = new Map<Field, number>();
  for (const [col, value] of cells) {
    const label = normalized(value);
    const field = (Object.keys(fields) as Field[]).find(k => fields[k].includes(label));
    if (field) columns.set(field, columns.has(field) ? 0 : col);
  }
  return columns.get('date') && columns.size > 1 ? columns : undefined;
}

export function excelDate(raw: string | undefined, date1904: boolean) {
  if (!raw) return;
  const match = /^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})\.?(?:T00:00:00(?:\.0+)?Z?)?$/.exec(raw);
  if (match) {
    const date = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0');
    return parseRecordDate(date) ? date : undefined;
  }
  // Only contemporary integral day serials. A year, score, time, or Excel's
  // nonexistent 1900-02-29 cannot silently become a measurement date.
  if (!/^\d{5}(?:\.0+)?$/.test(raw)) return;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(epoch + Number(raw) * 86400000).toISOString().slice(0, 10);
}
function kg(text = '') {
  const value = /^(\d{1,4}(?:\.\d+)?)\s*(?:kg)?$/i.exec(text);
  return value && validMeasurement(+value[1]) ? +value[1] : undefined;
}
// 1RM, or 1회 최고 무게 as the app calls it now (spaces are gone by here).
const isMax = (label: string) => /1rm|1회최고무게/.test(label);
function lift(text: string): MaxField | undefined {
  const label = text.replace(/\(?(?:1rm|1회최고무게)\)?/g, '');
  if (/^(squat|스쿼트|스쿼트중량)$/.test(label)) return 'squatKg';
  if (/^(bench|benchpress|벤치|벤치프레스)$/.test(label)) return 'benchKg';
  if (/^(deadlift|데드리프트|데드)$/.test(label)) return 'deadliftKg';
}

export async function homeData(sheet: Sheet, id: string, date: string, date1904: boolean, pause: Yield) {
  const readings = new Map<string, Readiness | null>();
  const weights = new Map<MaxField, number | null>();
  const targets = new Map<'goals'|'nutritionTargets', string | null>();
  let columns: Map<Field, number> | undefined, nearMax = -10, ignored = 0;
  for (let i = 0; i < sheet.rows.length; i++) {
    if (i % 32 === 0) await pause();
    const [n, cells] = sheet.rows[i];
    const labels = header(cells);
    if (labels) {
      columns = labels;
      continue;
    }
    if (columns) {
      const day = excelDate(cells.get(columns.get('date')!), date1904);
      if (day) {
        const row: Readiness = { id: id + '/ready/' + day, date: day };
        for (const [key, col] of columns) {
          const text = cells.get(col);
          if (!col || !text || key === 'date') continue;
          if (key === 'bodyweightKg') {
            const value = kg(text);
            if (value) row[key] = value;
            else ignored++;
          } else {
            const score = Number(text);
            if (/^\d+(?:\.0+)?$/.test(text) && validScore(score)) row[key] = score;
            else ignored++;
          }
        }
        if (Object.keys(row).length > 2) {
          const prior = readings.get(day);
          if (!prior && prior !== null) readings.set(day, row);
          else if (!equalData(prior, row)) {
            readings.set(day, null);
            ignored++;
          }
          ensure(readings.size <= limit.readiness, 'limit');
        }
        continue;
      }
    }
    const labelsInRow = [...cells].map(([c, value]) => [c, normalized(value)] as const);
    if (labelsInRow.some(([, name]) => /^(?:현재|current)?(?:1rm|1회최고무게)(?:기록)?$/.test(name))) nearMax = n;
    const next = sheet.rows[i + 1];
    const below = next && next[0] === n + 1 ? next[1] : undefined;
    const horizontal = labelsInRow.filter(([, key]) => lift(key)).length > 1;
    for (const [c, label] of labelsInRow) {
      const target = /^(목표|운동목표|goals?)$/.test(label) ? 'goals' :
        /^(영양목표|식단목표|nutritiontargets?)$/.test(label) ? 'nutritionTargets' : undefined;
      const right = cells.get(c + 1);
      if (target && right && right.length <= programLimits.text && !/^(name|이름|성명|프로그램|program)$/.test(normalized(right))) {
        targets.set(target, targets.has(target) && targets.get(target) !== right ? null : right);
      }
      const field = lift(label);
      if (!field || (!isMax(label) && n - nearMax > 4)) continue;
      // Accept a labelled vertical list or a clearly aligned header row.
      const inline = kg(right);
      const aligned = horizontal || isMax(label) ? kg(below?.get(c)) : undefined;
      if (inline && aligned && inline !== aligned) {
        weights.set(field, null);
        ignored++;
        continue;
      }
      const value = inline ?? aligned;
      if (value === undefined) continue;
      const prior = weights.get(field);
      if (prior !== undefined && prior !== value) {
        weights.set(field, null);
        ignored++;
      } else weights.set(field, value);
    }
  }
  const home: ProgramTemplate['home'] = {};
  for (const [key, value] of targets) if (value) home[key] = value;
  const maxima: OneRM[] = [];
  const max: OneRM = { id: id + '/max', date };
  for (const [key, value] of weights) if (value) max[key] = value;
  if (Object.keys(max).length > 2) maxima.push(max);
  const readiness = [...readings.values()].filter((r): r is Readiness => !!r);
  return { home, maxima, readiness, ignored };
}
