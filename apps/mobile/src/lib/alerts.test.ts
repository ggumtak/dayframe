import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, test } from 'node:test';

const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const Platform = { OS: 'android' }, SchedulableTriggerInputTypes = { DATE: 'date' },
    AndroidImportance = {}, AndroidNotificationVisibility = {};
  export const state = { waiting: new Map(), writes: [], permission: async () => ({ granted: true }) };
  export const setNotificationChannelAsync = async () => {};
  export const getPermissionsAsync = () => state.permission();
  export const scheduleNotificationAsync = async request => {
    state.writes.push(request);
    await state.delay?.();
    state.waiting.set(request.identifier, request);
  };
  export const cancelScheduledNotificationAsync = async id => { state.cancelled = (state.cancelled ?? 0) + 1; state.waiting.delete(id); };
  export const getAllScheduledNotificationsAsync = async () => {
    state.reads = (state.reads ?? 0) + 1;
    if (state.unreadable) throw new Error('busy');
    return [...state.waiting.values()].map(r => ({ ...r, trigger: { type: 'date', value: r.trigger.date } }));
  };
`);
const { state } = await import(mock);
let alerts: typeof import('./alerts.ts');
before(async () => {
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    s === 'expo-notifications' || s === 'react-native' ? { shortCircuit: true, url: mock } : next(s, ctx) });
  try { alerts = await import('./alerts.ts'); } finally { hooks.deregister(); }
});

test('stop wins over pending notification permission and a later grant works', async () => {
  let allow!: (answer: object) => void;
  const permission = new Promise(resolve => { allow = resolve; });
  state.permission = () => permission;
  const run = alerts.scheduleAlert('focus', Date.now() + 60_000, 'one', '');
  await alerts.cancelAlert('focus');
  allow({ granted: false, canAskAgain: false });
  await run;
  assert.equal(state.waiting.size, 0);
  let grant!: (answer: object) => void;
  const approved = new Promise(resolve => { grant = resolve; });
  state.permission = () => approved;
  const next = alerts.scheduleAlert('focus', Date.now() + 60_000, 'two', '');
  await alerts.cancelAlert('focus');
  grant({ granted: true });
  await next;
  assert.deepEqual(state.writes, []);
});

test('quiet focus alerts leave workout rest audible and only the latest rest survives', async () => {
  const end = Date.now() + 60_000;
  alerts.setQuietAlerts(true);
  await Promise.all([
    alerts.scheduleAlert('focus', end, 'one', ''),
    alerts.scheduleAlert('rest', end + 60_000, 'two', ''),
    alerts.scheduleAlert('workout', end, 'old', ''),
    alerts.scheduleAlert('workout', end + 10_000, 'latest', ''),
  ]);
  const current = (key: string) => state.waiting.get('dayframe-' + key);
  assert.equal(state.waiting.size, 3);
  assert.equal(current('focus').trigger.channelId, 'focus-timer-quiet');
  assert.equal(current('rest').content.sound, false);
  assert.equal(current('workout').content.sound, true);
  assert.equal(current('workout').trigger.channelId, 'workout-rest');
  assert.equal(current('workout').trigger.date, end + 10_000);
  await alerts.cancelAlert('rest');
  await alerts.cancelAlert('focus');
  await alerts.cancelAlert('workout');
  assert.equal(state.waiting.size, 0);
});

test('cancellation is ordered after the in-flight native workout schedule', async () => {
  let finish!: () => void;
  const started = new Promise<void>(resolve => {
    state.delay = () => new Promise<void>(done => { finish = done; resolve(); });
  });
  const run = alerts.scheduleAlert('workout', Date.now() + 60_000, 'rest', '');
  await started;
  const stop = alerts.cancelAlert('workout');
  finish();
  await Promise.all([run, stop]);
  state.delay = undefined;
  assert.equal(state.waiting.size, 0);
});

test('invalid timer timestamps never reach Android', async () => {
  const count = state.writes.length;
  for (const at of [NaN, Infinity, Date.now() - 1]) await alerts.scheduleAlert('focus', at, 'timer', '');
  assert.equal(state.writes.length, count);
});

test('an invalid workout update leaves the previous valid rest alarm intact', async () => {
  const end = Date.now() + 60_000;
  await alerts.scheduleAlert('workout', end, 'rest', '');
  await alerts.scheduleAlert('workout', NaN, 'invalid', '');
  assert.equal(state.waiting.get('dayframe-workout')?.trigger.date, end);
});

test('an unrepresentable but finite replacement cannot displace a valid alarm', async () => {
  const end = Date.now() + 60_000;
  await alerts.scheduleAlert('workout', end, 'rest', '');
  await alerts.scheduleAlert('workout', 1e17, 'invalid', '');
  assert.equal(state.waiting.get('dayframe-workout')?.trigger.date, end);
});

let starts = 0;
/** The app started again: its modules are new, what Android keeps is not. */
async function restart(): Promise<typeof alerts> {
  const hooks = registerHooks({ resolve: (s, ctx, next) =>
    s === 'expo-notifications' || s === 'react-native' ? { shortCircuit: true, url: mock } : next(s, ctx) });
  try { return await import('./alerts.ts?start=' + ++starts); } finally { hooks.deregister(); }
}

test('a start of the app sets the alert of a running rest again without it being away in between', async () => {
  const waiting = () => state.waiting.get('dayframe-workout')?.trigger.date;
  const start = async (left: number, planned = left) => {
    const now = Date.now();
    state.waiting.set('dayframe-workout', { identifier: 'dayframe-workout', trigger: { date: now + left } });
    Object.assign(state, { cancelled: 0, reads: 0 });
    state.writes.length = 0;
    const app = await restart();
    await app.scheduleAlert('workout', now + planned, 'rest', '');
    assert.equal(waiting(), now + planned);
    return { app, now };
  };
  state.permission = async () => ({ granted: true });
  const { app, now } = await start(60_000);
  // Set again all the same: a forced stop leaves it on the list without its alarm.
  assert.deepEqual([state.cancelled, state.writes.length], [0, 1]);
  // From then on a change takes the old one away at once, without looking first.
  await app.scheduleAlert('workout', now + 65_000, 'rest', '');
  assert.deepEqual([waiting(), state.cancelled, state.reads], [now + 65_000, 1, 1]);
  await app.cancelAlert('workout');
  assert.equal(waiting(), undefined);
  await start(60_000, 70_000);
  assert.equal(state.cancelled, 1);
  state.unreadable = true;
  await start(60_000);
  state.unreadable = false;
  assert.equal(state.cancelled, 1);
  // Just going off: left alone.
  await start(200);
  assert.deepEqual([state.cancelled, state.writes.length], [0, 0]);
  await start(1500);
  assert.deepEqual([state.cancelled, state.writes.length], [0, 1]);
});
