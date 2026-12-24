import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  afterSession, type ApkAutoPhone, type ApkRecord, createApkAuto, DOWNLOAD_RETRY_MS, DOWNLOAD_TRIES, expectedBuild, IDLE_DELAY_MS,
  IDLE_EXPIRY_MS, parseApkRecord, quietTimes,
} from './apkAutoModel.ts';
import type { ReleaseInfo } from './version.ts';

const release = (version: string): ReleaseInfo => ({
  version, versionCode: null, minSupportedVersion: null, notes: '', apkUrl: 'https://example.invalid/' + version + '.apk', source: 'github',
});

/** A phone whose download holds whatever build was fetched last. */
function fake(changes: Partial<ApkAutoPhone> = {}) {
  const log: string[] = [];
  const state = { now: 1_000_000_000, active: true, busy: false, file: null as number | null, installed: 30800, record: null as ApkRecord | null };
  const phone: ApkAutoPhone = {
    now: () => state.now, installedBuild: () => state.installed, active: () => state.active, readyToClose: async () => !state.busy, silent: () => 'yes',
    freeNetwork: async () => true, ringTimes: async () => [],
    saved: () => (state.file ? 'file:///auto.apk' : null),
    download: async (wanted) => { state.file = expectedBuild(wanted); log.push('download ' + state.file); return 'file:///auto.apk'; },
    remove: () => { state.file = null; log.push('remove'); },
    refusal: async (_uri, build) => (state.file! <= state.installed ? 'not-newer' : state.file === build ? null : 'other-version'),
    recall: async () => state.record, remember: async (record) => { state.record = record; },
    arm: async (_uri, build, delay, expires, quiet) => {
      assert.equal(delay, IDLE_DELAY_MS);
      assert.equal(expires, state.now + IDLE_EXPIRY_MS);
      log.push(['arm', build, ...quiet].join(' '));
      return 'armed';
    },
    disarm: () => { log.push('disarm'); },
    ...changes,
  };
  return { log, state, phone, auto: createApkAuto(phone) };
}
const events = (log: string[]) => log.filter((line) => line !== 'disarm');

test('the build a release must have comes from the server or its version', () => {
  assert.equal(expectedBuild({ version: '3.9.0', versionCode: null }), 30900);
  assert.equal(expectedBuild({ version: '3.9.0', versionCode: 77 }), 77);
  assert.equal(expectedBuild({ version: 'nightly', versionCode: null }), null);
});

test('an update is fetched while the app is open and armed when it is left', async () => {
  const { auto, log, state } = fake();
  await auto.aim(release('3.9.0'));
  assert.deepEqual(events(log), ['download 30900']);
  assert.equal(auto.readyFor(release('3.9.0')), 'file:///auto.apk');
  assert.equal(auto.readyFor(release('3.9.1')), null);
  state.active = false;
  await auto.left();
  assert.deepEqual(events(log), ['download 30900', 'arm 30900']);
  state.active = true;
  await auto.entered();
  assert.equal(log.at(-1), 'disarm');
  assert.equal(log.filter((line) => line.startsWith('download')).length, 1);
});

test('nothing is armed while something would be cut off', async () => {
  const { auto, log, state } = fake();
  await auto.aim(release('3.9.0'));
  Object.assign(state, { active: false, busy: true });
  await auto.left();
  assert.ok(!log.some((line) => line.startsWith('arm')));
});

test('coming back or starting something while the alarms are read stops the arming', async () => {
  for (const back of [(it: ReturnType<typeof fake>) => { it.state.active = true; void it.auto.entered(); }, (it: ReturnType<typeof fake>) => it.auto.drop()]) {
    let answer = (_times: unknown[]) => {};
    const it = fake({ ringTimes: () => new Promise((resolve) => { answer = resolve; }) });
    await it.auto.aim(release('3.9.0'));
    it.state.active = false;
    const leaving = it.auto.left();
    await new Promise(setImmediate);
    back(it);
    answer([]);
    await leaving;
    assert.ok(!it.log.some((line) => line.startsWith('arm')));
  }
});

