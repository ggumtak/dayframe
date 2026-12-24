import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { memoChange, personalKey } from '../../../../../packages/shared/personalRecords.ts';
import { parseRecordDate, reviewSaturdayKey } from '../../../../../packages/shared/recordDate.ts';
import { parseWeeklyMemo, writeWeeklyMemo } from '../../../../../packages/shared/weeklyMemo.ts';
import { parseDiaryMap, parseMistakeStoreState, parsePlainDate, weekRangeFor } from './model.ts';

test('owner-local Sunday starts a new review week in Seoul and across both New York clock changes', () => {
  for (const [zone, instant, date, start, end] of [
    ['Asia/Seoul', '2026-01-03T14:59:59Z', '2026-01-03', '2025-12-28', '2026-01-03'],
    ['Asia/Seoul', '2026-01-03T15:00:00Z', '2026-01-04', '2026-01-04', '2026-01-10'],
    ['America/New_York', '2026-03-08T04:59:59Z', '2026-03-07', '2026-03-01', '2026-03-07'],
    ['America/New_York', '2026-03-08T05:00:00Z', '2026-03-08', '2026-03-08', '2026-03-14'],
    ['America/New_York', '2026-03-08T07:00:00Z', '2026-03-08', '2026-03-08', '2026-03-14'],
    ['America/New_York', '2026-11-01T05:30:00Z', '2026-11-01', '2026-11-01', '2026-11-07'],
    ['America/New_York', '2026-11-01T06:30:00Z', '2026-11-01', '2026-11-01', '2026-11-07'],
  ]) {
    const local = Temporal.Instant.from(instant).toZonedDateTimeISO(zone).toPlainDate();
    assert.equal(local.toString(), date);
    const range = weekRangeFor(local);
    assert.deepEqual([range.start.toString(), range.end.toString()], [start, end]);
    const state = parseMistakeStoreState(JSON.stringify({
      entries: [{ id: 'a', date, rawText: 'A' }], reviews: { [date]: {} },
    }));
    assert.equal(state.entries[0].date, date);
    assert.equal(state.entries[0].weekSaturday, end);
    assert.deepEqual(Object.keys(state.reviews), [end]);
    const change = memoChange(end, null, 'A');
    assert.equal(change.key, 'dayframe-mistake-weekly-memos-v1/' + end);
    assert.deepEqual(parseWeeklyMemo(end, change.value), { content: 'A' });
    assert.deepEqual(writeWeeklyMemo({}, start, 'A', ''), {});
    assert.throws(() => personalKey('weekly_memo', start), /Saturday/);
  }
});

test('a date is accepted exactly when Temporal accepts it', () => {
  const two = (n: number) => String(n).padStart(2, '0');
  for (const year of ['0000', '0001', '0099', '1900', '2000', '2024', '2026', '9999']) {
    for (let month = 0; month <= 13; month++) for (let day = 0; day <= 32; day++) {
      const key = year + '-' + two(month) + '-' + two(day);
      assert.equal(parseRecordDate(key) !== null, parsePlainDate(key) !== null, key);
    }
  }
});

test('shared dates match Temporal for leap days, year boundaries, every weekday and invalid stored keys', () => {
  for (const key of ['0000-01-07', '0099-12-31', '2000-02-29', '2024-02-29', '2026-12-31', '9999-12-31']) {
    const day = parsePlainDate(key)!;
    for (let i = 0; i < 7; i++) {
      const local = day.subtract({ days: i });
      const parsed = parseRecordDate(local.toString())!;
      assert.equal(reviewSaturdayKey(parsed), local.add({ days: (13 - local.dayOfWeek) % 7 }).toString());
    }
  }
  for (const key of ['1900-02-29', '2026-02-29', '2024-02-30', '2026-04-31', '2026-13-01',
    '2026-1-03', '2026-01-03T00:00:00Z', '2026-01-03 ', '']) {
    assert.equal(parsePlainDate(key), null);
    assert.equal(parseRecordDate(key), null);
    assert.deepEqual(parseDiaryMap(JSON.stringify({ [key]: { content: 'A' } })), {});
    assert.equal(parseWeeklyMemo(key, { content: 'A' }), null);
  }
});
