import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';

import { catalogKey, checksKey } from '../../../../../packages/shared/habitSteps.ts';
import type { Habit, HabitLog } from '../../lib/shared.ts';
import { parseCommandReply } from '../ai/schemas.ts';
import { mergeDevice } from '../backup/device.ts';
import { emptyData } from '../backup/offlineData.ts';
import { remapBackup } from '../backup/stepMigration.ts';
import { stepInverse, type StepContext } from './assistant.ts';
import { migrate, type Migration, readMigration } from './migration.ts';
import { activeStepHabit, currentPage, editStep, exportSteps, importSteps, receiveSteps, stepPages, viewSteps } from './state.ts';

const id = () => crypto.randomUUID();
const owner = id(), date = '2026-12-20', old = id(), to = id(), step = id();
const habit: Habit = { id: old, name: 'A', cadence: 'daily', target_count: 1, timezone: 'Asia/Seoul', user_id: owner,
  start_date: date, created_at: date, archived_at: null };
const log: HabitLog = { habit_id: old, user_id: owner, log_date: date, status: 'completed', count: 1, created_at: date };
const first = editStep(new Map(), old, date, { kind: 'add', name: habit.name, step, title: 'X' }, id()).next;
const checked = editStep(first, old, date, { kind: 'set', step, checked: true }, id()).next;

test('goal journal never removes source before acknowledgement, resumes one pair and rolls back only pre-link failures', async () => {
  for (const fail of ['create', 'replay', 'archive', 'link', 'remap', 'cleanup', 'clear', 'none']) {
    const archived = { ...habit, archived_at: date };
    const replacement = { ...habit, id: to, target_count: 2 };
    let source = true, created = 0, target = false, linked = false, cleared = false, failed = false;
    const fault = (at: string) => { if (fail === at && !failed) { failed = true; throw new Error(at); } };
    let journal: Migration = { v: 1, habit: archived, to, op: id(), date, cadence: 'daily', target: 2, stage: 'create' };
    const run = () => migrate(readMigration(JSON.stringify(journal), owner, old), {
      save: async row => { journal = row; }, clear: async () => { fault('clear'); cleared = true; },
      guard: () => {}, habits: async () => [...(source ? [archived] : []), ...(target ? [replacement] : [])],
      create: async () => { created++; target = true; fault('create'); return replacement; },
      logs: async h => h === old ? [log] : [],
      replay: async row => { fault('replay'); return { ...row, habit_id: to }; },
      archive: async () => { fault('archive'); return { ...replacement, archived_at: date }; },
      link: async () => { fault('link'); linked = true; },
      remap: async () => { assert.ok(linked); fault('remap'); },
      remove: async h => {
        if (h === old) { assert.ok(linked); fault('cleanup'); source = false; }
        else { assert.equal(h, to); assert.ok(!linked); target = false; }
      },
    });
    if (fail !== 'none') await assert.rejects(run());
    if (fail === 'archive' || fail === 'replay') {
      assert.ok(cleared && source && !target);
      continue;
    }
    if (fail === 'link') assert.ok(source && target);
    await run();
    assert.equal(created, 1);
    assert.ok(cleared && target && !source);
    assert.throws(() => readMigration(JSON.stringify(journal), 'other', old));
  }
});