test('an arming the app came back during is taken back', async () => {
  let answer = (_result: string) => {};
  const it = fake({ arm: () => new Promise((resolve) => { answer = resolve; }) });
  await it.auto.aim(release('3.9.0'));
  it.state.active = false;
  const leaving = it.auto.left();
  await new Promise(setImmediate);
  it.state.active = true;
  await it.auto.entered();
  it.log.length = 0;
  answer('armed');
  await leaving;
  assert.deepEqual(it.log, ['disarm']);
});

test('alarms that cannot be read leave the update for later', async () => {
  const { auto, log, state } = fake({ ringTimes: async () => { throw new Error('busy'); } });
  await auto.aim(release('3.9.0'));
  state.active = false;
  await auto.left();
  assert.deepEqual(events(log), ['download 30900']);
});

test('only an unmetered network and a phone that needs no tap are used', async () => {
  for (const change of [{ freeNetwork: async () => false }, { silent: () => 'old-android' }, { silent: () => 'old-build' }]) {
    const { auto, log } = fake(change);
    await auto.aim(release('3.9.0'));
    assert.deepEqual(events(log), []);
  }
});

test('a file that is not the offered build is thrown away and not fetched again, also after a restart', async () => {
  const { auto, log, phone } = fake({ refusal: async () => 'wrong-signer' });
  await auto.aim(release('3.9.0'));
  await auto.entered();
  assert.deepEqual(events(log), ['download 30900', 'remove']);
  assert.equal(auto.readyFor(release('3.9.0')), null);
  await createApkAuto(phone).aim(release('3.9.0'));
  assert.deepEqual(events(log), ['download 30900', 'remove']);
  await createApkAuto(phone).aim(release('3.9.1'));
  assert.equal(events(log).filter((line) => line === 'download 30901').length, 1);
});

test('nothing is fetched while it is not known what went wrong before', async () => {
  let broken = true;
  const { auto, log } = fake({ recall: async () => { if (broken) throw new Error('disk'); return null; } });
  await auto.aim(release('3.9.0'));
  assert.deepEqual(events(log), []);
  broken = false;
  await auto.entered();
  assert.deepEqual(events(log), ['download 30900']);
});

test('a release that is not above the installed build is never fetched', async () => {
  for (const installed of [30900, 31000, NaN]) {
    const { auto, log, state } = fake();
    state.installed = installed;
    await auto.aim(release('3.9.0'));
    assert.deepEqual(events(log), []);
  }
});

test('leftovers are deleted at launch, a newer download is kept', async () => {
  const left = async (build: number) => {
    const { auto, log, state } = fake();
    state.file = build;
    await auto.tidy();
    return events(log);
  };
  assert.deepEqual(await left(30800), ['remove']);
  assert.deepEqual(await left(30900), []);
  const cut = fake({ refusal: async () => 'unreadable' });
  cut.state.file = 30900;
  await cut.auto.tidy();
  assert.deepEqual(events(cut.log), ['remove']);
});

test('a complete download from an earlier run is used, an older one replaced', async () => {
  const kept = fake();
  kept.state.file = 30900;
  await kept.auto.aim(release('3.9.0'));
  assert.deepEqual(events(kept.log), []);
  assert.ok(kept.auto.readyFor(release('3.9.0')));
  await kept.auto.aim(release('3.9.1'));
  assert.deepEqual(events(kept.log), ['download 30901']);
});

test('a failed download waits before the next try, over restarts too, and is given up in the end', async () => {
  let tries = 0;
  const { phone, state } = fake({ download: async () => { tries++; throw new Error('offline'); } });
  const start = () => createApkAuto(phone).aim(release('3.9.0'));
  await start();
  await start();
  assert.equal(tries, 1);
  for (let i = 0; i < 5; i++) {
    state.now += DOWNLOAD_RETRY_MS;
    await start();
  }
  assert.equal(tries, DOWNLOAD_TRIES);
  assert.equal(state.record?.givenUp, true);
});

test('a download cut short is tried again later', async () => {
  const { auto, log, state } = fake({ refusal: async () => 'unreadable' });
  await auto.aim(release('3.9.0'));
  await auto.entered();
  assert.deepEqual(events(log), ['download 30900', 'remove']);
  state.now += DOWNLOAD_RETRY_MS;
  await auto.entered();
  assert.equal(log.filter((line) => line.startsWith('download')).length, 2);
});

