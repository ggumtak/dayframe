import assert from 'node:assert/strict';
import { test } from 'node:test';

import { prepareInsert } from '../../lib/backupAccess.ts';
import { writes } from '../../data/keys.ts';
import { conflicts, refreshPlan } from './pending.ts';
import { bellTimes, minuteChoices, soundLine } from './copy.ts';
import { completed, type Receipt, reconcile, waiting } from './settlement.ts';
import { changeSettings, defaults, exportMeditation, importMeditation, isMeditation, meditationId, meditationKey,
  mergeSettings, readMeditation, settings } from './state.ts';

const owner = '00000000-0000-4000-8000-000000000001';
const target = { kind: 'habit', id: owner } as const;
const id = meditationId(owner);
const r: Receipt = { owner, id, step: 'terminal', outcome: 'natural', total: 600000, active: 600000, started: Date.now() - 780000,
  finished: Date.now(), elapsed: 780000, spec: { settings: defaults, revision: 1, zone: 'UTC', hour: 0, date: '2026-12-20',
    target: { ...target, observed: null, desired: 1 } } };

test('strict account page, atomic conflict, backups drop links and never replace local choices', () => {
  for (const bad of [{ version: 2 }, { durationMinutes: 1.5 }, { soundVolume: NaN }, { path: '' },
    { completionTarget: { ...target, name: '' } }, { completionTarget: { kind: 'none', id: owner } }]) {
    assert.throws(() => readMeditation(meditationKey, { ...defaults, ...bad }));
  }
  const local = { ...defaults, durationMinutes: 12, completionTarget: target };
  const merged = mergeSettings(defaults, local, { ...defaults, endBell: false, completionTarget: { kind: 'task', id } });
  assert.deepEqual(merged, { ...defaults, durationMinutes: 12, endBell: false, bindingConflict: true });
  const book = changeSettings(new Map(), local);
  const raw = exportMeditation(book)[meditationKey]!;
  assert.equal(settings(importMeditation(new Map(), raw)).completionTarget.kind, 'none');
  assert.equal(importMeditation(book, raw), book);
});

test('settings without a fade get the default, 0 plays to the end, and the choice merges like the others', () => {
  const { fadeAfterMinutes, ...old } = defaults;
  assert.equal(fadeAfterMinutes, 4);
  assert.deepEqual(readMeditation(meditationKey, old), defaults);
  assert.equal(readMeditation(meditationKey, { ...old, fadeAfterMinutes: 0 }).fadeAfterMinutes, 0);
  for (const bad of [-1, 181, 1.5, '4', null, undefined]) {
    assert.throws(() => readMeditation(meditationKey, { ...old, fadeAfterMinutes: bad }));
  }
  assert.throws(() => readMeditation(meditationKey, undefined));
  const end = { ...defaults, fadeAfterMinutes: 0 };
  assert.equal(mergeSettings(defaults, end, { ...defaults, durationMinutes: 20 }).fadeAfterMinutes, 0);
});

test('the bells of a session leave out the end, and an interval too long for it says nothing', () => {
  assert.equal(bellTimes(5, 10), '5분에 중간 종소리가 1번 울려요');
  assert.equal(bellTimes(5, 12), '5, 10분에 중간 종소리가 2번 울려요');
  assert.equal(bellTimes(1, 10), '1, 2, 3, 4…분에 중간 종소리가 9번 울려요');
  for (const [interval, total] of [[0, 10], [10, 10], [11, 10]] as const) assert.equal(bellTimes(interval, total), undefined);
});

test('the page names only bells that will ring', () => {
  const s = { ...defaults, durationMinutes: 5, intervalBellMinutes: 5, endBell: false };
  assert.equal(soundLine('빗소리', 5, s), '빗소리');
  assert.equal(soundLine('빗소리', 5, { ...s, endBell: true }), '빗소리 · 마무리 종');
  assert.equal(soundLine('빗소리', 5, { ...s, durationMinutes: 6 }), '빗소리 · 5분마다 종');
  assert.equal(soundLine('빗소리', 5, s, 10), '빗소리 · 5분마다 종', 'a session that was made longer');
  assert.equal(soundLine('빗소리', 5, { ...s, endBell: true }, 10, 0), '빗소리', 'bells without volume');
});

test('minutes that were typed in stay among the choices, also after 끝까지 이어짐 took their place', () => {
  const fade = [2, 4, 6, 10, 0];
  assert.deepEqual(minuteChoices(fade, 17), [2, 4, 6, 10, 17, 0]);
  assert.deepEqual(minuteChoices(fade, 5), [2, 4, 5, 6, 10, 0]);
  assert.deepEqual(minuteChoices([0, 1, 3, 5, 10], 7), [0, 1, 3, 5, 7, 10]);
  assert.deepEqual(minuteChoices([5, 10], 7), [5, 7, 10]);
  for (const other of [0, 4]) assert.equal(minuteChoices(fade, other), fade);
});

test('tagged net minutes round trip, no short or interrupted credit', () => {
  assert.ok(isMeditation(id) && !isMeditation(owner) && !isMeditation(id.replace('-8', '-4')));
  const row = completed(r)!;
  assert.equal(Date.parse(row.ended_at!) - r.started, 600000);
  assert.deepEqual(prepareInsert(owner, 'focus_sessions', row), [row]);
  assert.equal(completed({ ...r, active: 59999, outcome: 'save' }), undefined);
  assert.equal(completed({ ...r, active: 170000 }), undefined);
});