test('pre-goal backup remaps dates, pending sets union, reimport is idempotent and malformed files fail', () => {
  const linked = editStep(first, old, date, { kind: 'link', to }, id()).next;
  const live = new Map([[to, habit]]);
  assert.equal(activeStepHabit(linked, old, live), habit);
  const fork = editStep(linked, old, date, { kind: 'link', to: id() }, id()).next;
  assert.equal(activeStepHabit(fork, old, live), undefined);
  const current = { ...emptyData(), habits: [{ ...habit, id: to }] };
  const file = { ...emptyData(), habits: [habit], habit_logs: [log] };
  const remapped = remapBackup(current, file, currentPage(linked, catalogKey));
  assert.deepEqual(remapped.habits, []);
  assert.equal(remapped.habit_logs[0].habit_id, to);
  const writes = mergeDevice(exportSteps(linked), exportSteps(checked));
  assert.deepEqual(Object.keys(writes), [checksKey(date)]);
  const restored = importSteps(linked, Object.entries(writes));
  assert.equal(viewSteps(restored, to, date)[0].checked, true);
  assert.deepEqual(mergeDevice(exportSteps(restored), exportSteps(checked)), {});
  assert.throws(() => mergeDevice({}, { [catalogKey]: '{"v":2}' }));
  assert.deepEqual(mergeDevice(exportSteps(restored), {}), {});
  const ack = { record_key: catalogKey, revision: 5, payload: currentPage(restored, catalogKey) };
  const synced = receiveSteps(restored, [ack]);
  assert.equal(receiveSteps(synced, [{ ...ack, revision: 2 }]).get(catalogKey), synced.get(catalogKey));
});

test('AI step commands require exact IDs, strict params and manual application. Inverse restores the same checked ID', () => {
  const steps: StepContext = () => ({ today: date, date, name: 'A', rows: viewSteps(checked, old, date), archived: false, uuid: id });
  const parse = (kind: string, args: Record<string, string>, target_id = old) => parseCommandReply({
    reply: 'OK', intent: 'apply', actions: [{ kind, target_id, params: Object.entries(args).map(([key, value]) => ({ key, value })) }],
  }, { habitIds: [old], taskIds: [], listNames: [], today: Temporal.PlainDate.from(date), steps });
  for (const [kind, args] of Object.entries({
    add_habit_step: { title: 'B' }, list_habit_steps: { offset: '0' }, rename_habit_step: { step_id: step, title: 'Y' },
    set_habit_step: { step_id: step, checked: 'false' }, move_habit_step: { step_id: step, after_id: 'first' },
    delete_habit_step: { step_id: step },
  })) {
    const reply = parse(kind, args);
    assert.ok(reply?.actions[0]?.stepProposal, kind);
    assert.ok(!reply.autoAdd);
  }
  assert.deepEqual(parse('delete_habit_step', { step_id: step }, old.slice(0, 8))?.actions, []);
  assert.deepEqual(parse('set_habit_step', { step_id: step, checked: 'yes' })?.actions, []);
  assert.deepEqual(parse('move_habit_step', { step_id: step, after_id: step })?.actions, []);
  const { change, rows } = parse('delete_habit_step', { step_id: step })!.actions[0].stepProposal!;
  const op = id(), deleted = editStep(checked, old, date, change!, op).next;
  assert.deepEqual(viewSteps(deleted, old, date), []);
  const undo = editStep(deleted, old, date, stepInverse(change!, rows, op), id());
  assert.deepEqual(viewSteps(undo.next, old, date), rows);
  assert.ok(!undo.last);
});

test('bad local day is isolated, while a multi-year book hydrates in one batch', async () => {
  const prefix = stepPages.prefixFor(owner);
  const stored = new Map(stepPages.writes(owner, new Map(), checked));
  const value = stored.get(prefix + checksKey(date))!;
  for (let i = 1; i < 1095; i++) {
    const next = new Date(Date.parse(date) + i * 86400000).toISOString().slice(0, 10);
    stored.set(prefix + checksKey(next), value.replaceAll(date, next));
  }
  let reads = 0;
  const disk = { getAllKeys: async () => [...stored.keys()], multiGet: async (keys: string[]) => {
    reads++;
    return keys.map(key => [key, stored.get(key)]);
  } } as unknown as Parameters<typeof stepPages.loadBook>[1];
  const start = performance.now();
  const book = await stepPages.loadBook(owner, disk);
  assert.equal(book.size, 1096);
  assert.equal(reads, 1);
  console.log('1095 step days hydrated in ms', Math.round(performance.now() - start));
  stored.set(prefix + checksKey(date), '{bad');
  const blocked = new Set<string>();
  const recovered = await stepPages.loadBook(owner, disk, blocked);
  assert.equal(recovered.size, 1095);
  assert.ok(blocked.has(checksKey(date)));
});
