import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import {
  defaultPlanning, isPlanningKey, planningDayKey, planningKey, planningMaxMs, planningWindow, readPlanning,
  readPlanningSettings,
} from '../packages/shared/planning.ts';

const date = '2026-12-19';
const key = planningDayKey(date);
const outcome = { version: 1, date, at: '2026-12-19T00:00:00.000Z', status: 'done' };
const seoul = (time: string) => Temporal.ZonedDateTime.from(date + 'T' + time + '[Asia/Seoul]');

test('planning is opt-in and uses two canonical record key families', () => {
  assert.deepEqual(defaultPlanning, { version: 1, enabled: false, openOnBoot: false, quietUntilDone: false, cutoffMinutes: 720 });
  assert.equal(key, 'dayframe-planning-days-v1/' + date);
  assert.ok([planningKey, key].every(k => isPlanningKey(k) && /^dayframe-[a-z0-9-]+(\/\d{4}-\d{2}-\d{2})?$/.test(k)));
  for (const k of [planningKey + '/' + date, key + '/', 'dayframe-planning-v2', 'dayframe-planning-days-v1']) {
    assert.equal(isPlanningKey(k), false);
    assert.throws(() => readPlanning(k, outcome));
  }
  assert.throws(() => planningDayKey('2026-02-29'));
});

test('only versioned, typed planning data can cross the record boundary', () => {
  for (const patch of [{ version: 2 }, { ruleId: 'secret' }, { quietUntilDone: 1 }, { enabled: null }, { openOnBoot: 'off' },
    { cutoffMinutes: -1 }, { cutoffMinutes: 1440 }, { cutoffMinutes: 0.5 }, { writeId: 'bad id' }]) {
    assert.throws(() => readPlanningSettings({ ...defaultPlanning, ...patch }));
  }
  for (const patch of [{ status: 'pending' }, { date: '2026-12-18' }, { at: 'today' }, { at: '2026-02-30T00:00:00.000Z' },
    { granted: true }, { version: 2 }, { writeId: 1 }]) {
    assert.throws(() => readPlanning(key, { ...outcome, ...patch }));
  }
  assert.deepEqual(readPlanning(key, outcome), outcome);
  const skipped = { ...outcome, status: 'skipped', writeId: 'mcp-ID_1' };
  assert.deepEqual(readPlanning(key, skipped), skipped);
  assert.deepEqual(readPlanning(planningKey, { ...defaultPlanning, openOnBoot: true }), { ...defaultPlanning, openOnBoot: true });
});

test('the planning window starts at logical day rollover and excludes the exact cutoff', () => {
  const previous = planningWindow(seoul('03:59:59'), 4, 720);
  assert.equal(previous.date, '2026-12-18');
  assert.equal(previous.inWindow, false);
  const start = planningWindow(seoul('04:00'), 4, 720);
  assert.equal(start.date, date);
  assert.equal(start.startMs, previous.nextMs);
  assert.ok(start.inWindow);
  assert.equal(start.endMs, seoul('12:00').epochMilliseconds);
  assert.ok(planningWindow(seoul('10:29'), 4, 630).inWindow);
  assert.equal(planningWindow(seoul('10:30'), 4, 630).inWindow, false);
  assert.equal(planningWindow(seoul('04:00'), 4, 210).inWindow, false);
  assert.equal(planningWindow(seoul('04:00'), 4, 240).inWindow, false);
  assert.throws(() => planningWindow(seoul('12:00'), 6, 720));
  assert.throws(() => planningWindow(seoul('12:00'), 4, NaN));
});

test('the 12 hour maximum is elapsed time, the next day is a calendar boundary across DST', () => {
  const window = (date: string, hour = 0) =>
    planningWindow(Temporal.ZonedDateTime.from(date + 'T08:00[America/New_York]'), hour, 1439);
  for (const [date, hours] of [['2026-03-08', 23], ['2026-11-01', 25]] as const) {
    const w = window(date);
    assert.equal(w.endMs - w.startMs, planningMaxMs);
    assert.equal(w.nextMs - w.startMs, hours * 3600000);
  }
  assert.equal(window('2026-03-08', 2).startMs, Date.parse('2026-03-08T07:00Z'));
  assert.equal(window('2026-11-01', 1).startMs, Date.parse('2026-11-01T05:00Z'));
  const gap = Temporal.ZonedDateTime.from('2026-03-08T03:10[America/New_York]');
  assert.equal(planningWindow(gap, 3, 150).inWindow, false);
});
