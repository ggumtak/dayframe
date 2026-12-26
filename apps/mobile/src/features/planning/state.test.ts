import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { logicalDayStart, logicalToday } from '../../lib/dayMath.ts';
import { mergeDevice, sanitizeDevice, transferableDeviceKey } from '../backup/device.ts';
import {
  changePlanning, defaultPlanning, exportPlanning, importPlanning, planningDay, planningDayKey, planningKey, planningPages,
  planningSettings, planningWindow, recordPlanningDay, type PlanningDay,
} from './state.ts';

const date = '2026-12-19';
const dayKey = planningDayKey(date);
const done: PlanningDay = { version: 1, date, status: 'done', at: '2026-12-19T01:30:00.000Z' };
const skipped: PlanningDay = { ...done, status: 'skipped' };

test('the planning clock agrees with Today across local dates, offsets and DST', () => {
  for (const zone of ['Asia/Seoul', 'America/New_York', 'Australia/Lord_Howe']) {
    for (const stamp of ['2026-03-08T07:01Z', '2026-11-01T06:01Z', '2026-12-31T15:00Z', '2026-10-03T15:30Z']) {
      for (const hour of [0, 1, 2, 4, 5]) {
        const now = Temporal.Instant.from(stamp);
        const expected = logicalToday(zone, hour, now);
        const window = planningWindow(now.toZonedDateTimeISO(zone), hour, 720);
        assert.equal(window.date, expected.toString());
        assert.equal(window.startMs, logicalDayStart(expected, zone, hour).epochMilliseconds);
        assert.equal(window.nextMs, logicalDayStart(expected.add({ days: 1 }), zone, hour).epochMilliseconds);
      }
    }
  }
});

test('planning completion is idempotent and can upgrade a skip, with no implicit pending record', () => {
  const empty = new Map();
  assert.equal(planningSettings(empty), defaultPlanning);
  assert.equal(planningDay(empty, date), undefined);
  assert.equal(changePlanning(empty, { enabled: false }), empty);
  assert.throws(() => changePlanning(empty, { cutoffMinutes: 1440 }));
  assert.throws(() => changePlanning(empty, { accessGranted: true } as never));
  const skip = recordPlanningDay(empty, skipped);
  const complete = recordPlanningDay(skip, done);
  assert.equal(planningDay(complete, date)?.status, 'done');
  assert.equal(recordPlanningDay(complete, skipped), complete);
  assert.equal(recordPlanningDay(complete, { ...done, at: '2026-12-19T02:00:00.000Z' }), complete);
  assert.equal(planningDay(complete, '2026-12-20'), undefined);
});

test('backup is additive and includes no rule identity, access, account cache or enrollment', () => {
  const book = recordPlanningDay(changePlanning(new Map(), { enabled: true, openOnBoot: true }), done);
  const data = exportPlanning(book);
  assert.deepEqual(Object.keys(data).sort(), [dayKey, planningKey].sort());
  assert.equal(transferableDeviceKey(planningKey), false);
  assert.deepEqual(sanitizeDevice({ ...data, 'local/planning-v1/owner': 'private', ruleId: 'id' }), data);
  assert.throws(() => sanitizeDevice({ [planningKey]: JSON.stringify({ ...defaultPlanning, granted: true }) }));
  const imported = Object.entries(mergeDevice({}, data)).reduce((b, [key, raw]) => importPlanning(b, key, raw), new Map());
  assert.deepEqual(exportPlanning(imported), data);
  const old = exportPlanning(recordPlanningDay(changePlanning(new Map(), { openOnBoot: true }), skipped));
  assert.deepEqual(mergeDevice(old, data), {});
  assert.equal(importPlanning(book, planningKey, old[planningKey]), book);
});

test('a lost reply followed by an edit rebases on the submitted value, including after a restart', () => {
  const a = changePlanning(new Map(), { enabled: true });
  const sent = new Map([[planningKey, { key: planningKey, revision: 0, value: planningSettings(a) }]]);
  const b = planningPages.duringExchange(a, changePlanning(a, { enabled: false, cutoffMinutes: 550 }), sent);
  const result = planningPages.receivePages(b, [{ record_key: planningKey, revision: 1, payload: planningSettings(a) }], new Map());
  assert.deepEqual(planningSettings(result), { ...defaultPlanning, cutoffMinutes: 550 });
  assert.equal(result.get(planningKey)?.revision, 1);
  assert.ok(result.get(planningKey)?.pending);
});
