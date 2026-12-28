import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Temporal } from '@js-temporal/polyfill';

import { catalogKey, checksKey } from '../../../../../packages/shared/habitSteps.ts';
import type { Habit } from '../../lib/shared.ts';
import { parseCommandReply } from '../ai/schemas.ts';
import { mergeDevice, planStepImport } from '../backup/device.ts';
import { buildDeleteConfirmCopy } from '../ai/commandMeta.ts';
import { habitDetailsForPrompt, parentLabel, stepInverse, type StepContext, undoBatch } from './assistant.ts';
import { activeStepHabit, currentPage, editStep, exportSteps, importSteps, receiveSteps, stepPages, viewSteps } from './state.ts';

const id = () => crypto.randomUUID();
const owner = id(), date = '2026-12-20', old = id(), to = id(), step = id();
const habit: Habit = { id: old, name: 'A', cadence: 'daily', target_count: 1, timezone: 'Asia/Seoul', user_id: owner,
  start_date: date, created_at: date, archived_at: null };
const first = editStep(new Map(), old, date, { kind: 'add', name: habit.name, step, title: 'X' }, id()).next;
const checked = editStep(first, old, date, { kind: 'set', step, checked: true }, id()).next;

test('linked step pages union pending sets, reimport is idempotent and malformed files fail', () => {
  const linked = editStep(first, old, date, { kind: 'link', to }, id()).next;
  const live = new Map([[to, habit]]);
  assert.equal(activeStepHabit(linked, old, live), habit);
  const fork = editStep(linked, old, date, { kind: 'link', to: id() }, id()).next;
  assert.equal(activeStepHabit(fork, old, live), undefined);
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

test('off-page targets use full owner IDs and explicit detail targets precede caps', () => {
  const all = Array.from({ length: 99 }, (_, i) => ({ ...habit, id: id(), archived_at: i < 82 ? null : date }));
  const details = habitDetailsForPrompt(all, [all[81].id, all[98].id]);
  assert.deepEqual(details.habits.slice(0, 2), [all[81], all[98]]);
  assert.equal(details.habits.length, 95);
  // Every archived habit is there, in full or by name, and none of them takes the place of an active one.
  assert.equal(details.habits.filter(h => !h.archived_at).length, 80);
  assert.deepEqual(new Set([...details.habits.filter(h => h.archived_at), ...details.moreArchived]), new Set(all.slice(82)));
  assert.equal(details.unlisted, 0);
  const many = habitDetailsForPrompt(Array.from({ length: 320 }, () => ({ ...habit, id: id(), archived_at: date })));
  assert.deepEqual([many.habits.length, many.moreArchived.length, many.unlisted], [15, 300, 5]);
  const steps: StepContext = () => ({ today: date, date, name: 'A', rows: [], archived: false, uuid: id });
  const parse = (target_id: string) => parseCommandReply({
    reply: 'OK', intent: 'apply', actions: [{ kind: 'list_habit_steps', target_id, params: [] }],
  }, { habitIds: [], stepHabitIds: new Set(all.map(h => h.id)), taskIds: [], listNames: [], today: Temporal.PlainDate.from(date), steps });
  assert.equal(parse(all[80].id)?.actions[0].stepProposal?.habit, all[80].id);
  assert.deepEqual(parse(id())?.actions, []);
});

test('duplicate names and titles identify parent, position and check in both preview and confirmation', () => {
  const second = id();
  const rows = [...viewSteps(checked, old, date), { id: second, checked: false, title: 'X' }];
  const label = parentLabel(habit, [habit, { ...habit, id: to }]);
  const steps: StepContext = () => ({ today: date, date, name: 'A', parentLabel: label, rows, archived: false, uuid: id });
  for (const [index, row] of rows.entries()) {
    const action = parseCommandReply({ reply: 'OK', intent: 'apply', actions: [{
      kind: 'delete_habit_step', target_id: old, params: [{ key: 'step_id', value: row.id }],
    }] }, { habitIds: [old], taskIds: [], listNames: [], today: Temporal.PlainDate.from(date), steps })!.actions[0];
    for (const title of [action.stepProposal!.title, buildDeleteConfirmCopy([action], {}).title]) {
      assert.ok(title.includes(old) && title.includes(index ? '2. ☐ X' : '1. ☑ X'));
    }
  }
});

test('mixed assistant batch waits for stale inverse and still reverses deferred deletion', async () => {
  const results: string[] = [];
  const ok = await undoBatch([() => results.push('task'), async () => {
    await Promise.resolve();
    results.push('step');
    throw Error('stale');
  }]);
  assert.equal(ok, false);
  assert.deepEqual(results, ['step', 'task']);
  assert.equal(await undoBatch([async () => false]), false);
  assert.equal(await undoBatch([() => undefined]), true);
});

test('protected and overflowing unions keep valid local inputs, unrelated rows and device settings available', () => {
  const big = () => editStep(new Map(), old, date,
    { kind: 'add', name: 'X'.repeat(2_100_000), step: id(), title: 'A' }, id()).next;
  const a = big(), b = big();
  const file = { ...exportSteps(b), 'dayframe-theme': 'dark' };
  for (const blocked of [new Set([catalogKey]), new Set<string>()]) {
    const plan = planStepImport(a, file, blocked);
    assert.equal(plan.book, a);
    assert.ok(plan.partial);
    assert.equal(plan.device['dayframe-theme'], 'dark');
    assert.deepEqual(exportSteps(plan.book), exportSteps(a));
  }
  const bad = JSON.parse(exportSteps(first)[catalogKey]);
  Object.values(bad.ops)[0].name = 'A\0';
  assert.throws(() => mergeDevice({}, { [catalogKey]: JSON.stringify(bad) }));
  assert.throws(() => importSteps(first, [[catalogKey, JSON.stringify(bad)]]));
});
