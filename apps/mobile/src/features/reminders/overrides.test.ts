import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export const recordStorage = {
    getItem: () => state.read(),
    getWhole: () => state.read(),
    setItem: async (_, raw) => state.saved.push(JSON.parse(raw)),
  };
  export const onRecordChange = (_, listener) => { state.changed = listener; };
  export const useSyncExternalStore = (_, get) => get();
  export const showToast = () => { state.errors++; };
`);
const { state } = await import(mock);
let instance = 0;

async function store(read: () => Promise<string>) {
  Object.assign(state, { read, saved: [], errors: 0 });
  const hooks = registerHooks({ resolve(name, context, next) {
    if (context.parentURL?.includes('/reminders/overrides.ts?')) {
      if (name.startsWith('@/') || name === 'react') return { shortCircuit: true, url: mock };
      if (name.startsWith('.')) return next(name + '.ts', context);
    }
    return next(name, context);
  } });
  try {
    return await import('./overrides.ts?' + ++instance) as typeof import('./overrides.ts');
  } finally {
    hooks.deregister();
  }
}

const original = { tasks: { one: 'off' }, habits: { two: '09:00' } };

test('an unreadable reminder list cannot be replaced by a single new setting', async () => {
  const alerts = await store(async () => { throw new Error('busy'); });
  alerts.setTaskReminder('three', 10);
  await alerts.loadReminderOverrides();
  assert.deepEqual(state.saved, []);
  assert.equal(alerts.useReminderOverridesReady(), false);
  assert.equal(state.errors, 1);
});

test('a failed first read can be retried without losing earlier reminders', async () => {
  const alerts = await store(async () => { throw new Error('busy'); });
  await alerts.loadReminderOverrides();
  state.read = async () => JSON.stringify(original);
  assert.deepEqual(await alerts.loadReminderOverrides(), original);
  alerts.setTaskReminder('three', 10);
  assert.deepEqual(state.saved, [{ ...original, tasks: { one: 'off', three: 10 } }]);
});

test('a slow initial read cannot replace newer notification settings', async () => {
  const delayed = Promise.withResolvers<string>();
  const alerts = await store(() => delayed.promise);
  const load = alerts.loadReminderOverrides();
  state.changed(JSON.stringify(original));
  delayed.resolve('{}');
  assert.deepEqual(await load, original);
  alerts.setRewriteReminder('16:00');
  assert.deepEqual(state.saved, [{ ...original, rewriteTime: '16:00' }]);
});

for (const raw of ['{"tasks":{"one":"off"}', '[]', '{"tasks":[],"habits":{"two":"09:00"}}']) {
  test('a damaged overrides document is never used as an empty list ' + raw, async () => {
    const alerts = await store(async () => raw);
    alerts.setTaskReminder('three', 10);
    await alerts.loadReminderOverrides();
    assert.deepEqual(state.saved, []);
    assert.equal(alerts.useReminderOverridesReady(), false);
    await assert.rejects(alerts.storedReminderOverrides());
    state.changed(JSON.stringify(original));
    assert.deepEqual(await alerts.storedReminderOverrides(), original);
  });
}

test('an incoming damaged settings document cannot be replaced by an older read', async () => {
  const delayed = Promise.withResolvers<string>();
  const alerts = await store(() => delayed.promise);
  const first = alerts.loadReminderOverrides();
  state.changed('{');
  delayed.resolve('{}');
  await first;
  assert.equal(alerts.useReminderOverridesReady(), false);
  state.changed(JSON.stringify(original));
  assert.deepEqual(await alerts.loadReminderOverrides(), original);
});

test('an override arriving during a headless read still suppresses the alert', async () => {
  const delayed = Promise.withResolvers<string>();
  const alerts = await store(() => delayed.promise);
  const read = alerts.storedReminderOverrides();
  state.changed(JSON.stringify(original));
  delayed.resolve('{}');
  assert.deepEqual(await read, original);
});
