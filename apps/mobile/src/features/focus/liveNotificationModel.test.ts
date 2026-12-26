import assert from 'node:assert/strict';
import test from 'node:test';

import { buildFocusLivePayload, liveNotificationSyncKey, liveSession } from './liveNotificationModel.ts';

const START = Date.parse('2026-11-30T10:00:00.000Z');
const ACCENT = '#3B66F0';

test('buildFocusLivePayload builds countdown Pomodoro notification with exact target end and progress', () => {
  const spec = buildFocusLivePayload({
    running: { id: 's1', started_at: new Date(START).toISOString(), planned_seconds: 1500 },
    activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 },
    isRunningStopwatch: false,
    activeMode: 'pomodoro',
    rest: null,
    targetName: '저녁 운동 30분',
    nowMs: START + 300_000, // 5 min elapsed out of 25 min -> 20%
    accentColor: ACCENT,
  });
  assert.ok(spec);
  assert.equal(spec.phase, 'focus');
  assert.equal(spec.isCountdown, true);
  assert.equal(spec.targetEpochMs, START + 1_500_000);
  assert.equal(spec.title, '저녁 운동 30분');
  assert.equal(spec.badgeText, '뽀모도로');
  assert.equal(spec.subtitle, '목표 25분 · 집중 중');
  assert.equal(spec.progress, 200);
  assert.equal(spec.canExtend, true);
});

test('buildFocusLivePayload accounts for pause time and +5m extensions cleanly', () => {
  const paused = buildFocusLivePayload({
    running: { id: 's1', started_at: new Date(START).toISOString(), planned_seconds: 1500 },
    activeMod: { pausedAt: START + 600_000, pausedMs: 60_000, extraSeconds: 300 },
    isRunningStopwatch: false,
    activeMode: 'pomodoro',
    rest: null,
    targetName: undefined,
    nowMs: START + 900_000,
    accentColor: ACCENT,
  });
  assert.ok(paused);
  assert.equal(paused.phase, 'paused');
  // Elapsed = 600s - 60s = 540s (9m); Planned = 1500 + 300 = 1800s (30m); Remaining = 1260s = 21:00
  assert.equal(paused.pausedText, '21:00');
  assert.equal(paused.title, '뽀모도로');
  assert.equal(paused.badgeText, '일시정지');
  assert.equal(paused.canExtend, false);
  // The same frozen clock can belong to a replacement session. Its notification must own the next tap.
  assert.notEqual(liveNotificationSyncKey(paused), liveNotificationSyncKey({ ...paused, session: 's2' }));
});

test('buildFocusLivePayload supports stopwatch count-up and rest breaks', () => {
  const sw = buildFocusLivePayload({
    running: { id: 's2', started_at: new Date(START).toISOString(), planned_seconds: 28_800 },
    activeMod: { pausedAt: null, pausedMs: 10_000, extraSeconds: 0 },
    isRunningStopwatch: true,
    activeMode: 'stopwatch',
    rest: null,
    targetName: '알고리즘 풀이',
    nowMs: START + 130_000,
    accentColor: ACCENT,
  });
  assert.ok(sw);
  assert.equal(sw.isCountdown, false);
  assert.equal(sw.targetEpochMs, START + 10_000);
  assert.equal(sw.badgeText, '스톱워치');
  assert.equal(sw.canExtend, false);

  const brk = buildFocusLivePayload({
    running: null,
    activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 },
    isRunningStopwatch: false,
    activeMode: 'pomodoro',
    rest: { endsAt: START + 300_000, seconds: 300, long: false },
    targetName: undefined,
    nowMs: START + 150_000,
    accentColor: ACCENT,
  });
  assert.ok(brk);
  assert.equal(brk.phase, 'break');
  assert.equal(brk.isCountdown, true);
  assert.equal(brk.targetEpochMs, START + 300_000);
  assert.equal(brk.progress, 500);
});

test('liveNotificationSyncKey stays stable across sub-bucket ticks so native notify is not spammed', () => {
  const base = {
    running: { id: 's1', started_at: new Date(START).toISOString(), planned_seconds: 1500 },
    activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 },
    isRunningStopwatch: false,
    activeMode: 'pomodoro' as const,
    rest: null,
    targetName: '집중',
    accentColor: ACCENT,
  };
  const keyA = liveNotificationSyncKey(buildFocusLivePayload({ ...base, nowMs: START + 1000 }));
  const keyB = liveNotificationSyncKey(buildFocusLivePayload({ ...base, nowMs: START + 5000 }));
  assert.equal(keyA, keyB);
  assert.equal(liveNotificationSyncKey(null), 'none');

  const swBase = {
    running: { id: 's2', started_at: new Date(START).toISOString(), planned_seconds: 28_800 },
    activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 },
    isRunningStopwatch: true,
    activeMode: 'stopwatch' as const,
    rest: null,
    targetName: '스톱워치 집중',
    accentColor: ACCENT,
  };
  const swA = liveNotificationSyncKey(buildFocusLivePayload({ ...swBase, nowMs: START + 1000 }));
  const swB = liveNotificationSyncKey(buildFocusLivePayload({ ...swBase, nowMs: START + 15_000 }));
  const swC = liveNotificationSyncKey(buildFocusLivePayload({ ...swBase, nowMs: START + 45_000 }));
  assert.equal(swA, swB);
  assert.equal(swB, swC);
});

test('buildFocusLivePayload shows linked target on breaks and respects autoNextFocus=false', () => {
  const brk = buildFocusLivePayload({
    running: null,
    activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 },
    isRunningStopwatch: false,
    activeMode: 'pomodoro',
    rest: { endsAt: START + 300_000, seconds: 300, long: false, autoNextFocus: false },
    targetName: '보고서 작성',
    nowMs: START + 60_000,
    accentColor: ACCENT,
  });
  assert.ok(brk);
  assert.equal(brk.title, '휴식 중 · 보고서 작성');
  assert.equal(brk.subtitle, '5분 휴식');
});

test('every payload names its session, so a tap kept while the app was closed reaches no other one', () => {
  const at = (running: { id: string } | null, pausedAt: number | null, stopwatch: boolean, endsAt: number | null) => buildFocusLivePayload({
    running: running && { ...running, started_at: new Date(START).toISOString(), planned_seconds: stopwatch ? 28_800 : 1500 },
    activeMod: { pausedAt, pausedMs: 0, extraSeconds: 0 },
    isRunningStopwatch: stopwatch,
    activeMode: stopwatch ? 'stopwatch' : 'pomodoro',
    rest: endsAt === null ? null : { endsAt, seconds: 300, long: false },
    targetName: undefined, nowMs: START + 60_000, accentColor: ACCENT,
  })?.session;
  assert.equal(at({ id: 's1' }, null, false, null), 's1');
  assert.equal(at({ id: 's1' }, START + 30_000, false, null), 's1');
  assert.equal(at({ id: 's2' }, null, true, null), 's2');
  assert.equal(at(null, null, false, START + 300_000), 'rest:' + (START + 300_000));
  // A set that starts out of the break is another one, and a longer break is not the break that was tapped.
  assert.notEqual(liveSession({ id: 's3' }, { endsAt: 1 }), liveSession(null, { endsAt: 1 }));
  assert.notEqual(liveSession(null, { endsAt: 1 }), liveSession(null, { endsAt: 2 }));
  assert.equal(liveSession(null, null), '');
});
