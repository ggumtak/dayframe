import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('startup only finishes old deletes, excluding open undo toasts and refused copies', async t => {
  const mocks = new Map([
    ['react', 'export const useEffect = fn => fn(), useSyncExternalStore = (_, snapshot) => snapshot(), useCallback = fn => fn, useMemo = fn => fn();'],
    ['@tanstack/react-query', 'export const useIsRestoring = () => false;'],
    ['@/features/reminders/overrides', 'export const setTaskReminder = () => {};'],
    ['./taskLinks', 'export const taskLinks = { getWhenReady: async () => ({}), set() {} };'],
    ['@/data/client', `
      import { createPersistQueue } from '${new URL('../../data/persistQueue.ts', import.meta.url).href}';
      export const claimedAccountId = () => 'local';
      export const queued = ['queued'];
      export const queryClient = { getMutationCache: () => ({ findAll: () => queued.map(variables => ({ state: { variables } })) }) };
      export const saved = [];
      const outbox = createPersistQueue(async value => saved.push(value), async () => {}, () => {});
      export const enqueue = id => {
        queued.push(id);
        outbox.persistClient({ clientState: { mutations: queued.map(variables => ({ state: { variables } })) } });
      };
      export const checkpointWrites = outbox.flush;`],
    ['@/data/tasks', `
      export let copies;
      export const removed = [], hidden = [];
      export const whenCopied = handlers => copies = handlers;
      export const hideTasks = ids => hidden.push(...ids);
      export const useTaskActions = () => ({ remove: id => removed.push(id) });`],
    ['@/features/sync/storage', `
      export let raw = '["old","protected","queued"]';
      export const onRecordChange = () => {};
      export const recordStorage = {
        getItem: async () => raw, setItem: async (_, value) => { raw = value; }, removeItem: async () => { raw = '[]'; },
      };`],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier === '@/lib/localStore') return next(new URL('../../lib/localStore.ts', import.meta.url).href, context);
    if (specifier === '@/data/keys') return next(new URL('../../data/keys.ts', import.meta.url).href, context);
    if (specifier === './pendingDeletesModel' || specifier === './mit') return next(specifier + '.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { deferDelete, useFinishPendingDeletes } = await import('./pendingDeletes.ts');
  const { copies, removed, hidden } = await import('@/data/tasks' as string);
  const disk = await import('@/features/sync/storage' as string);
  const queue = await import('@/data/client' as string);
  useFinishPendingDeletes();
  const current = deferDelete(['new'], id => removed.push(id));
  copies.refused('protected', new Map());
  await new Promise(resolve => setTimeout(resolve, 0));
  useFinishPendingDeletes();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual({ removed, hidden, waiting: JSON.parse(disk.raw) }, {
    removed: ['old'], hidden: ['old'], waiting: ['new'],
  });
  current.undo();
  const next = deferDelete(['next'], id => { removed.push(id); queue.enqueue(id); });
  useFinishPendingDeletes();
  next.commit();
  const betweenWrites = { waiting: JSON.parse(disk.raw), saves: queue.saved.length };
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(betweenWrites, { waiting: ['next'], saves: 0 });
  assert.deepEqual({ removed, hidden, waiting: JSON.parse(disk.raw) }, {
    removed: ['old', 'next'], hidden: ['old'], waiting: [],
  });
  assert.equal(queue.saved.length, 1);

  const { resetAccountLocalStores } = await import('../../lib/localStore.ts');
  const toast = await import('../../lib/toast.ts');
  const unmount = toast.registerToastHost(toast.newToastHostId());
  t.after(() => { toast.dismissToast(); unmount(); });
  for (const covered of [false, true]) await t.test('a delete cannot follow the next account ' + (covered ? 'under a message' : 'on screen'), async () => {
    const effects: string[] = [];
    const pending = deferDelete(['old-task'], id => effects.push(id));
    toast.showToast('removed', { actionLabel: 'undo', onAction: () => { pending.undo(); effects.push('restore'); }, onDismiss: pending.commit });
    if (covered) toast.showToast('blocked', { why: 'blocked' });
    await resetAccountLocalStores();
    if (covered) toast.triggerActiveToastAction();
    toast.dismissToast();
    assert.deepEqual(effects, []);
  });
  await t.test('undo after changing accounts cannot pin a task from the last account', async () => {
    const { toggleMitTask, dailyMarksUndo, getDailyFocus } = await import('./mitStore.ts');
    const date = '2026-12-22';
    toggleMitTask(date, 'old');
    const undo = dailyMarksUndo(date, 'mitIds', ['old']);
    toggleMitTask(date, 'old');
    toast.showToast('unpinned', { actionLabel: 'undo', onAction: undo });
    await resetAccountLocalStores();
    toggleMitTask(date, 'new');
    toast.triggerActiveToastAction();
    assert.deepEqual(getDailyFocus(date).mitIds, ['new']);
  });
});
