import assert from 'node:assert/strict';
import { test } from 'node:test';

import { inShiftedWindow, isOverdue, planOverdueMove, rescheduledOccurrence, rescheduledOverdueFields } from './overdue.ts';

const zone = 'Asia/Seoul';
const at = (iso: string) => Date.parse(iso);
// Saturday 2026-11-28 12:00 KST.
const noon = at('2026-11-28T03:00:00Z');
// Sunday 2026-11-29 01:00 KST: still Saturday for an owner whose day starts at 02:00.
const lateNight = at('2026-11-28T16:00:00Z');

const task = (over: Partial<Parameters<typeof planOverdueMove>[0][number]>) => ({
  id: 'a', due_at: '2026-11-26T00:00:00Z', timezone: zone, all_day: false, recurrence_rule: null, recurrence_local_time: null,
  ...over,
});

test('the shifted window is the gap between midnight and the day start', () => {
  assert.equal(inShiftedWindow(zone, noon, 2), false);
  assert.equal(inShiftedWindow(zone, lateNight, 2), true);
  assert.equal(inShiftedWindow(zone, lateNight, 0), false);
});

test('overdue follows the owner day start', () => {
  const saturdayMorning = task({ due_at: '2026-11-28T00:00:00Z' }); // Sat 09:00 KST
  assert.equal(isOverdue(saturdayMorning, lateNight, 0), true);
  assert.equal(isOverdue(saturdayMorning, lateNight, 2), false);
});

test('a one-off task whose time has passed becomes all-day today; a later time keeps its time', () => {
  // Thu 09:00 KST → today 09:00 has passed at noon.
  assert.deepEqual(rescheduledOverdueFields(task({}), noon), { due_at: '2026-11-27T15:00:00Z', all_day: true });
  // Thu 21:00 KST → today 21:00 is still ahead.
  assert.deepEqual(rescheduledOverdueFields(task({ due_at: '2026-11-26T12:00:00Z' }), noon), { due_at: '2026-11-28T12:00:00Z', all_day: false });
});

test('the target day is the logical today inside the shifted window', () => {
  const fields = rescheduledOverdueFields(task({ due_at: '2026-11-26T12:00:00Z' }), lateNight, 2);
  // Saturday 21:00 KST has passed at Sunday 01:00, so it lands on Saturday as an all-day task.
  assert.deepEqual(fields, { due_at: '2026-11-27T15:00:00Z', all_day: true });
});

test('repeating tasks are left to the server RPC and never patched as all-day', () => {
  const repeating = task({ id: 'r', recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '09:00:00' });
  const oneOff = task({ id: 'o' });
  const plan = planOverdueMove([repeating, oneOff], noon, 0, zone);
  assert.equal(plan.useRpc, true);
  assert.deepEqual(plan.patches.map((item) => item.id), ['o']);
});

test('inside the shifted window every overdue task is patched and the RPC is skipped', () => {
  const repeating = task({ id: 'r', recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '09:00:00' });
  const oneOff = task({ id: 'o', due_at: '2026-11-26T12:00:00Z' });
  const todayAlready = task({ id: 't', due_at: '2026-11-28T00:00:00Z' });
  const plan = planOverdueMove([repeating, oneOff, todayAlready], lateNight, 2, zone);
  assert.equal(plan.useRpc, false);
  assert.deepEqual(plan.patches, [
    { id: 'r', patch: { due_at: '2026-11-28T00:00:00Z', expected_due_at: '2026-11-26T00:00:00Z', preserve_recurrence: true } },
    { id: 'o', patch: { due_at: '2026-11-27T15:00:00Z', all_day: true } },
  ]);
});

test('a move sent on a later day moves only what was overdue when it was tapped, to that day', () => {
  const nextMorning = at('2026-11-29T00:00:00Z');
  const repeating = task({ id: 'r', recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '09:00:00' });
  const evening = task({ id: 'o', due_at: '2026-11-26T12:00:00Z' });
  const dueThatDay = task({ id: 't', due_at: '2026-11-28T00:00:00Z' });
  assert.deepEqual(planOverdueMove([repeating, evening, dueThatDay], noon, 0, zone, nextMorning), {
    useRpc: false,
    patches: [
      { id: 'r', patch: { due_at: '2026-11-28T00:00:00Z', expected_due_at: '2026-11-26T00:00:00Z', preserve_recurrence: true } },
      { id: 'o', patch: { due_at: '2026-11-28T12:00:00Z', all_day: false } },
    ],
  });
  // Later on the same day the server still does it.
  assert.equal(planOverdueMove([repeating], noon, 0, zone, noon + 3_600_000).useRpc, true);
});

test('a repeating occurrence keeps the series time even when it has passed', () => {
  const repeating = task({ recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '08:30:00', due_at: '2026-11-25T23:30:00Z' });
  assert.equal(rescheduledOccurrence(repeating, noon), '2026-11-27T23:30:00Z');
  assert.equal(rescheduledOccurrence({ ...repeating, all_day: true }, noon), '2026-11-27T15:00:00Z');
});
