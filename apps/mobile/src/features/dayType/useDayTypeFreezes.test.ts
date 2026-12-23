import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { EMPTY_DAY_TYPE_STATE } from './model.ts';

type Log = { log_date: string; status: string; count: number };
const saturday = '2026-12-05';
const habit = { id: 'commute', cadence: 'daily', target_count: 1, start_date: '2026-12-01' };
const world = { state: EMPTY_DAY_TYPE_STATE, logs: [] as Log[], meta: { commute: { days: 'work' } } as Record<string, object> };
Object.assign(globalThis, { freezeWorld: world });
const mock = 'data:text/javascript,' + encodeURIComponent(`
  const w = globalThis.freezeWorld;
  export const useEffect = run => { run(); };
  export const habitHistory = () => w.logs;
  export const useHabitActions = () => ({ setLog: ({ date, status, count }) => {
    w.logs = w.logs.filter(log => log.log_date !== date);
    if (status) w.logs.push({ log_date: date, status, count });
    return true;
  } });
  export const useHabitMetaHydrated = () => true, useHabitMetaMap = () => w.meta;
  export const usePlanningRoleIds = () => ({ ready: true, ids: new Set() });
  export const usePersonalPrefs = () => ({ dayStartHour: 0 }), useLogicalTodayKey = () => '${saturday}';
  export const dayTypes = { useValue: () => w.state, useHydrated: () => true };
  export const recordAutoFreezes = (added, removed) => {
    w.state = { ...w.state, auto: [...new Set([...w.state.auto.filter(key => !removed.includes(key)), ...added])] };
  };
`);
let useDayTypeFreezes: typeof import('./useDayTypeFreezes.ts').useDayTypeFreezes;

before(async () => {
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (s === './model') return next('./model.ts', ctx);
    if (s === 'react' || s === './store' || s.startsWith('@/')) return { shortCircuit: true, url: mock };
    return next(s, ctx);
  } });
  try { ({ useDayTypeFreezes } = await import('./useDayTypeFreezes.ts')); }
  finally { hooks.deregister(); }
});
beforeEach(() => {
  Object.assign(world, { state: EMPTY_DAY_TYPE_STATE, meta: { commute: { days: 'work' } },
    logs: ['01', '02', '03', '04'].map(day => ({ log_date: '2026-12-' + day, status: 'completed', count: 1 })) });
});

const useMarks = () => useDayTypeFreezes([habit] as never, new Map([['commute', { logs: [], logsReady: true }]]), saturday);
// The mocked effect runs at once, so calling the hook is one render.
const render = useMarks;
const today = () => world.logs.find(log => log.log_date === saturday)?.status;
const tap = (status?: string) => {
  world.logs = world.logs.filter(log => log.log_date !== saturday);
  if (status) world.logs.push({ log_date: saturday, status, count: 1 });
  render();
};

test('a day off checked by mistake and cleared again sits out once more, so the streak goes on', () => {
  render();
  assert.equal(today(), 'frozen');
  tap('completed');
  assert.equal(today(), 'completed');
  tap();
  // The forgotten mark changes the store, which draws the screen again.
  render();
  assert.equal(today(), 'frozen');
});

test('실행 취소 of a check gives the automatic mark back, and it still goes when the day becomes a day of the habit', () => {
  render();
  tap('completed');
  tap('frozen');
  world.meta = { commute: { weekdays: [6] } };
  render();
  assert.equal(today(), undefined);
});

test('a mark the owner takes off by hand stays off', () => {
  render();
  tap();
  assert.equal(today(), undefined);
});

test('a day that becomes a day of the habit again loses its mark', () => {
  render();
  world.meta = { commute: { weekdays: [6] } };
  render();
  assert.equal(today(), undefined);
});
