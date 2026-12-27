import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

type Meta = Record<string, { after?: string; timeOfDay?: string }>;

test('taking back 보관 puts the habits that followed it behind it again', async () => {
  const plan = new URL('../features/habits/deletePlan.ts', import.meta.url).href;
  const source = `
    import { planHabitDelete } from '${plan}';
    export const world = { meta: {}, habits: [], writes: [] };
    export const useMemo = make => make(), useCallback = fn => fn;
    export const useMutation = ({ mutationKey }) => ({ mutate: vars => world.writes.push([mutationKey, vars]) });
    export const queryClient = { setMutationDefaults() {}, getQueryData: () => world.habits };
    export const keys = {}, writes = { updateHabit: 'update' };
    export const getHabitMetaMap = () => world.meta;
    export const setHabitMeta = (id, patch) => { world.meta = { ...world.meta, [id]: { ...world.meta[id], ...patch } }; };
    export const relinkArchivedHabit = (id, known) => {
      for (const [follower, patch] of Object.entries(planHabitDelete(id, world.meta, known))) setHabitMeta(follower, patch);
    };
    const none = () => {};
    export { none as onlineManager, none as useQueries, none as useQuery, none as getPersonalPrefs, none as usePersonalPrefs,
      none as cleanupDeletedHabit, none as habitOrder, none as orderByIds, none as periodProgress, none as periodStart,
      none as api, none as ApiFailure, none as useLogicalTodayKey, none as deviceTimeZone, none as logicalToday, none as uuid,
      none as showToast, none as hold, none as settle, none as availableHistory, none as historyFrom, none as inheritHistory,
      none as markHistory, none as noteDayWrite, none as takenBack, none as replaceHabit, none as applyOptimisticHabitLog, none as applyOptimisticHabitStats };
  `;
  const url = 'data:text/javascript,' + encodeURIComponent(source);
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    ctx.parentURL?.endsWith('/data/habits.ts') ? { shortCircuit: true, url } : next(s, ctx) });
  try {
    const { useHabitActions } = await import('./habits.ts');
    const { world } = await import(url) as { world: { meta: Meta; habits: object[]; writes: unknown[] } };
    const meta: Meta = { wake: { timeOfDay: 'morning' }, water: { after: 'wake' }, walk: { after: 'water', timeOfDay: 'evening' } };
    Object.assign(world, { meta, habits: ['wake', 'water', 'walk'].map(id => ({ id, archived_at: null })) });
    const { archive } = useHabitActions();
    const undo = archive('water');
    assert.notEqual(world.meta.walk.after, 'water');
    undo();
    assert.deepEqual(world.meta, meta);
    assert.deepEqual(world.writes, [['update', { id: 'water', archive: true }], ['update', { id: 'water', archive: false }]]);
  } finally { hooks.deregister(); }
});
