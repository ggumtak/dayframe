import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { QueryClient } from '@tanstack/react-query';
import { keys, writes } from './keys.ts';

test('the creation reply leaves a newer queued archive in place', async t => {
  const url = 'data:text/javascript,' + encodeURIComponent(`
    import { QueryClient } from '${import.meta.resolve('@tanstack/react-query')}';
    export const queryClient = new QueryClient();
    export const reply = Promise.withResolvers();
    export const api = { createHabit: () => reply.promise, updateHabit: async () => {} };
    const none = () => {};
    export { none as getPersonalPrefs, none as usePersonalPrefs, none as getHabitMetaMap, none as setHabitMeta,
      none as relinkArchivedHabit, none as cleanupDeletedHabit, none as habitOrder, none as orderByIds, none as periodProgress,
      none as periodStart, none as ApiFailure, none as useLogicalTodayKey, none as deviceTimeZone, none as logicalToday,
      none as uuid, none as showToast, none as hold, none as settle, none as availableHistory, none as historyFrom,
      none as inheritHistory, none as markHistory, none as replaceHabit, none as applyOptimisticHabitLog,
      none as applyOptimisticHabitStats };
  `);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith('/data/habits.ts') || specifier === '@tanstack/react-query' || specifier === 'react') {
      return next(specifier, context);
    }
    return specifier === './keys' ? next('./keys.ts', context) : { shortCircuit: true, url };
  } });
  t.after(() => hooks.deregister());
  await import('./habits.ts');
  const { queryClient, reply } = await import(url) as { queryClient: QueryClient; reply: { resolve: (value: object) => void } };
  const queue = queryClient.getMutationCache();
  const habit = { id: 'h', name: 'walk', cadence: 'daily', start_date: '2026-04-03', timezone: 'UTC', archived_at: null };
  const create = queue.build(queryClient, { mutationKey: writes.createHabit }).execute(habit);
  await new Promise(resolve => setImmediate(resolve));
  const archive = queue.build(queryClient, { mutationKey: writes.updateHabit }).execute({ id: habit.id, archive: true });
  await new Promise(resolve => setImmediate(resolve));
  const saved = () => queryClient.getQueryData<{ archived_at: string | null }[]>(keys.habits)?.[0]?.archived_at;
  const when = saved();
  reply.resolve(habit);
  await Promise.all([create, archive]);
  assert.ok(when);
  assert.equal(saved(), when);
});
