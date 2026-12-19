import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { NativePlanning } from '../../../modules/focus-app-guard/planning.ts';
import { planningReviewRuleName } from './copy.ts';

import { changePlanning, planningDay, planningWindow, type PlanningBook, type PlanningDay } from './state.ts';

// Run the actual optional-module lookup, coordinator and merge code with only the OS and disk at the boundary replaced.
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (['expo', '../../lib/dates.ts', '../settings/accountPreferences.ts', '../settings/prefsStore.ts', '../sync/storage.ts'].includes(specifier)) {
    return { shortCircuit: true, url: import.meta.url };
  }
  return next(specifier, context);
} });
after(() => hooks.deregister());

const owner = 'owner';
let book: PlanningBook;
let lookup: () => unknown;
let failWrite: boolean;
let pending: Record<string, PlanningDay>;
let calls: string[];
let snapshot: Record<string, unknown>;
let hour: number;
const preferences = new Set<() => void>();
export function onPreferenceChange(fn: () => void) {
  preferences.add(fn);
  return () => { preferences.delete(fn); };
}
export const deviceTimeZone = () => 'Asia/Seoul';
export const getPersonalPrefs = () => ({ dayStartHour: hour });
export const planningSnapshot = () => book;
export function requireOptionalNativeModule(name: string) {
  assert.equal(name, 'DayframePlanning');
  return lookup();
}
export async function accessPlanning(id: string, update?: (b: PlanningBook) => PlanningBook) {
  if (id !== owner) throw new Error('wrong account');
  if (update) {
    calls.push('disk');
    if (failWrite) throw new Error('disk error');
    book = update(book);
  }
  return book;
}

function reply() {
  return JSON.stringify({
    pending, status: 'RELEASED', quietSupported: true, policyAccess: true, exactAlarms: true, overlay: false,
    bootEnrolled: false, quietEnrolled: true,
  });
}

const native: NativePlanning = {
  capability: () => 2,
  async sync(raw) {
    snapshot = JSON.parse(raw);
    calls.push('sync');
    return reply();
  },
  async finish(id, date, outcome, at) {
    assert.equal(id, owner);
    calls.push(outcome);
    if (outcome !== 'release') pending[date] = { version: 1, date, status: outcome, at };
    return reply();
  },
  async acknowledge(id, raw) {
    assert.equal(id, owner);
    assert.deepEqual(JSON.parse(raw), pending);
    calls.push('ack');
    pending = {};
  },
  async detach(id, erase) { calls.push(id + (erase ? ' erase' : ' detach')); },
};

beforeEach(() => {
  calls = [];
  hour = 4;
  lookup = () => native;
  book = changePlanning(new Map(), { enabled: true, quietUntilDone: true, openOnBoot: true });
  pending = {};
  failWrite = false;
});

const today = () => planningWindow(Temporal.Now.zonedDateTimeISO(deviceTimeZone()), 4, 720).date;

test('old APK, web and partial or incompatible planning modules keep local completion safe', async () => {
  const { finishPlanning, syncPlanning } = await import('./native.ts');
  for (const mod of [null, {}, { capability: () => 2 }, { ...native, capability: () => 1 }, { ...native, capability: () => 3 }]) {
    lookup = () => mod;
    assert.equal(await syncPlanning(owner), null);
  }
  lookup = () => { throw new Error('unavailable'); };
  assert.equal(await finishPlanning(owner, today(), 'done'), null);
  assert.equal(planningDay(book, today())?.status, 'done');
  assert.deepEqual(calls, ['disk']);
});

test('only an open or quiet enrollment requests a foreground start for a pending day', async () => {
  const { syncPlanning } = await import('./native.ts');
  await syncPlanning(owner);
  assert.equal(snapshot.requestStart, false);
  await syncPlanning(owner, 'boot');
  assert.equal(snapshot.requestStart, false);
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.requestStart, true);
  assert.equal(snapshot.ruleName, planningReviewRuleName);
  assert.equal('consent' in snapshot, false);
  await syncPlanning(owner, 'quiet');
  assert.equal(snapshot.requestStart, true);
  book = changePlanning(book, { quietUntilDone: false });
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.requestStart, false);
  book = changePlanning(book, { enabled: false, quietUntilDone: true });
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.requestStart, false);
});

test('opening after completion reports settled and never asks to start again', async () => {
  const { finishPlanning, syncPlanning } = await import('./native.ts');
  await finishPlanning(owner, today(), 'done');
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.settled, true);
  assert.equal(snapshot.requestStart, false);
});

test('a downloaded setting never implies device enrollment, and a settled day is mirrored', async () => {
  const { finishPlanning, syncPlanning } = await import('./native.ts');
  await syncPlanning(owner);
  assert.equal(snapshot.owner, owner);
  assert.equal(snapshot.hour, 4);
  assert.equal(snapshot.date, today());
  assert.equal(snapshot.cutoffMinutes, 720);
  assert.equal(snapshot.openOnBoot, true);
  assert.equal(snapshot.quietUntilDone, true);
  assert.equal(snapshot.settled, false);
  assert.equal('consent' in snapshot, false);
  await syncPlanning(owner, 'boot');
  assert.equal(snapshot.consent, 'boot');
  await finishPlanning(owner, today(), 'skipped');
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.requestStart, false);
  assert.equal(snapshot.settled, true);
  assert.equal('consent' in snapshot, false);
  assert.equal(planningDay(book, today())?.status, 'skipped');
});

