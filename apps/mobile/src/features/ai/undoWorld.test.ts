import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { onlineManager, QueryClient } from '@tanstack/react-query';

import { keys, writes } from '../../data/keys.ts';
import { laterUndo, runLaterUndo } from './laterUndo.ts';
import type { AppliedItem, UndoWorld } from './laterUndo.ts';

// The real cache and comparison. The server and the stores of the phone are stand-ins.
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const phone = { client, unsent: [] as string[], pomos: {} as Record<string, unknown>, hidden: new Set<string>(), server: {} as Record<string, unknown>, asked: [] as string[] };
(globalThis as { phone?: typeof phone }).phone = phone;
const src = new URL('../../', import.meta.url).href, store = 'globalThis.phone';
const mocks = new Map([
  ['@/data/client', `export const queryClient = ${store}.client; export const claimedAccountId = () => 'me'; export const sendPendingWrites = async () => ${store}.unsent;`],
  ['@/data/tasks', `export const isTaskHidden = id => ${store}.hidden.has(id);`],
  ['@/features/appLink/taskApps', 'export const taskApps = { get: () => ({}) };'],
  ['@/features/habits/habitMeta', 'export const getHabitMetaMap = () => ({});'],
  ['@/features/habitSteps/state', 'export const viewSteps = () => [];'],
  ['@/features/reminders/overrides', 'export const loadReminderOverrides = async () => ({ tasks: {}, habits: {} });'],
  ['@/features/settings/prefsStore', 'export const getPersonalPrefs = () => ({ dayStartHour: 0 });'],
  ['@/features/sync/storage', 'export const accessSteps = async () => ({});'],
  ['@/features/tasks/mitStore', 'export const getDailyFocus = () => ({ mitIds: [], eveningIds: [] });'],
  ['@/features/tasks/taskLinks', 'export const taskLinks = { get: () => ({}) };'],
  ['@/features/tasks/taskPomo', `export const taskPomos = { getWhenReady: async () => ${store}.pomos };`],
  ['@/features/tasks/useTaskKinds', 'export const liveKinds = () => ({ kinds: new Map() });'],
  ['@/lib/dates', "export const deviceTimeZone = () => 'Asia/Seoul'; export const logicalToday = () => '2026-03-02';"],
  ['@/lib/api', `const read = name => async id => { ${store}.asked.push(typeof id === 'string' ? name + ' ' + id : name); const rows = ${store}.server[name];
    if (rows instanceof Error) throw rows; return rows ?? []; };
    export const api = Object.fromEntries(['openTasks', 'completedTasks', 'taskTags', 'projects', 'sections', 'tags', 'habits', 'habitLogs'].map(name => [name, read(name)]));
    export const errorMessage = error => 'no answer';`],
]);
const hooks = registerHooks({ resolve(specifier, context, next) {
  const mock = mocks.get(specifier);
  if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
  if (specifier.startsWith('@/')) return next(src + specifier.slice(2) + '.ts', context);
  if (/^\.\.?\//.test(specifier) && !specifier.endsWith('.ts') && context.parentURL?.startsWith('file:')) {
    const file = new URL(specifier + '.ts', context.parentURL);
    if (existsSync(fileURLToPath(file))) return next(file.href, context);
  }
  return next(specifier, context);
} });
const { readWorld } = await import('./undoWorld.ts');
const { refreshForUndo } = await import('./undoRefresh.ts');
const { laterUndoCopy } = await import('./laterUndoCopy.ts');
after(() => { hooks.deregister(); client.clear(); onlineManager.setOnline(true); });

const row = (id: string, more = {}) => ({ id, user_id: 'me', title: id, notes: null, priority: 4, due_at: null, project_id: null, section_id: null, parent_task_id: null,
  recurrence_rule: null, completed_at: null, ...more });
const item = (kind: string, id: string) => ({ action: { kind, addTags: [] }, id, day: '2026-03-02', line: id, steps: [() => {}] }) as unknown as AppliedItem;
const added = async () => laterUndo((await readWorld('me')) as UndoWorld, [item('add_task', 'a')])!;
const left = async (undo: Awaited<ReturnType<typeof added>>) => (await runLaterUndo((await readWorld('me')) as UndoWorld, undo)).left.length;

beforeEach(() => {
  client.clear();
  Object.assign(phone, { unsent: [], pomos: {}, hidden: new Set(), server: { openTasks: [row('a')] }, asked: [] });
  onlineManager.setOnline(true);
  client.setQueryData(keys.tasks, [row('a')]);
});

test('what another device changed is read before comparing', async () => {
  const undo = await added();
  phone.server = { openTasks: [row('a')], completedTasks: [row('b', { parent_task_id: 'a', completed_at: '2026-03-02T05:00:00Z' })] };
  assert.equal(await refreshForUndo(undo), null);
  assert.deepEqual([...phone.asked].sort(), ['completedTasks', 'openTasks', 'projects', 'sections', 'tags', 'taskTags']);
  assert.equal(await left(undo), 1);
  assert.deepEqual(client.getQueryCache().find({ queryKey: keys.completedTasks })?.meta, { persist: false }, 'and the finished ones stay out of the saved cache');
});

test('a habit reads itself and its own records only', async () => {
  client.setQueryData(keys.habits, [{ id: 'h', name: 'h', archived_at: null }]);
  const undo = laterUndo((await readWorld('me')) as UndoWorld, [item('update_habit', 'h')])!;
  assert.equal(await refreshForUndo(undo), null);
  assert.deepEqual([...phone.asked].sort(), ['habitLogs h', 'habits']);
});

test('nothing goes on when a read fails', async () => {
  const undo = await added();
  phone.server.completedTasks = new Error('down');
  assert.equal(await refreshForUndo(undo), 'no answer');
});

test('offline or with unsent writes an addition stays, another change may go on', async () => {
  const addition = await added(), edit = laterUndo((await readWorld('me')) as UndoWorld, [item('update_task', 'a')])!;
  phone.unsent = ['1'];
  assert.equal(await refreshForUndo(addition), 'no answer');
  assert.equal(await refreshForUndo(edit), null);
  onlineManager.setOnline(false);
  phone.unsent = [];
  assert.equal(await refreshForUndo(addition), laterUndoCopy.offline);
  assert.equal(await refreshForUndo(edit), null);
  assert.deepEqual(phone.asked, []);
});

test("a task's own 뽀모도로 plan and a pending delete count as changes", async () => {
  client.setQueryData(keys.completedTasks, []);
  const undo = await added();
  assert.equal(await left(undo), 0);
  phone.pomos = { a: { focus: 25, rest: 5, rounds: 4 } };
  assert.equal(await left(undo), 1);
  phone.pomos = {};
  phone.hidden.add('a');
  assert.equal(await left(undo), 1);
});

test('a check-off is known from its write while the finished tasks are unread', async () => {
  client.setQueryData(keys.tasks, []);
  void client.getMutationCache().build(client, { mutationKey: writes.completeTask, mutationFn: async () => null })
    .execute({ id: 'a', completed_at: '2026-03-02T05:00:00.000Z' });
  const undo = laterUndo((await readWorld('me')) as UndoWorld, [item('complete_task', 'a')], new Map([['a', row('a') as never]]))!;
  assert.equal(await left(undo), 0);
  client.setQueryData(keys.completedTasks, []);
  assert.equal(await left(undo), 1, 'deleted since');
});
