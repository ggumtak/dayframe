import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { focusBreakdown } from './breakdown.ts';

const row = (task: string | null, started: string, minutes: number, status = 'completed') => ({
  task, status, started_at: started, ended_at: new Date(Date.parse(started) + minutes * 60_000).toISOString(),
});
const date = (value: string) => Temporal.PlainDate.from(value);
const share = (rows: ReturnType<typeof row>[], first: string, last: string, start = 0) =>
  focusBreakdown(rows, date(first), date(last), 'Asia/Seoul', start, s => s.task ?? 'free');

test('focus time is summed per task over the range, longest first', () => {
  const rows = [
    row('a', '2026-12-01T09:00:00+09:00', 25), row('b', '2026-12-10T09:00:00+09:00', 50),
    row('a', '2026-12-14T23:30:00+09:00', 40), row(null, '2026-12-14T10:00:00+09:00', 5),
    row('a', '2026-12-05T09:00:00+09:00', 60, 'cancelled'), row('b', '2026-11-30T23:50:00+09:00', 30),
  ];
  const month = share(rows, '2026-12-01', '2026-12-14');
  assert.deepEqual(month.shares, [
    { key: 'a', seconds: 65 * 60, count: 2 }, { key: 'b', seconds: 50 * 60, count: 1 }, { key: 'free', seconds: 300, count: 1 },
  ]);
  assert.equal(month.seconds, 120 * 60);
  assert.equal(month.count, 4);
});

test('the range follows the owner\'s day start, and an unfinished or broken record is left out', () => {
  const rows = [row('late', '2026-12-01T02:00:00+09:00', 30), row('early', '2026-12-15T02:00:00+09:00', 30),
    { ...row('open', '2026-12-10T09:00:00+09:00', 1), ended_at: null }, { ...row('bad', '2026-12-10T09:00:00+09:00', 1), started_at: 'x' }];
  assert.deepEqual(share(rows, '2026-12-01', '2026-12-14', 4).shares.map(s => s.key), ['early']);
  assert.deepEqual(share(rows, '2026-12-01', '2026-12-14').shares.map(s => s.key), ['late']);
  assert.deepEqual(share([], '2026-12-01', '2026-12-14'), { seconds: 0, count: 0, shares: [] });
});