test('native release precedes account persistence and an interrupted write is replayed before acknowledgment', async () => {
  const { finishPlanning, syncPlanning } = await import('./native.ts');
  failWrite = true;
  await assert.rejects(finishPlanning(owner, today(), 'done'), /disk error/);
  assert.deepEqual(calls, ['done', 'disk']);
  const entry = pending[today()];
  assert.ok(entry);
  failWrite = false;
  await syncPlanning(owner);
  assert.deepEqual(calls, ['done', 'disk', 'sync', 'disk', 'ack']);
  assert.deepEqual(planningDay(book, today()), entry);
  assert.deepEqual(pending, {});
});

test('manual release leaves the account day pending and stale completion never reaches Android', async () => {
  const { finishPlanning } = await import('./native.ts');
  await assert.rejects(finishPlanning(owner, '1999-12-31', 'done'), /date changed/);
  await assert.rejects(finishPlanning('someone else', today(), 'done'), /wrong account/);
  await finishPlanning(owner, today(), 'release');
  assert.equal(planningDay(book, today()), undefined);
  assert.deepEqual(calls, ['release']);
});

test('completion, incoming mirror and account detach are serialized, with explicit erase separate', async () => {
  const { detachPlanning, finishPlanning, syncPlanning } = await import('./native.ts');
  await Promise.all([finishPlanning(owner, today(), 'done'), syncPlanning(owner), detachPlanning(owner), detachPlanning(owner, true)]);
  assert.deepEqual(calls, ['done', 'disk', 'ack', 'sync', 'owner detach', 'owner erase']);
  assert.equal(snapshot.settled, true);
});

test('an unhydrated morning habit never requests a start, a terminal log settles, every caller shares the evidence', async () => {
  const { finishPlanning, syncPlanning } = await import('./native.ts');
  const { planningDeviceSnapshot, setPlanningEvidence } = await import('./coordination.ts');
  // The bridge has not resolved the bound habit's history yet.
  setPlanningEvidence(owner, { date: today(), settled: false, known: false });
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.requestStart, false);
  assert.equal(snapshot.settled, false);
  await syncPlanning(owner, 'quiet');
  assert.equal(snapshot.requestStart, false);
  // Delayed hydration: the same opening may now ask once.
  setPlanningEvidence(owner, { date: today(), settled: false, known: true });
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.requestStart, true);
  // A completed morning habit logged elsewhere settles without a planning day.
  setPlanningEvidence(owner, { date: today(), settled: true, known: true, outcome: 'done' });
  await syncPlanning(owner, undefined, true);
  assert.deepEqual([snapshot.settled, snapshot.requestStart], [true, false]);
  assert.equal(planningDay(book, today()), undefined);
  // Evidence for another day or account is never applied to today.
  setPlanningEvidence(owner, { date: '1999-12-31', settled: true, known: true });
  await syncPlanning(owner, undefined, true);
  assert.deepEqual([snapshot.settled, snapshot.requestStart], [false, false]);
  setPlanningEvidence(owner, undefined);
  await syncPlanning(owner, undefined, true);
  assert.equal(snapshot.requestStart, true);
  // An existing planning day stays settled whatever the evidence says (a cleared log never rearms).
  await finishPlanning(owner, today(), 'done');
  setPlanningEvidence(owner, { date: today(), settled: false, known: false });
  await syncPlanning(owner, undefined, true);
  assert.deepEqual([snapshot.settled, snapshot.requestStart], [true, false]);
  setPlanningEvidence(owner, undefined);
  // The device snapshot is published per account and cleared on detach.
  assert.equal((planningDeviceSnapshot(owner) as { status: string } | undefined)?.status, 'RELEASED');
  assert.equal(planningDeviceSnapshot('someone else'), undefined);
});

test('a detached account loses its device snapshot and an old APK publishes no-module', async () => {
  const { detachPlanning, syncPlanning } = await import('./native.ts');
  const { planningDeviceSnapshot } = await import('./coordination.ts');
  await syncPlanning(owner);
  assert.ok(planningDeviceSnapshot(owner));
  await detachPlanning(owner);
  assert.equal(planningDeviceSnapshot(owner), undefined);
  lookup = () => null;
  await syncPlanning(owner);
  assert.equal(planningDeviceSnapshot(owner), null);
});

test('only day boundary changes refresh the device and the listener detaches with the owner', async () => {
  const { detachPlanning, watchPlanningClock } = await import('./native.ts');
  const stop = watchPlanningClock(owner);
  preferences.forEach(fn => fn());
  hour = 2;
  preferences.forEach(fn => fn());
  preferences.forEach(fn => fn());
  stop();
  await detachPlanning(owner);
  assert.equal(preferences.size, 0);
  assert.equal(snapshot.hour, 2);
  assert.equal(snapshot.requestStart, false);
  assert.deepEqual(calls, ['sync', 'owner detach']);
});
