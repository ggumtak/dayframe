import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { onShownDay } from './shownDay.ts';

const tz = 'Asia/Seoul';
const friday9th = Temporal.PlainDate.from('2026-12-09');
const kst = (instant: string | null) => instant && Temporal.Instant.from(instant).toZonedDateTimeISO(tz).toPlainDateTime().toString();

// What the parser gives on its own at 14:30 KST on 2026-12-04 (the audit's probe): "14:00 회의" and "3시 회의" fall on
// today or tomorrow, whichever comes next; "09:00 회의" tomorrow. None has a date token.
const parsed = {
  '3시 회의': '2026-12-04T06:00:00Z', // 15:00 today
  '14:00 회의': '2026-12-05T05:00:00Z', // 14:00 tomorrow
  '09:00 회의': '2026-12-05T00:00:00Z', // 09:00 tomorrow
};

test('a time typed without a date lands on the day 할 일 shows, not today or tomorrow', () => {
  for (const [text, dueAt] of Object.entries(parsed)) {
    const due = onShownDay(dueAt, false, false, friday9th, tz);
    assert.equal(kst(due)?.slice(0, 10), '2026-12-09', text);
    assert.equal(kst(due)?.slice(11, 16), kst(dueAt)?.slice(11, 16), text + ' keeps its time');
  }
});

test('a typed date wins, all-day tasks and today keep what the parser gave', () => {
  const tomorrow3pm = '2026-12-05T06:00:00Z';
  assert.equal(onShownDay(tomorrow3pm, false, true, friday9th, tz), tomorrow3pm); // "내일 3시"
  assert.equal(onShownDay(tomorrow3pm, false, false, null, tz), tomorrow3pm); // 할 일 on today
  assert.equal(onShownDay('2026-12-04T15:00:00Z', true, false, friday9th, tz), '2026-12-04T15:00:00Z'); // all-day
  assert.equal(onShownDay(null, true, false, friday9th, tz), null);
});
