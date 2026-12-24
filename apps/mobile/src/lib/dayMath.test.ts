import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { dueBucket, isPastDue, logicalDateForInstant, logicalToday, parsedDue } from './dayMath.ts';

test('logicalToday shifts day boundary by local wall-clock hour, staying accurate across DST transitions', () => {
  // Normal day in Seoul (no DST): dayStartHour = 2 keeps 00:00–01:59 on yesterday.
  assert.equal(logicalToday('Asia/Seoul', 2, Temporal.Instant.from('2026-11-25T01:59:00+09:00')).toString(), '2026-11-24');
  assert.equal(logicalToday('Asia/Seoul', 2, Temporal.Instant.from('2026-11-25T02:00:00+09:00')).toString(), '2026-11-25');
  assert.equal(logicalToday('Asia/Seoul', 0, Temporal.Instant.from('2026-11-25T00:01:00+09:00')).toString(), '2026-11-25');

  // DST spring-forward in America/New_York: 2026-03-08 02:00 EST jumps to 03:00 EDT (UTC-4).
  // At 03:30 EDT (07:30Z) with dayStartHour = 4, wall hour is 3 (< 4) -> still 2026-03-07.
  assert.equal(logicalToday('America/New_York', 4, Temporal.Instant.from('2026-03-08T07:30:00Z')).toString(), '2026-03-07');
  // At 04:30 EDT (08:30Z) with dayStartHour = 4, wall hour is 4 (>= 4) -> 2026-03-08 (UTC-4h subtraction would wrongly give 03-07).
  assert.equal(logicalToday('America/New_York', 4, Temporal.Instant.from('2026-03-08T08:30:00Z')).toString(), '2026-03-08');

  // DST fall-back in America/New_York: 2026-11-01 01:00–01:59 repeats (EDT UTC-4 then EST UTC-5).
  // First 01:30 EDT (05:30Z) and second 01:30 EST (06:30Z) both have wall hour 1 (< 2) -> still 2026-10-31.
  assert.equal(logicalToday('America/New_York', 2, Temporal.Instant.from('2026-11-01T05:30:00Z')).toString(), '2026-10-31');
  assert.equal(logicalToday('America/New_York', 2, Temporal.Instant.from('2026-11-01T06:30:00Z')).toString(), '2026-10-31');
  // At 02:00 EST (07:00Z), wall hour is 2 (>= 2) -> 2026-11-01.
  assert.equal(logicalToday('America/New_York', 2, Temporal.Instant.from('2026-11-01T07:00:00Z')).toString(), '2026-11-01');
});

test('a due time and the logical today read the same as each field of the zoned time, around every clock change', () => {
  for (const zone of ['Asia/Seoul', 'America/New_York', 'Australia/Lord_Howe', 'Asia/Kathmandu', 'Pacific/Apia', 'UTC']) {
    for (const start of ['2026-03-07T20:00:00Z', '2026-04-04T10:00:00Z', '2026-10-03T10:00:00Z', '2026-10-31T20:00:00Z', '2011-12-30T00:00:00Z', '1969-12-31T12:00:00Z']) {
      for (let n = 0; n < 60; n++) {
        const at = Temporal.Instant.from(start).add({ minutes: n * 25 });
        const zoned = at.toZonedDateTimeISO(zone), due = parsedDue({ due_at: at.toString(), timezone: zone })!;
        assert.deepEqual([due.isoDate, due.date.toString(), due.minutes, due.epochMs],
          [zoned.toPlainDate().toString(), zoned.toPlainDate().toString(), zoned.hour * 60 + zoned.minute, at.epochMilliseconds]);
        const day = zoned.hour < 4 ? zoned.toPlainDate().subtract({ days: 1 }) : zoned.toPlainDate();
        assert.equal(logicalToday(zone, 4, at).toString(), day.toString());
      }
    }
  }
});

test('logicalDateForInstant parses valid instants with dayStartHour and returns null on malformed input', () => {
  assert.equal(logicalDateForInstant('2026-11-25T01:30:00+09:00', 'Asia/Seoul', 2)?.toString(), '2026-11-24');
  assert.equal(logicalDateForInstant('2026-11-25T02:30:00+09:00', 'Asia/Seoul', 2)?.toString(), '2026-11-25');
  assert.equal(logicalDateForInstant('2026-03-08T08:30:00Z', 'America/New_York', 4)?.toString(), '2026-03-08');
  assert.equal(logicalDateForInstant('not-a-date', 'Asia/Seoul', 2), null);
  assert.equal(logicalDateForInstant('', 'Asia/Seoul', 2), null);
  assert.equal(logicalDateForInstant('2026-11-25T01:30:00Z', 'Invalid/Zone', 2), null);
});

test('dueBucket and isPastDue respect dayStartHour and handle malformed ISO safely', () => {
  // 2026-11-25 01:00 KST: calendar today is Nov 25, logical today with dayStartHour=2 is Nov 24.
  const lateNight = Temporal.Instant.from('2026-11-25T01:00:00+09:00');
  const nov24AllDay = { due_at: '2026-11-24T00:00:00+09:00', timezone: 'Asia/Seoul', all_day: true };
  const nov25AllDay = { due_at: '2026-11-25T00:00:00+09:00', timezone: 'Asia/Seoul', all_day: true };
  const nov23AllDay = { due_at: '2026-11-23T00:00:00+09:00', timezone: 'Asia/Seoul', all_day: true };

  assert.equal(dueBucket(nov24AllDay, 0, lateNight), 'overdue');
  assert.equal(dueBucket(nov24AllDay, 2, lateNight), 'today');
  assert.equal(dueBucket(nov25AllDay, 2, lateNight), 'upcoming');
  assert.equal(dueBucket(nov23AllDay, 2, lateNight), 'overdue');
  assert.equal(dueBucket({ due_at: null, timezone: 'Asia/Seoul' }, 2, lateNight), 'none');
  assert.equal(dueBucket({ due_at: 'bad-iso', timezone: 'Asia/Seoul' }, 2, lateNight), 'none');

  // All-day isPastDue uses logical day boundary; timed isPastDue compares exact instants without throwing on bad ISO.
  assert.equal(isPastDue(nov24AllDay, 0, lateNight), true);
  assert.equal(isPastDue(nov24AllDay, 2, lateNight), false);
  assert.equal(isPastDue(nov23AllDay, 2, lateNight), true);
  assert.equal(isPastDue({ due_at: '2026-11-25T00:30:00+09:00', timezone: 'Asia/Seoul', all_day: false }, 2, lateNight), true);
  assert.equal(isPastDue({ due_at: '2026-11-25T01:30:00+09:00', timezone: 'Asia/Seoul', all_day: false }, 2, lateNight), false);
  assert.equal(isPastDue({ due_at: 'not-an-instant', timezone: 'Asia/Seoul', all_day: false }, 0, lateNight), false);
  assert.equal(isPastDue({ due_at: null, timezone: 'Asia/Seoul', all_day: false }, 0, lateNight), false);
});
