import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { todayBadgeVisible } from './todayBadge.ts';

const zone = 'Asia/Seoul';
// 2026-12-02 01:30 in Seoul.
const now = Temporal.ZonedDateTime.from('2026-12-02T01:30[Asia/Seoul]').toInstant();
const yesterday = { due_at: '2026-12-01T03:00:00Z', timezone: zone };
const today = { due_at: '2026-12-02T03:00:00Z', timezone: zone };

test('the dot shows while something is overdue, unless it is turned off', () => {
  assert.equal(todayBadgeVisible('overdue', [today, yesterday], 0, now), true);
  assert.equal(todayBadgeVisible('off', [today, yesterday], 0, now), false);
  assert.equal(todayBadgeVisible('overdue', [today], 0, now), false);
  assert.equal(todayBadgeVisible('overdue', [{ due_at: null, timezone: zone }], 0, now), false);
});

test('the day starts at 하루 시작 시각: at 1:30 with a 2 o\'clock start, yesterday is still today', () => {
  assert.equal(todayBadgeVisible('overdue', [yesterday], 2, now), false);
  assert.equal(todayBadgeVisible('overdue', [yesterday], 1, now), true);
});
