import assert from 'node:assert/strict';
import { test } from 'node:test';

import { prepareInsert } from '../../lib/backupAccess.ts';
import { completed, type Receipt, reconcile } from './settlement.ts';
import { changeSettings, defaults, exportMeditation, importMeditation, isMeditation, meditationId, meditationKey,
  mergeSettings, readMeditation, settings } from './state.ts';

const owner = '00000000-0000-4000-8000-000000000001';
const target = { kind: 'habit', id: owner } as const;
const id = meditationId(owner);
const r: Receipt = { owner, id, step: 'terminal', outcome: 'natural', total: 600000, active: 600000, started: Date.now() - 780000,
  finished: Date.now(), spec: { settings: defaults, revision: 1, zone: 'UTC', hour: 0, date: '2026-12-20',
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

test('tagged net minutes round trip, no short or interrupted credit', () => {
  assert.ok(isMeditation(id) && !isMeditation(owner) && !isMeditation(id.replace('-8', '-4')));
  const row = completed(r)!;
  assert.equal(Date.parse(row.ended_at!) - r.started, 600000);
  assert.deepEqual(prepareInsert(owner, 'focus_sessions', row), [row]);
  assert.equal(completed({ ...r, active: 59999, outcome: 'save' }), undefined);
  assert.equal(completed({ ...r, active: 170000 }), undefined);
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
