import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, before, beforeEach, mock, test } from 'node:test';

import type { GoingOn } from './autoApply.ts';
import { apkHeld, heldInMoment, readyToClose, setApkInUse } from './apkHold.ts';

const quiet: GoingOn = {
  onTab: true, apkUpdate: true, somethingOpen: false, sheetOpen: false, fieldFocused: false, unsavedText: false, messageShown: false,
  workGoingOn: false, focusRunning: false, onBreak: false, focusChosen: false, taskRun: false, routineRun: false, meditation: false,
  workout: false, assistantWaiting: false, unsent: false,
};
let undo = () => {};
afterEach(() => undo());

test('anything the user is in the middle of holds an update, also what is added later', () => {
  assert.equal(heldInMoment(quiet, 'idle'), null);
  assert.equal(heldInMoment(quiet, 'tapped'), null);
  const kinds = Object.keys(quiet).filter((key) => !['onTab', 'apkUpdate', 'messageShown'].includes(key));
  for (const key of [...kinds, 'somethingNew']) {
    assert.equal(heldInMoment({ ...quiet, [key]: true }, 'idle'), key);
    assert.equal(heldInMoment({ ...quiet, [key]: true }, 'tapped'), key);
  }
});

test('the update screen itself does not hold a tapped update, an opened screen holds an idle one', () => {
  assert.equal(heldInMoment({ ...quiet, onTab: false }, 'tapped'), null);
  assert.equal(heldInMoment({ ...quiet, onTab: false }, 'idle'), 'onTab');
  assert.equal(heldInMoment({ ...quiet, messageShown: true }, 'tapped'), null);
  assert.equal(heldInMoment({ ...quiet, messageShown: true }, 'idle'), 'messageShown');
});

test('while nothing answers, or the answer fails, every update is held', async () => {
  assert.equal(await apkHeld('idle'), 'unknown');
  undo = setApkInUse({ look: async () => { throw new Error('disk'); }, save: async () => true });
  assert.equal(await apkHeld('tapped'), 'unknown');
  assert.equal(await readyToClose('tapped'), false);
});

test('the app closes only once everything is saved and nothing has begun meanwhile', async () => {
  let now = quiet;
  const ready = (save: () => Promise<boolean>) => {
    undo();
    undo = setApkInUse({ look: async () => now, save });
    return readyToClose('idle');
  };
  assert.equal(await ready(async () => true), true);
  assert.equal(await ready(async () => false), false);
  assert.equal(await ready(async () => { throw new Error('full'); }), false);
  assert.equal(await ready(async () => { now = { ...quiet, focusRunning: true }; return true; }), false);
});

// The tapped update and the two entry points without a screen, with the app's own code; only Android is replaced.
const fakes = 'data:text/javascript,' + encodeURIComponent(`
  export const state = { log: [], tasks: {} };
  const nothing = () => {};
  export default {
    inspect: () => state.apk, silentInstall: () => state.silent, holdsInstall: () => state.playing,
    installSession: async (uri, build) => { state.log.push('session ' + build); return typeof state.answer === 'function' ? state.answer() : state.answer; },
    install: () => { state.log.push('ask'); }, disarmIdleInstall: () => { state.log.push('disarm'); },
  };
  export const nativeBuildVersion = '30800', applicationId = 'app', Platform = { OS: 'android' }, Paths = {}, env = {};
  export class File {}
  export const defineTask = (name, run) => { state.tasks[name] = run; }, registerTaskAsync = async () => {}, setNotificationHandler = nothing;
  export const registerWidgetTaskHandler = (run) => { state.widget = run; }, widgetTaskHandler = async () => { state.log.push('widget'); }, clearIfSignedOut = async () => false, renewed = async () => {};
  export const handleReminderAction = async () => { state.log.push('reminder'); }, widgetAlerts = {}, beforeFetch = nothing, scheduleSingleTaskAlert = nothing;
  export const useSyncExternalStore = (listen, now) => { state.cover ??= { listen, now }; };
`);
const faked = new Set(['../../../modules/apk-installer', 'expo-application', 'expo-file-system', 'expo-intent-launcher', 'react-native', 'react', '@/lib/env',
  'expo-notifications', 'expo-task-manager', 'react-native-android-widget', '@/features/reminders/fetched', '@/features/reminders/notify',
  '@/features/widget/events', '@/features/widget/accountLeft', '@/features/widget/render', '@/lib/auth']);
const { state } = await import(fakes);
let installApk: (file: never, expected?: number | null) => Promise<void>;
let closing: typeof import('./apkClosing.ts');
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (faked.has(name)) return { shortCircuit: true, url: fakes };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  ({ installApk } = await import('./installer.ts'));
  closing = await import('./apkClosing.ts');
  closing.useApkClosing();
  // Stands in for the cover in AutoUpdate.tsx.
  state.cover.listen(() => {
    state.log.push(state.cover.now() ? 'cover' : 'uncover');
    if (state.cover.now() && state.draws) closing.apkCoverDrawn();
  });
  await import('../../background.ts');
});
beforeEach(() => {
  Object.assign(state, { log: [], silent: 'yes', playing: false, draws: true, answer: 'prompted', apk: { packageName: 'app', versionCode: 30900, signerMatches: true } });
});