test('the record on disk is read only when it is whole', () => {
  const record = { build: 30900, fails: 1, failedAt: 5, givenUp: false };
  assert.deepEqual(parseApkRecord(JSON.stringify(record)), record);
  for (const raw of [null, '', '{', 'null', '{"build":30900}', JSON.stringify({ ...record, build: 'x' })]) assert.equal(parseApkRecord(raw), null);
});

test('what goes on is asked after everything else, right before the install is handed over', async () => {
  const order: string[] = [];
  const { auto, state } = fake({
    ringTimes: async () => { order.push('alarms'); return []; }, readyToClose: async () => { order.push('in use'); return true; },
    arm: async () => { order.push('arm'); return 'armed'; },
  });
  await auto.aim(release('3.9.0'));
  state.active = false;
  await auto.left();
  assert.deepEqual(order, ['alarms', 'in use', 'arm']);
});

test('it is known while a release is being fetched, so that no restart cuts it short', async () => {
  let arrive = () => {};
  const { auto, state } = fake({ download: () => new Promise((resolve) => { arrive = () => { state.file = 30900; resolve('file:///auto.apk'); }; }) });
  assert.equal(auto.fetching(), false);
  const going = auto.aim(release('3.9.0'));
  await new Promise(setImmediate);
  assert.equal(auto.fetching(), true);
  arrive();
  await going;
  assert.equal(auto.fetching(), false);
});

test('a dismissed quick add has lost its text before an install may come', () => {
  const kept = /DRAFT_TTL_MS = (\d+) \* 60 \* 1000/.exec(readFileSync(new URL('../quick-add/QuickAdd.tsx', import.meta.url), 'utf8'));
  assert.ok(IDLE_DELAY_MS > Number(kept?.[1]) * 60_000);
});

test('an update by hand stops the one fetched ahead, which goes on afterwards', async () => {
  let stopped = 0, first = true;
  const it = fake();
  const auto = createApkAuto({ ...it.phone, download: (wanted, signal) => {
    if (!first) return it.phone.download(wanted, signal);
    first = false;
    return new Promise((_, reject) => signal.addEventListener('abort', () => { stopped++; reject(new Error('cancelled')); }));
  } });
  const going = auto.aim(release('3.9.0'));
  await new Promise(setImmediate);
  await auto.aim(null);
  await going;
  assert.equal(stopped, 1);
  assert.deepEqual(events(it.log), []);
  await auto.aim(release('3.9.0'));
  assert.deepEqual(events(it.log), ['download 30900']);
});

test('once Android wants a tap the version is left to the banner', async () => {
  let armed = 0;
  const { auto, state, phone, log } = fake({ arm: async () => { armed++; return 'needs-tap'; } });
  await auto.aim(release('3.9.0'));
  for (let i = 0; i < 2; i++) {
    state.active = false;
    await auto.left();
    state.active = true;
    await auto.entered();
  }
  assert.equal(armed, 1);
  assert.ok(auto.readyFor(release('3.9.0')));
  // After a restart the file still serves the tap, without another download.
  const again = createApkAuto(phone);
  await again.aim(release('3.9.0'));
  state.active = false;
  await again.left();
  assert.equal(armed, 1);
  assert.ok(again.readyFor(release('3.9.0')));
  assert.equal(log.filter((line) => line.startsWith('download')).length, 1);
});

test('quiet times are the coming alarms, in order', () => {
  const now = 1_000_000_000;
  assert.deepEqual(quietTimes([now + 5000, undefined, now + 1000, 'x', now - 3_600_000, now + 5000, now + 2 * IDLE_EXPIRY_MS], now), [now + 1000, now + 5000]);
  assert.equal(quietTimes(Array.from({ length: 500 }, (_, i) => now + i), now).length, 200);
});

test('a tapped install falls back to the old installer only when that can help', () => {
  assert.equal(afterSession('prompted'), 'done');
  assert.equal(afterSession('aborted'), 'done');
  assert.equal(afterSession('timeout'), 'done');
  assert.equal(afterSession('storage'), 'open-installer');
  assert.equal(afterSession('refused:unknown-signer'), 'open-installer');
  assert.deepEqual(afterSession('refused:wrong-signer'), { failure: 'wrong-signer' });
  assert.deepEqual(afterSession('refused:other-version'), { failure: 'untrusted' });
  assert.deepEqual(afterSession('refused:something-new'), { failure: 'untrusted' });
});