test('mixed-case stored bindings resolve and merge without spurious conflicts', () => {
  const canonical = { ...defaults, completionTarget: { kind: 'task' as const, id } };
  const mixed = { ...defaults, completionTarget: { kind: 'task' as const, id: id.toUpperCase() } };
  assert.deepEqual(readMeditation(meditationKey, mixed), canonical);
  assert.deepEqual(mergeSettings(defaults, mixed, canonical), canonical);
});

test('a record waiting for the owner keeps no timer running, an unsent or unwritten one does', () => {
  const at = (step: Receipt['step']) => ({ ...r, step });
  assert.equal(waiting(0, []), false);
  assert.equal(waiting(2, [at('review'), at('review')]), false);
  assert.equal(waiting(2, [at('review'), at('sending')]), true);
  assert.equal(waiting(2, [at('review')]), true); // The phone was full: one is still only in memory.
});

test('only conflicting writes hold a receipt and optimistic lists are left intact', () => {
  const write = (mutationKey: readonly string[], variables: unknown) => ({ mutationKey, variables, status: 'pending' });
  const rename = write(writes.updateProject, { id: owner });
  const other = write(writes.startFocus, { id: owner });
  const log = write(writes.setHabitLog, { habitId: owner, date: r.spec.date });
  assert.equal(conflicts(r, rename), false);
  assert.equal(conflicts(r, other), false);
  assert.equal(conflicts(r, write(writes.deleteFocus, id)), true);
  assert.equal(conflicts(r, log), true);
  assert.equal(conflicts(r, write(writes.setHabitLog, { habitId: id, date: r.spec.date })), false);
  assert.deepEqual(refreshPlan(r, [rename, other]).map(p => p.defer), [true, false, false]);
  assert.deepEqual(refreshPlan({ ...r, spec: { ...r.spec, target: null } }, [rename]),
    [{ queryKey: ['focus-sessions'], defer: false }]);
});

test('clock jumps retain focus minutes and hold task recurrence for review', async () => {
  const task = { kind: 'task' as const, id: owner, due_at: null, occurrence_at: null, updated_at: '2025-12-15T08:00:00Z',
    recurrence_rule: 'FREQ=DAILY', recurrence_mode: 'schedule' as const, recurrence_anchor_at: null, timezone: 'UTC', includeOverdue: false };
  for (const drift of [{ clockChanged: true }, { finished: r.finished + 3 * 86400000 }]) {
    let saved = 0;
    let review = false;
    await reconcile({ ...r, ...drift, spec: { ...r.spec, target: task } }, {
      current: () => true, checkpoint: async () => {}, insert: async row => { saved = Date.parse(row.ended_at!) - r.started; },
      read: async () => undefined, missing: async () => false, apply: async () => assert.fail(),
      refresh: async receipt => { review = receipt.step === 'review'; }, ack: async () => assert.fail(),
    });
    assert.equal(saved, 600000);
    assert.ok(review);
  }
});

test('death after each durable step and lost insert replies cannot double credit or redirect', async () => {
  let cursor = r;
  let writes = 0, applied = 0, ack = false;
  const run = () => reconcile(cursor, {
    current: () => true, checkpoint: async (_, step, patch) => {
      assert.equal(step, cursor.step);
      cursor = { ...cursor, ...patch };
      throw Error('restart');
    },
    insert: async () => { writes++; throw Error('lost'); }, read: async () => completed(r),
    apply: async req => { applied++; assert.equal(req.target.id, owner); return 'applied'; },
    missing: async () => false, refresh: async () => {}, ack: async () => { ack = true; },
  });
  for (let i = 0; i < 4; i++) await assert.rejects(run(), /restart/);
  await run();
  assert.deepEqual([writes, applied, ack], [1, 1, true]);
});

test('an unconfirmed pre-ledger delivery cannot recreate a deleted habit check-in', async () => {
  const { date, zone, hour } = r.spec;
  let review = false;
  await reconcile({ ...r, step: 'sending', request: {
    date, zone, hour, session: id, target: r.spec.target!, finished: new Date(r.finished).toISOString(),
  } }, {
    current: () => true, checkpoint: async () => {}, insert: async () => assert.fail(),
    read: async () => undefined, missing: async () => false, apply: async () => assert.fail(),
    refresh: async receipt => { review = receipt.step === 'review'; }, ack: async () => assert.fail(),
  });
  assert.ok(review);
});

test('minutes recovered after the app was closed are recorded once and never complete the linked item', async () => {
  // Reopened a day later: only the minutes on the disk count, not the time until then.
  let cursor: Receipt = { ...r, outcome: 'save', active: 300000, finished: r.finished + 86400000, elapsed: 86400000 };
  const rows: string[] = [];
  let ack = 0;
  await reconcile(cursor, {
    current: () => true, checkpoint: async (_, __, patch) => { cursor = { ...cursor, ...patch }; },
    insert: async row => { rows.push(row.id); assert.equal(Date.parse(row.ended_at!) - r.started, 300000); },
    read: async () => undefined, missing: async () => false, refresh: async () => {},
    apply: async () => { throw Error('credited'); }, ack: async () => { ack++; },
  });
  assert.deepEqual([rows, ack, cursor.request], [[id], 1, undefined]);
});
