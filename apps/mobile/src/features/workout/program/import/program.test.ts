import assert from 'node:assert/strict';
import { test } from 'node:test';
import { programLimits, type RepTarget, type SetGroup, validRpe } from '../../../../../../../packages/shared/workoutProgram.ts';
import { prescription as readRow, repTarget as readReps } from './program.ts';

// Frozen workbook grammar from 551c722e, independent of the shared parser.
const compact = (s = '') => s.normalize('NFKC').replace(/\s/g, '').toLowerCase();
const number = (text: string, max: number) => {
  const n = Number(text);
  return /^\d+(?:\.0+)?$/.test(text) && n > 0 && n <= max ? n : undefined;
};
function repTarget(input: string): RepTarget | null {
  const value = compact(input);
  const count = number(value, 9999);
  if (count) return count;
  const duration = /^(\d{1,5})(s|sec|초)$/.exec(value);
  if (duration && +duration[1] > 0 && +duration[1] <= 86400) return { seconds: +duration[1] };
  const range = /^(\d{1,4})[~∼–—-](\d{1,4})$/.exec(value);
  return range && +range[1] > 0 && +range[2] >= +range[1] ? { min: +range[1], max: +range[2] } : null;
}

// RIR and RPE have different scales. Never infer an RPE from a reserve
// value, or multiply a sets column by an embedded set count a second time.
function prescription(sets: string, reps: string, rpe: string) {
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

test('rep text and prescription rows match the 551c722e workbook grammar', () => {
  const texts = ['', '0', '1', '1.0', '1.5', '9999', '10000', '８', '8회', '8-12회', '8 – 12', '8∼12',
    '8—12', '8~12', '12-8', '0-8', '30s', '30 SEC', '30초', '0초', '86400s', '86401s', '1분', '1 min',
    'AMRAP', '8 each', '8회씩', '8/side', '3x8', '3x8 each', '3×8회씩', '3x8/side', '３ Ｘ ８ / SIDE', '?'];
  for (const reps of texts) {
    assert.deepEqual(readReps(reps), repTarget(reps), reps);
    for (const sets of ['', ' ', '0', '1', '3', '3.0', '100', '101', '?']) {
      for (const rpe of ['', '7', '@7.5', 'RPE 8', 'RIR 0', 'RIR 2.5', 'RIR 11', '10.5', '?']) {
        assert.deepEqual(readRow(sets, reps, rpe), prescription(sets, reps, rpe), JSON.stringify([sets, reps, rpe]));
      }
    }
  }
});
