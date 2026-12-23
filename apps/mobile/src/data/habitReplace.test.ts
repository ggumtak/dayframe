import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { ApiFailure } from '../lib/apiErrors.ts';

type Log = { log_date: string; status: string; count: number };
const log = (day: number, count = 1, status = 'completed'): Log => ({ log_date: '2026-12-' + day, status, count });
const server = { habits: new Map<string, Log[]>(), fail: '' };
const step = (name: string) => { if (server.fail === name) { server.fail = ''; throw new TypeError('Network request failed'); } };
const rows = (id: string) => {
  const found = server.habits.get(id);
  if (!found) throw new ApiFailure(404, 'not_found', '');
  return found;
};
Object.assign(globalThis, { replaceApi: {
  habitLogs: async (id: string) => { step('read'); return [...rows(id)]; },
  setHabitLog: async (id: string, date: string, input: { status: string; count: number }) => {
    server.habits.set(id, [...rows(id).filter(row => row.log_date !== date), { log_date: date, ...input }]);
    step('set');
  },
  deleteHabit: async (id: string) => { server.habits.delete(id); step('delete'); },
} });
let replace: typeof import('./habitReplace.ts');

before(async () => {
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (s === '@/lib/api') return { shortCircuit: true, url: 'data:text/javascript,export const api = globalThis.replaceApi;' };
    if (s === '@/lib/apiErrors') return next(new URL('../lib/apiErrors.ts', import.meta.url).href, ctx);
    return next(s, ctx);
  } });
  try { replace = await import('./habitReplace.ts'); } finally { hooks.deregister(); }
});
const copied = () => [log(20), log(21, 0, 'frozen')].map(row => replace.logLine(row as never));
const run = () => replace.replaceHabit({ from: 'old', to: 'new', copied: copied() });
beforeEach(() => {
  server.fail = '';
  server.habits = new Map([['old', [log(20), log(21, 0, 'frozen')]], ['new', [log(20), log(21, 0, 'frozen')]]]);
});

test('a check made on the replaced habit while its deletion waited goes to the new one', async () => {
  server.habits.set('old', [log(20), log(21, 2), log(22)]);
  await run();
  assert.deepEqual(server.habits.get('new'), [log(20), { ...log(21, 2) }, log(22)]);
  assert.equal(server.habits.has('old'), false);
});

test('a day changed on the new habit as well keeps what the new habit says', async () => {
  server.habits.set('old', [log(20), log(21, 0, 'frozen'), log(22, 1)]);
  server.habits.set('new', [log(20), log(21, 0, 'frozen'), log(22, 3)]);
  await run();
  assert.deepEqual(server.habits.get('new')?.at(-1), log(22, 3));
});

test('a lost reply at any step can be tried again', async () => {
  for (const fail of ['read', 'set', 'delete']) {
    server.habits = new Map([['old', [log(20), log(22)]], ['new', [log(20)]]]);
    server.fail = fail;
    await assert.rejects(run());
    await run();
    assert.deepEqual([...server.habits], [['new', [log(20), log(22)]]], fail);
  }
});

test('without the new habit nothing of the old one is deleted when it holds something of its own', async () => {
  server.habits = new Map([['old', [log(20), log(22)]]]);
  await assert.rejects(run());
  assert.equal(server.habits.get('old')?.length, 2);
});
