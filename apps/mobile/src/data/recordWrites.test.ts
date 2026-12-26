import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement } from 'react';
import { hydrate, onlineManager, QueryClient } from '@tanstack/react-query';
import { persistQueryClientSubscribe } from '@tanstack/react-query-persist-client';

import { editStep, viewSteps } from '../features/habitSteps/state.ts';
import { changeSettings, settings } from '../features/meditation/state.ts';
import { defaultReminderSettings, planReminders } from '../features/reminders/plan.ts';
import { parsePending } from '../features/tasks/pendingDeletesModel.ts';
import type { Habit, Task } from '../lib/shared.ts';
import * as toast from '../lib/toast.ts';
import { keys, writes } from './keys.ts';

// The app's client, registered mutations, persist queue and stores all share this device.
const disk = new Map<string, string>();
const native = {
  getItem: async (key: string) => disk.get(key) ?? null,
  setItem: async (key: string, raw: string) => { disk.set(key, raw); },
  removeItem: async (key: string) => { disk.delete(key); },
  getAllKeys: async () => [...disk.keys()],
  multiGet: async (names: string[]) => names.map(name => [name, disk.get(name) ?? null]),
  multiSet: async (pairs: [string, string][]) => pairs.forEach(([key, raw]) => disk.set(key, raw)),
  multiRemove: async (names: string[]) => names.forEach(name => disk.delete(name)),
};
export default native;
const mocks = new Map([
  ['react-native', 'export const Platform = { OS: "android" }, AppState = { addEventListener: () => ({ remove() {} }) };'],
  ['@react-native-community/netinfo', 'export default { addEventListener: () => () => {} };'],
  ['expo-localization', 'export const getCalendars = () => [{ timeZone: "UTC" }];'],
  ['expo-crypto', 'export const randomUUID = () => crypto.randomUUID();'],
  ['@/lib/auth', 'export const auth = {}, accessToken = async () => "test", refreshedToken = accessToken;'],
  ['@/lib/env', 'export const isConfigured = true, apiBase = "https://example.invalid", env = { supabaseUrl: apiBase, supabaseKey: "test" };'],
]);
const src = new URL('../', import.meta.url).href;
test('offline edits with the app query client and disk queue', async suite => {
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (name === '@react-native-async-storage/async-storage') return { shortCircuit: true, url: import.meta.url };
    const mock = mocks.get(name.replace(/^\.\/(auth|env)$/, '@/lib/$1'));
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });

  const storage = await import('../features/sync/storage.ts');
  const { resetAccountLocalStores } = await import('../lib/localStore.ts');
  const { queryClient, setClaimedAccount, CACHE_KEY, persistOptions, flushPersistedClient } = await import('./client.ts');
  const { hideTasks, isTaskHidden, openFamily } = await import('./tasks.ts');
  const { deferDelete } = await import('../features/tasks/pendingDeletes.ts');
  await import('./habits.ts');
  const { changeHabitGoal } = await import('../features/habits/habitGoalChange.ts');
  const owner = 'A', date = '2026-12-26', pendingKey = 'dayframe-pending-deletes-v1';
  const tick = () => new Promise<void>(resolve => setImmediate(resolve));
  const execute = (mutationKey: readonly string[], vars: unknown) => queryClient.getMutationCache()
    .build<unknown, Error, unknown, unknown>(queryClient, { mutationKey, retry: false, gcTime: Infinity }).execute(vars);
  const remove = (id: string) => { void execute(writes.deleteTask, id); };
  const task = (id: string, parent_task_id: string | null = null) => ({
    id, title: id, priority: 4, parent_task_id, completed_at: null, recurrence_rule: null, notes: null,
    due_at: parent_task_id ? null : date + 'T10:00:00Z', all_day: false, timezone: 'UTC',
  }) as Task;
  const alarms = (list: Task[]) => planReminders(list, { ...defaultReminderSettings, enabled: true }, Date.parse(date), () => null);
  const unmount = toast.registerToastHost(toast.newToastHostId());
  setClaimedAccount(owner);
  await storage.bindRecords(owner, owner);
  suite.afterEach(async () => {
    toast.dismissToast();
    await storage.settleRecords();
    queryClient.clear();
  });
  suite.after(() => { hooks.deregister(); unmount(); });

  await suite.test('a failed initial read still leaves an offline delete on disk during Undo', async t => {
    const read = native.multiGet;
    t.mock.method(native, 'multiGet', async (names: string[]) => {
      if (names.includes(pendingKey)) throw Error('read refused');
      return read(names);
    });
    const action = deferDelete(['first'], remove);
    await tick();
    const stored = disk.get(pendingKey);
    action.undo();
    assert.deepEqual(parsePending(stored ?? '[]'), ['first']);
  });

  await suite.test('closing an editor and a box before hydration preserves their unseen drafts', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server' as string);
    const { useEditDraft } = await import('../features/diary/editDrafts.ts');
    const { useBoxDraft } = await import('../features/diary/boxDrafts.ts');
    const edits = 'dayframe-edit-drafts-v1', boxes = 'dayframe-box-drafts-v1';
    const text = 'unfinished '.repeat(40);
    const previous = JSON.stringify({ 'insight:one': { from: 'saved', text } });
    const boxDraft = JSON.stringify({ insight: text });
    disk.set(edits, previous);
    disk.set(boxes, boxDraft);
    let edit: ReturnType<typeof useEditDraft>, box: ReturnType<typeof useBoxDraft>;
    function Fields() {
      edit = useEditDraft(() => {});
      box = useBoxDraft(() => ({ insight: 'x' }), () => {});
      return null;
    }
    renderToStaticMarkup(createElement(Fields));
    edit!.open('insight:one', 'saved');
    edit!.typed('x');
    edit!.close();
    box!.typed();
    box!.keep();
    await tick();
    assert.deepEqual([disk.get(edits), disk.get(boxes)], [previous, boxDraft]);
  });

  await suite.test('the first outbox with a delete already hides the family and cancels its alarm', async t => {
    onlineManager.setOnline(false);
    const list = [task('parent'), task('child', 'parent')];
    assert.equal(alarms(list).length, 1);
    queryClient.setQueryData(keys.tasks, list);
    t.after(persistQueryClientSubscribe({ queryClient, ...persistOptions }));
    let first: string | undefined;
    const write = native.setItem;
    t.mock.method(native, 'setItem', async (key: string, raw: string) => {
      if (key === CACHE_KEY && JSON.parse(raw).clientState.mutations.length) first ??= raw;
      await write(key, raw);
    });
    hideTasks(openFamily('parent'));
    const action = deferDelete(['parent'], remove);
    await storage.settleRecords();
    action.commit();
    await tick();
    await flushPersistedClient();

    const fresh = new QueryClient();
    t.after(() => fresh.clear());
    assert.ok(first);
    hydrate(fresh, JSON.parse(first).clientState);
    const tasks = fresh.getQueryData<Task[]>(keys.tasks)!;
    assert.deepEqual(fresh.getMutationCache().getAll().map(m => m.state.variables), ['parent']);
    assert.deepEqual([tasks, alarms(tasks)], [[], []]);
  });

  await suite.test('a split refused after a new child appears cannot leave a delete for the next launch', async t => {
    onlineManager.setOnline(true);
    const original = task('original');
    queryClient.setQueryData(keys.tasks, [original]);
    let child = false;
    t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.pathname === '/tasks/original' && init.method === 'GET') return Response.json(original);
      if (url.pathname === '/rest/v1/tasks_with_kind') {
        return Response.json(child && url.searchParams.get('parent_task_id') === 'in.(original)' ? [task('peer', 'original')] : []);
      }
      if (url.pathname === '/tasks' && init.method === 'POST') return Response.json({ ...original, id: 'copy' });
      throw Error(init.method + ' ' + url);
    });
    await execute(writes.createTask, { id: 'copy', copyOf: 'original', notesOf: 'original', input: { title: 'original' } });
    child = true;
    const write = native.setItem;
    const gate = Promise.withResolvers<void>();
    t.mock.method(native, 'setItem', async (key: string, raw: string) => {
      if (key === CACHE_KEY) await gate.promise;
      await write(key, raw);
    });
    let sent: Promise<unknown>;
    const action = deferDelete(['original'], id => { sent = execute(writes.deleteTask, id); });
    await storage.settleRecords();
    action.commit();
    try {
      assert.equal(await sent!, 'kept');
      await storage.settleRecords();
      assert.deepEqual(queryClient.getQueryData(keys.copiedNotes), []);
      assert.deepEqual(parsePending(disk.get(pendingKey) ?? '[]'), []);
    } finally {
      gate.resolve();
      await flushPersistedClient();
    }
  });

  async function switchTo(from: string, to: string) {
    setClaimedAccount(null);
    await storage.detachRecords(from);
    await resetAccountLocalStores();
    queryClient.clear();
    setClaimedAccount(to);
    await storage.bindRecords(to, from);
  }

  await suite.test('switching back after a delete toast lets the refreshed task and its alarm show again', async () => {
    onlineManager.setOnline(false);
    const list = [task('still-here')];
    queryClient.setQueryData(keys.tasks, list);
    hideTasks(openFamily('still-here'));
    const action = deferDelete(['still-here'], remove);
    toast.showToast('Deleted', { actionLabel: 'Undo', onAction: action.undo, onDismiss: action.commit });
    await switchTo(owner, 'B');
    toast.dismissToast();
    await tick();
    await switchTo('B', owner);
    queryClient.setQueryData(keys.tasks, list);
    const visible = queryClient.getQueryData<Task[]>(keys.tasks)!.filter(row => !isTaskHidden(row.id));
    assert.deepEqual(alarms(visible).map(r => r.taskId), ['still-here']);
  });

  await suite.test('neither a covered Undo nor a stale delete callback can act on another account', async () => {
    onlineManager.setOnline(false);
    const action = deferDelete(['old'], remove);
    toast.showToast('Deleted', { actionLabel: 'Undo', onAction: action.undo, onDismiss: action.commit });
    toast.showToast('Blocked', { tone: 'error', why: 'blocked' });
    await switchTo(owner, 'B');
    const triggered = toast.triggerActiveToastAction();
    action.commit();
    await tick();
    const queued = queryClient.isMutating();
    await switchTo('B', owner);
    assert.deepEqual({ triggered, queued }, { triggered: false, queued: 0 });
  });

  await suite.test('a habit renamed during creation keeps its steps and meditation target when the goal changes', async t => {
    onlineManager.setOnline(true);
    const id = crypto.randomUUID(), step = crypto.randomUUID();
    const gate = Promise.withResolvers<void>();
    let removed = false;
    t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname;
      if (path === '/habits' && init.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (body.id === id) await gate.promise;
        return Response.json({ ...body, user_id: owner, archived_at: null, created_at: date });
      }
      if (path === '/rest/v1/habit_logs') return Response.json([]);
      if (path === '/habits/' + id) {
        if (init.method === 'DELETE') removed = true;
        return Response.json({});
      }
      throw Error(init.method + ' ' + input);
    });
    const create = execute(writes.createHabit, { id, name: 'walk', timezone: 'UTC', cadence: 'daily', start_date: date, target_count: 1 });
    await tick();
    await storage.accessSteps(owner, book => editStep(book, id, date, { kind: 'add', step, title: 'step', name: 'walk' }, crypto.randomUUID()).next);
    await storage.accessSteps(owner, book => editStep(book, id, date, { kind: 'set', step, checked: true }, crypto.randomUUID()).next);
    await storage.accessMeditation(owner, book => changeSettings(book, { completionTarget: { kind: 'habit', id } }));
    const rename = execute(writes.updateHabit, { id, name: 'renamed' });
    await tick();
    gate.resolve();
    await Promise.all([create, rename]);

    const habit = queryClient.getQueryData<Habit[]>(keys.habits)![0];
    const target = await changeHabitGoal(habit, { cadence: 'daily', target_count: 2 });
    assert.ok(target.migrated && removed);
    assert.deepEqual([
      viewSteps(await storage.accessSteps(owner), target.id, date),
      settings(await storage.accessMeditation(owner)).completionTarget,
    ], [[{ id: step, title: 'step', checked: true }], { kind: 'habit', id: target.id }]);
  });

  await suite.test('an open Undo cannot put the previous account’s task into the new priorities', async () => {
    const { dailyMarksUndo, getDailyFocus, toggleMitTask } = await import('../features/tasks/mitStore.ts');
    toggleMitTask(date, 'old');
    const undo = dailyMarksUndo(date, 'mitIds', ['old']);
    toggleMitTask(date, 'old');
    toast.showToast('Removed', { actionLabel: 'Undo', onAction: undo });
    await switchTo(owner, 'B');
    toggleMitTask(date, 'new');
    toast.triggerActiveToastAction();
    const active = getDailyFocus(date).mitIds;
    await switchTo('B', owner);
    assert.deepEqual(active, ['new']);
  });

  await suite.test('a happiness Undo survives a synced day but cannot restore over a later clear', async () => {
    const { rewrites, saveHappiness } = await import('../features/diary/rewriteStore.ts');
    const { rewriteKey } = await import('../features/sync/records.ts');
    const other = '2026-12-19';
    await rewrites.getWhenReady();
    saveHappiness(date, 'keep');
    saveHappiness(date, '');
    await storage.exchangeRecords(owner, async () => [{
      record_key: rewriteKey + '/' + other, revision: 1,
      payload: { date: other, original: 'another day', rewrite: '', createdAt: other, updatedAt: other },
    }]);
    assert.ok(toast.triggerActiveToastAction());
    assert.equal(rewrites.get()[date].happiness?.text, 'keep');
    assert.ok(rewrites.get()[other]);

    saveHappiness(date, '');
    const later = { text: '', updatedAt: '2099-01-01T01:00:00.000Z' };
    const map = rewrites.get();
    await storage.recordStorage.setItem(rewriteKey, JSON.stringify({ ...map, [date]: { ...map[date], happiness: later } }));
    await rewrites.reload();
    assert.ok(toast.triggerActiveToastAction());
    assert.deepEqual(rewrites.get()[date].happiness, later);
  });
});
