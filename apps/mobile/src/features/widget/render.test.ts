import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { ApiFailure } from '../../lib/apiErrors.ts';
import type { Tag, Task } from '../../lib/shared.ts';
import { kindCopy } from '../tasks/taskKindCopy.ts';
import type { PendingQuickAdd } from './store.ts';
import { unclaimedCopy } from './unclaimedCopy.ts';

// The real tap handler and queue, with the device, the server and the drawing replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export default {
    async getItem(key) { state.read(key); return state.disk.get(key) ?? null; },
    async setItem(key, value) { state.disk.set(key, value); },
    async removeItem(key) { state.disk.delete(key); },
    async multiGet(keys) { return keys.map(key => [key, state.disk.get(key) ?? null]); },
  };
  export const accountApi = owner => { state.owners.push(owner); return state.api; }, api = {};
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const analyzeTask = ({ text }) => ({ tokens: [],
    task: { title: text.replace(/ @.*/, ''), tags: text.split(' @').slice(1), priority: 4, project: null, due_at: null, all_day: false } });
  export const uuid = () => 'id' + ++state.ids;
  export const requestWidgetUpdate = async () => {}, recordStorage = { getItem: async () => null };
  const noop = () => null;
  export { noop as movedOccurrenceSlot, noop as nextOccurrence, noop as occurrenceFloor, noop as recurrence, noop as setFocusSessionMod, noop as endLinkedRest,
    noop as cancelHabitAlert, noop as cancelOccurrence, noop as completeOccurrence, noop as cancelAlert, noop as scheduleAlert,
    noop as calendarWidget, noop as focusWidget, noop as habitsWidget, noop as quickAddWidget, noop as todayWidget, noop as upcomingWidget };
  export const AppState = { addEventListener() {} }, EMPTY_SESSION_MOD = {}, getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'react-native-android-widget', 'expo-localization', 'react-native', '../../../modules/widget-quick-add',
  '@/features/sync/storage', '@/features/focus/prefs', '@/features/focus/rest', '@/features/reminders/cancel',
  '@/features/reminders/complete', '@/lib/alerts', '@/lib/api', '@/lib/ids', '@/lib/shared', './shared', './widgets']);
const { state } = await import(mock);
let tap: (text: string) => Promise<void>;
let send: () => Promise<void>;
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  try {
    const { widgetTaskHandler, retryPendingQuickAdds } = await import('./render.ts');
    const { ACTIONS } = await import('./names.ts');
    send = retryPendingQuickAdds;
    tap = async text => {
      await widgetTaskHandler({ widgetInfo: { widgetName: 'QuickAdd' }, widgetAction: 'WIDGET_CLICK', clickAction: ACTIONS.quickAdd,
        clickActionData: { text }, renderWidget: () => {} } as never);
    };
  } finally { hooks.deregister(); }
});

let created: string[];
beforeEach(() => {
  created = [];
  Object.assign(state, { disk: new Map(), read: () => {}, owners: [], ids: 0, api: {
    createTask: async (input: Task) => { created.push(input.title); return input; },
    tags: async () => [],
    createTag: async (name: string) => {
      if (name === 'refused') throw new ApiFailure(400, 'INVALID_INPUT', '');
      return { id: name, name } as Tag;
    },
    attachTag: async () => {},
  } });
});
const queue = () => JSON.parse(state.disk.get('dayframe-widget-pending-adds') ?? '[]') as PendingQuickAdd[];
const notice = () => JSON.parse(state.disk.get('dayframe-widget') ?? '{}').notice;

test('a task typed while signed out, or while the account cannot be read, is saved and announced but not sent', async () => {
  await tap('milk');
  state.disk.set('dayframe-account', 'A');
  state.read = (key: string) => { if (key === 'dayframe-account') throw new Error('SQLITE_BUSY'); };
  await tap('bread');
  assert.deepEqual(queue().map(({ text, owner }) => [text, owner]), [['milk', undefined], ['bread', undefined]]);
  assert.equal(notice(), unclaimedCopy.saved);
  // Nor by a later send: only the owner can say whose they are.
  state.read = () => {};
  await send();
  assert.equal(queue().length, 2);
  assert.deepEqual([created, state.owners], [[], []]);
});

test('one failed read of the account does not turn a signed-in tap into an ownerless one', async () => {
  state.disk.set('dayframe-account', 'A');
  state.read = (key: string) => {
    if (key !== 'dayframe-account') return;
    state.read = () => {};
    throw new Error('SQLITE_BUSY');
  };
  await tap('milk');
  assert.deepEqual([created, state.owners, queue()], [['milk'], ['A'], []]);
});

test('a sign-out between saving and sending keeps the task for that account', async () => {
  state.disk.set('dayframe-account', 'A');
  state.read = (key: string) => { if (key === 'dayframe-account' && queue().length) state.disk.delete(key); };
  await tap('milk');
  assert.deepEqual(created, []);
  assert.deepEqual(queue().map(({ text, owner }) => [text, owner]), [['milk', 'A']]);
});

test('a refused tag is said once and the task is settled', async () => {
  state.disk.set('dayframe-account', 'A');
  await tap('milk @refused @home');
  assert.deepEqual([created, queue(), notice()], [['milk'], [], kindCopy.tagRefused]);
});
