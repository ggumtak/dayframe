import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import {
  defaultPlanning, isPlanningKey, planningDayKey, planningKey, planningMaxMs, planningWindow, readPlanning,
  readPlanningSettings,
} from '../packages/shared/planning.ts';
import {
  bindingConflicts, isPlanningDraftKey, isPlanningExtraKey, laterDraft, mergeBindings, mergePlanningDrafts, planningBindingsKey,
  planningDraftKey, type PlanningDraft, readPlanningBindings, readPlanningDraft, readPlanningExtra, sameDraftContent,
  setPlanningBinding, unboundPlanning,
} from '../packages/shared/planningExtras.ts';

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

// Generic fixtures only. Never a real account's habit ids.
const morningId = '00000000-0000-4000-8000-0000000000a1';
const eveningId = '00000000-0000-4000-8000-0000000000b2';

test('legacy settings stay readable with companion bindings', () => {
  const bindings = { version: 1 as const, morningHabitId: morningId, eveningHabitId: eveningId };
  // The companion record is its own key family on the same server pattern, never a field of the 3.6.0 record.
  assert.ok([planningBindingsKey, 'dayframe-planning-drafts-v1/' + date]
    .every(k => isPlanningExtraKey(k) && !isPlanningKey(k) && /^dayframe-[a-z0-9-]+(\/\d{4}-\d{2}-\d{2})?$/.test(k)));
  assert.equal(isPlanningExtraKey(planningKey), false);
  assert.equal(isPlanningExtraKey('dayframe-planning-drafts-v1/2026-02-30'), false);
  // Exactly the strict 3.6.0 reader: the settings record never carries a binding.
  assert.throws(() => readPlanningSettings({ ...defaultPlanning, morningHabitId: morningId }));
  assert.deepEqual(readPlanning(planningKey, { ...defaultPlanning, enabled: true }), { ...defaultPlanning, enabled: true });
  assert.deepEqual(readPlanningExtra(planningBindingsKey, bindings), bindings);
  assert.deepEqual(readPlanningBindings({ ...bindings, writeId: 'mcp-ID_1' }), { ...bindings, writeId: 'mcp-ID_1' });
  // An explicitly cleared record is a real record. A draft is recognized but unread in this version.
  assert.deepEqual(setPlanningBinding(bindings, 'evening', null), { version: 1, morningHabitId: morningId, eveningHabitId: null });
  assert.deepEqual(setPlanningBinding(undefined, 'morning', null), unboundPlanning);
  assert.throws(() => readPlanningExtra('dayframe-planning-drafts-v1/' + date, { version: 1 }));
  // Three-way merge per role: unchanged sides yield, concurrent unbinding wins, never one id in both roles.
  const base = { version: 1 as const, morningHabitId: morningId, eveningHabitId: null };
  assert.deepEqual(mergeBindings(base, { ...base, eveningHabitId: eveningId }, { ...base, morningHabitId: null }),
    { version: 1, morningHabitId: null, eveningHabitId: eveningId });
  assert.deepEqual(mergeBindings(base, { ...base, morningHabitId: null }, { ...base, morningHabitId: eveningId }),
    { version: 1, morningHabitId: null, eveningHabitId: null });
  const collision = { ...base, morningHabitId: eveningId, writeId: 'remote' };
  assert.equal(mergeBindings(base, { ...base, eveningHabitId: eveningId }, collision), collision);
  assert.deepEqual(bindingConflicts(base, { ...base, eveningHabitId: eveningId }, collision), ['morning', 'evening']);
  assert.deepEqual(bindingConflicts(undefined, { ...unboundPlanning, morningHabitId: morningId },
    { ...unboundPlanning, morningHabitId: eveningId }), ['morning']);
});

test('invalid and duplicate role ids are rejected', () => {
  const ok = { version: 1 as const, morningHabitId: morningId, eveningHabitId: null };
  for (const patch of [{ version: 2 }, { morningHabitId: 'habit-1' }, { morningHabitId: morningId.toUpperCase() },
    { eveningHabitId: morningId }, { eveningHabitId: 7 }, { morningHabitId: undefined }, { writeId: 'bad id' },
    { title: 'Morning' }, { enabled: true }]) {
    assert.throws(() => readPlanningBindings({ ...ok, ...patch }), JSON.stringify(patch));
  }
  assert.throws(() => readPlanningBindings({ version: 1, morningHabitId: null }));
  assert.throws(() => readPlanningBindings([ok]));
  assert.throws(() => setPlanningBinding(ok, 'evening', morningId));
  assert.throws(() => setPlanningBinding(ok, 'evening', 'not-a-uuid'));
  assert.deepEqual(readPlanningBindings({ version: 1, morningHabitId: null, eveningHabitId: null }), unboundPlanning);
});

test('the evening draft is a strict, whole record that the bindings reader never accepts', () => {
  const day = '2026-12-21';
  const draftKey = planningDraftKey(day);
  const task = '00000000-0000-4000-8000-0000000000c3';
  const draft: PlanningDraft = { version: 1, date: day, dayKind: 'c_1a2b3c4d', mitIds: [task],
    occurrences: [{ id: task, due: '2026-12-21T09:00:00+09:00' }], updatedAt: '2026-12-20T13:00:00.000Z',
    writeId: '00000000-0000-4000-8000-0000000000d4' };
  assert.equal(draftKey, 'dayframe-planning-drafts-v1/2026-12-21');
  assert.ok(isPlanningDraftKey(draftKey) && isPlanningExtraKey(draftKey) && !isPlanningKey(draftKey));
  assert.throws(() => planningDraftKey('2026-02-30'));
  assert.deepEqual(readPlanningDraft(draftKey, draft), draft);
  // Old readers: 3.6.0 has no reader at all; the bindings reader refuses it, so it quarantines instead of guessing.
  assert.throws(() => readPlanningExtra(draftKey, draft));
  assert.throws(() => readPlanningSettings(draft));
  assert.throws(() => readPlanningDraft(planningDraftKey('2026-12-22'), draft));
  assert.deepEqual(readPlanningDraft(draftKey, { ...draft, dayKind: null, mitIds: [], occurrences: [] }).mitIds, []);
  // Whole-draft merge: an unchanged side yields; concurrent saves keep the later (updatedAt, writeId), never a union.
  const local = { ...draft, mitIds: [], occurrences: [], updatedAt: '2026-12-20T13:05:00.000Z', writeId: '00000000-0000-4000-8000-0000000000e5' };
  assert.deepEqual(mergePlanningDrafts(draft, undefined, local), { value: local });
  assert.deepEqual(mergePlanningDrafts(draft, draft, local), { value: local });
  assert.deepEqual(mergePlanningDrafts(draft, local, draft), { value: local });
  const remote = { ...draft, dayKind: 'work', writeId: '00000000-0000-4000-8000-0000000000f6' };
  assert.deepEqual(mergePlanningDrafts(undefined, local, remote), { value: local, loser: remote });
  assert.deepEqual(mergePlanningDrafts(undefined, remote, local), { value: local, loser: remote });
  const tie = { ...remote, updatedAt: local.updatedAt };
  assert.equal(laterDraft(tie, local), laterDraft(local, tie));
  // Same choices saved twice: no loser to keep.
  assert.ok(sameDraftContent(draft, { ...draft, updatedAt: local.updatedAt, writeId: local.writeId }));
  assert.equal(mergePlanningDrafts(undefined, draft, { ...draft, writeId: local.writeId }).loser, undefined);
});