const file = { uri: 'file:///update.apk', contentUri: 'content://update.apk' } as never;
/** Runs a tapped install past the pause in which the user reads that the app closes. */
async function tapped(expected: number | null = 30900) {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const going = installApk(file, expected).catch((error: { reason?: string }) => { state.log.push('error ' + error.reason); });
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    const before = [...state.log];
    mock.timers.tick(2500);
    await going;
    return before;
  } finally {
    mock.timers.reset();
  }
}

test('a tapped update closes the app only after a pause, and only when nothing goes on', async () => {
  undo = setApkInUse({ look: async () => quiet, save: async () => { state.log.push('save'); return true; } });
  assert.deepEqual(await tapped(), ['save', 'cover']);
  assert.deepEqual(state.log, ['save', 'cover', 'save', 'session 30900', 'uncover']);
});

test('with a timer, a player or an open popup Android asks first', async () => {
  undo = setApkInUse({ look: async () => ({ ...quiet, focusRunning: true }), save: async () => { state.log.push('save'); return true; } });
  await tapped();
  assert.deepEqual(state.log, ['save', 'ask']);
  undo();
  undo = setApkInUse({ look: async () => quiet, save: async () => true });
  Object.assign(state, { log: [], playing: true });
  await tapped();
  assert.deepEqual(state.log, ['ask']);
});

test('something begun during the pause stops the silent install', async () => {
  let now = quiet;
  undo = setApkInUse({ look: async () => now, save: async () => true });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const going = installApk(file, 30900);
    for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    now = { ...quiet, meditation: true };
    mock.timers.tick(2500);
    await going;
  } finally {
    mock.timers.reset();
  }
  assert.deepEqual(state.log, ['cover', 'uncover', 'ask']);
});

/** Runs a tapped install to its end, with time going on for as long as it waits. Resolves to how long that took. */
async function finished(): Promise<number> {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let done = false, waited = 0;
    void installApk(file, 30900).catch((error: { reason?: string }) => { state.log.push('error ' + error.reason); }).then(() => { done = true; });
    for (; !done && waited < 120_000; waited += 500) {
      for (let i = 0; i < 5; i++) await new Promise(setImmediate);
      if (!done) mock.timers.tick(500);
    }
    assert.ok(done);
    return waited;
  } finally {
    mock.timers.reset();
  }
}

test('the cover goes away again when the install is refused, fails or never answers', async () => {
  undo = setApkInUse({ look: async () => quiet, save: async () => true });
  state.answer = 'refused:wrong-signer';
  await finished();
  assert.deepEqual(state.log, ['cover', 'session 30900', 'uncover', 'error wrong-signer']);
  state.log = [];
  state.answer = async () => { throw new Error('disk'); };
  await finished();
  assert.deepEqual(state.log, ['cover', 'session 30900', 'uncover', 'ask']);
  state.log = [];
  state.answer = () => new Promise(() => {});
  assert.ok(await finished() <= 65_000);
  assert.deepEqual(state.log, ['cover', 'session 30900', 'uncover']);
});

test('without a cover on screen Android asks', async () => {
  undo = setApkInUse({ look: async () => quiet, save: async () => true });
  state.draws = false;
  await finished();
  assert.deepEqual(state.log, ['cover', 'uncover', 'ask']);
});

test('a save or a look that never ends holds the update up for seconds, not for ever', async () => {
  undo = setApkInUse({ look: async () => quiet, save: () => new Promise(() => {}) });
  assert.ok(await finished() <= 6000);
  assert.deepEqual(state.log, ['ask']);
  undo();
  state.log = [];
  undo = setApkInUse({ look: () => new Promise(() => {}), save: async () => true });
  assert.ok(await finished() <= 6000);
  assert.deepEqual(state.log, ['ask']);
});

test('without the app\'s answer a tapped update asks as before, and another build is refused', async () => {
  await tapped();
  assert.deepEqual(state.log, ['ask']);
  state.log = [];
  await tapped(31000);
  assert.deepEqual(state.log, ['error untrusted']);
});

test('a tap on a widget or a notification button takes a waiting install back first, a redraw does not', async () => {
  await state.widget({ widgetAction: 'WIDGET_UPDATE' });
  assert.deepEqual(state.log, ['widget']);
  await state.widget({ widgetAction: 'WIDGET_CLICK' });
  await state.tasks['dayframe-notification-actions']({ data: { actionIdentifier: 'snooze' } });
  await state.tasks['dayframe-notification-actions']({ data: { notification: {} } });
  assert.deepEqual(state.log, ['widget', 'disarm', 'widget', 'disarm', 'reminder']);
});
