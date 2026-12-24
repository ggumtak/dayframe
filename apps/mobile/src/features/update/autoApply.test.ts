import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AWAY_MS, heldBy, LATE_MS, type Moment, type Ports, SETTLE_MS, tryUpdate } from './autoApply.ts';

/** Back after a long while on a tab, with an update waiting and nothing going on. */
const calm: Moment = {
  updateId: 'new', runningId: 'old', triedId: null, awayMs: AWAY_MS, sinceReturnMs: SETTLE_MS, inFront: true, onTab: true,
  used: false, openedByLink: false, somethingOpen: false, sheetOpen: false, fieldFocused: false, unsavedText: false,
  messageShown: false, workGoingOn: false, focusRunning: false, onBreak: false, focusChosen: false, taskRun: false,
  routineRun: false, meditation: false, workout: false, assistantWaiting: false, apkUpdate: false, unsent: false,
};

test('a waiting update applies when the user comes back after a long while to a calm app', () => {
  assert.equal(heldBy(calm), null);
  assert.equal(heldBy({ ...calm, runningId: null, triedId: 'older' }), null);
});

test('nothing applies without an update, and none is tried twice', () => {
  assert.equal(heldBy({ ...calm, updateId: null }), 'updateId');
  assert.equal(heldBy({ ...calm, runningId: 'new' }), 'runningId');
  assert.equal(heldBy({ ...calm, triedId: 'new' }), 'triedId');
});

test('only after a long absence and only right after the return', () => {
  for (const awayMs of [0, 60_000, AWAY_MS - 1, -AWAY_MS, NaN]) assert.equal(heldBy({ ...calm, awayMs }), 'awayMs');
  for (const sinceReturnMs of [LATE_MS + 1, -1, NaN]) assert.equal(heldBy({ ...calm, sinceReturnMs }), 'sinceReturnMs');
  assert.equal(heldBy({ ...calm, inFront: false }), 'inFront');
  assert.ok(SETTLE_MS < LATE_MS);
});

test('a screen opened from a tab waits: chat, notes, settings, backup, search, a task', () => {
  assert.equal(heldBy({ ...calm, onTab: false }), 'onTab');
});

const reasons: [keyof Moment, string][] = [
  ['used', 'a touch, a key, or a link or notification that opened something'],
  ['openedByLink', 'a link the restart would open again'],
  ['somethingOpen', 'an open menu, selection, editor, drawer or quick add'],
  ['sheetOpen', 'an open sheet'],
  ['fieldFocused', 'a field with the cursor in it'],
  ['unsavedText', 'typed text that is kept nowhere'],
  ['messageShown', 'a message, perhaps with an undo'],
  ['workGoingOn', 'a picker, permission question, backup, or widget or notification tap'],
  ['focusRunning', 'a focus timer or pomodoro'],
  ['onBreak', 'a break'],
  ['focusChosen', 'a task or length chosen for the next focus'],
  ['taskRun', 'a task run'],
  ['routineRun', 'a routine run'],
  ['meditation', 'a meditation'],
  ['workout', 'a workout in progress'],
  ['assistantWaiting', 'an answer on its way or a suggestion not yet accepted'],
  ['apkUpdate', 'an APK update under way'],
  ['unsent', 'changes on their way or not on disk'],
];
for (const [key, what] of reasons) {
  test('waits for ' + what, () => { assert.equal(heldBy({ ...calm, [key]: true }), key); });
}

test('every yes-or-no in the moment is one of the reasons', () => {
  const flags = Object.entries(calm).filter(([, value]) => value === false).map(([key]) => key);
  assert.deepEqual(flags.sort(), reasons.map(([key]) => key as string).sort());
});

/** The phone's side of one try. `looks` are what the app looks like each time it is asked, the last one repeating. */
function phone({ looks = [{}], saved = true, tried = null }: { looks?: Partial<Moment>[]; saved?: boolean; tried?: string | null } = {}) {
  const log: string[] = [];
  let stored = tried, asked = 0;
  const ports: Ports = {
    look: async () => ({ ...calm, ...looks[Math.min(asked++, looks.length - 1)] }),
    save: async () => { log.push('save'); return saved; },
    tried: async () => stored,
    remember: async (id) => { stored = id; log.push('remember ' + id); },
    cover: async () => { log.push('cover'); },
    uncover: () => { log.push('uncover'); },
    apply: async () => { log.push('apply'); },
  };
  return { ports, log, stored: () => stored };
}

test('everything is on disk, the app is covered and the try is remembered before the restart', async () => {
  const { ports, log } = phone();
  assert.equal(await tryUpdate(ports), true);
  assert.deepEqual(log, ['save', 'cover', 'remember new', 'apply']);
});

test('an update that did not start is not tried again, a newer one is', async () => {
  const { ports, log } = phone();
  await tryUpdate(ports);
  // Back on the old version, or on the same process because the restart was refused.
  assert.equal(await tryUpdate(ports), false);
  assert.equal(log.filter((step) => step === 'apply').length, 1);
  const newer = phone({ tried: 'new', looks: [{ updateId: 'newest' }] });
  assert.equal(await tryUpdate(newer.ports), true);
});

test('a refused restart still counts as the one try', async () => {
  const { ports, log, stored } = phone();
  await assert.rejects(tryUpdate({ ...ports, apply: async () => { throw new Error('refused'); } }));
  assert.equal(log.at(-1), 'uncover');
  assert.equal(stored(), 'new');
  assert.equal(await tryUpdate(ports), false);
});

test('a failed save never restarts', async () => {
  const full = phone({ saved: false });
  assert.equal(await tryUpdate(full.ports), false);
  assert.deepEqual(full.log, ['save']);
  const broken = phone();
  await assert.rejects(tryUpdate({ ...broken.ports, remember: async () => { throw new Error('disk'); } }));
  assert.deepEqual(broken.log, ['save', 'cover', 'uncover']);
});

test('a touch while saving stops it', async () => {
  const { ports, log } = phone({ looks: [{}, { used: true }] });
  assert.equal(await tryUpdate(ports), false);
  assert.deepEqual(log, ['save']);
});

test('a touch that lands while the cover comes up stops it and uncovers the app', async () => {
  const { ports, log, stored } = phone({ looks: [{}, {}, { used: true }] });
  assert.equal(await tryUpdate(ports), false);
  assert.deepEqual(log, ['save', 'cover', 'uncover']);
  assert.equal(stored(), null);
});

test('the cover goes away when it, or a look under it, fails', async () => {
  const broken = async () => { throw new Error('no'); };
  const unseen = phone();
  await assert.rejects(tryUpdate({ ...unseen.ports, cover: broken }));
  assert.deepEqual(unseen.log, ['save', 'uncover']);
  const blind = phone();
  await assert.rejects(tryUpdate({ ...blind.ports, look: () => blind.log.includes('cover') ? broken() : blind.ports.look() }));
  assert.deepEqual(blind.log, ['save', 'cover', 'uncover']);
});

test('a touch at the last moment stops it and the update keeps its try', async () => {
  const { ports, log, stored } = phone({ looks: [{}, {}, {}, { used: true }], tried: 'older' });
  assert.equal(await tryUpdate(ports), false);
  assert.deepEqual(log, ['save', 'cover', 'remember new', 'remember older', 'uncover']);
  assert.equal(stored(), 'older');
});

test('an update replaced by a newer one meanwhile is left alone', async () => {
  const { ports, log } = phone({ looks: [{}, { updateId: 'newest' }] });
  assert.equal(await tryUpdate(ports), false);
  assert.deepEqual(log, ['save']);
});
