import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WAKE } from '../habits/chain.ts';
import {
  allOpenRunSteps, followingCounts, IDLE_RUN, parseDone, parseRunState, routineBarChoices, runClockSeconds, runPhaseLabel, runSteps, stepLabel, stepLengthLabel, WAKE_ANCHOR,
} from './plan.ts';

test('a run goes from the chosen routine down its chain, passing over what is not open today', () => {
  const habits = [
    { id: 'meditate', name: '명상하기', minutes: 10, open: true },
    { id: 'japanese', name: '일본어 암기', after: 'meditate', app: 'com.anki', minutes: 25, open: true },
    { id: 'gym', name: '헬스장', after: 'japanese', open: false },
    { id: 'review', name: '복습', after: 'gym', app: 'com.notes', open: true },
    { id: 'other', name: '독서', open: true },
  ];
  assert.deepEqual(runSteps('meditate', habits), [
    { id: 'meditate', name: '명상하기', app: '', seconds: 600 },
    { id: 'japanese', name: '일본어 암기', app: 'com.anki', seconds: 1500 },
    { id: 'review', name: '복습', app: 'com.notes', seconds: 0 },
  ]);
  assert.deepEqual(runSteps('japanese', habits).map((step) => step.id), ['japanese', 'review']);
  assert.deepEqual(runSteps('missing', habits), []);
  // followingCounts computes follower totals once across all open habits.
  const counts = followingCounts(habits);
  assert.equal(counts.get('meditate'), 2);
  assert.equal(counts.get('japanese'), 1);
  assert.equal(counts.get('review'), 0);
  assert.equal(counts.get('other'), 0);
  assert.equal(counts.has('gym'), false);
  // A loop made by two phones at once ends instead of running forever.
  const loop = [{ id: 'a', name: 'a', after: 'b', open: true }, { id: 'b', name: 'b', after: 'a', open: true }];
  assert.deepEqual(runSteps('a', loop).map((step) => step.id), ['a', 'b']);
});

test('allOpenRunSteps chains every open habit in display order without duplicates', () => {
  const habits = [
    { id: 'meditate', name: '명상하기', minutes: 10, open: true },
    { id: 'gym', name: '헬스장', open: false },
    { id: 'write', name: '글쓰기', app: 'com.notes', pomodoro: { focus: 25, rest: 5, rounds: 2 }, open: true },
    { id: 'meditate', name: '명상하기', minutes: 10, open: true },
    { id: 'read', name: '독서', open: true },
  ];
  assert.deepEqual(allOpenRunSteps(habits), [
    { id: 'meditate', name: '명상하기', app: '', seconds: 600 },
    { id: 'write', name: '글쓰기', app: 'com.notes', seconds: 0, focus: 1500, rest: 300, rounds: 2 },
    { id: 'read', name: '독서', app: '', seconds: 0 },
  ]);
  assert.deepEqual(allOpenRunSteps([{ id: 'gym', name: '헬스장', open: false }]), []);
});

test('lengths read naturally', () => {
  assert.equal(stepLengthLabel(undefined), '직접 완료');
  assert.equal(stepLengthLabel(25), '25분');
  assert.equal(stepLengthLabel(60), '1시간');
  assert.equal(stepLengthLabel(90), '1시간 30분');
});

test('what the native side hands over is read defensively', () => {
  assert.deepEqual(parseDone('[{"id":"a","startedAt":1,"endedAt":2,"seconds":60},{"id":5},null]'), [{ id: 'a', startedAt: 1, endedAt: 2, seconds: 60 }]);
  assert.deepEqual(parseDone('nonsense'), []);
  assert.equal(parseRunState('{"active":false}'), IDLE_RUN);
  assert.equal(parseRunState(undefined), IDLE_RUN);
  assert.deepEqual(parseRunState('{"active":true,"index":1,"total":3,"id":"a","name":"일본어","app":"com.anki","startedAt":5,"endsAt":9,"next":"복습"}'),
    { active: true, index: 1, total: 3, id: 'a', name: '일본어', app: 'com.anki', startedAt: 5, endsAt: 9, next: '복습', pausedAt: 0, remaining: 0,
      phase: '', round: 0, rounds: 0 });
  assert.equal(parseRunState('{"active":true,"id":"a","pausedAt":70,"remaining":-5}').remaining, 0);
});

test('the run clock counts while running, stands still while paused, and never jumps on resume', () => {
  const timed = { ...IDLE_RUN, active: true, id: 'a', startedAt: 0, endsAt: 600_000 };
  assert.equal(runClockSeconds(timed, 60_000), 540);
  // Paused at t=100s with 500s left: shows 500 however long the pause lasts.
  assert.equal(runClockSeconds({ ...timed, pausedAt: 100_000, remaining: 500_000 }, 999_000), 500);
  // Resumed at t=145s after a 45s pause: native shifts startedAt (+45s) and endsAt (145s + 500s = 645s).
  // Even if the React tick `now` is still stale at 100s, `syncedAt` (145s) keeps the clock at 500s (no +45s jump!).
  const resumedTimed = { ...IDLE_RUN, active: true, id: 'a', startedAt: 45_000, endsAt: 645_000, pausedAt: 0, remaining: 0 };
  assert.equal(runClockSeconds(resumedTimed, 100_000, 145_000), 500);

  const open = { ...IDLE_RUN, active: true, id: 'b', startedAt: 10_000, endsAt: 0 };
  assert.equal(runClockSeconds(open, 100_000), 90);
  // Paused at t=100s (90s elapsed): stays 90s while paused.
  assert.equal(runClockSeconds({ ...open, pausedAt: 100_000 }, 500_000), 90);
  // Resumed at t=145s after a 45s pause: native shifts startedAt to 55_000; stale tick `now=100s` with `syncedAt=145s`
  // must stay 90s instead of jumping backward by 45s!
  const resumedOpen = { ...IDLE_RUN, active: true, id: 'b', startedAt: 55_000, endsAt: 0, pausedAt: 0 };
  assert.equal(runClockSeconds(resumedOpen, 100_000, 145_000), 90);
  assert.equal(runClockSeconds(IDLE_RUN, 5), 0);
});

test('the routine bar counts what is left of the 기상 루틴 and offers runs only where they can start', () => {
  assert.equal(WAKE_ANCHOR, WAKE);
  const habits = [
    { id: 'water', name: '물 한 잔', after: WAKE, open: false },
    { id: 'stretch', name: '스트레칭', after: 'water', minutes: 5, open: true },
    { id: 'journal', name: '아침 일기', after: 'stretch', open: true },
    { id: 'read', name: '독서', app: 'com.books', open: true },
    { id: 'walk', name: '산책', open: false },
  ];
  const both = routineBarChoices(habits, { appRuns: true });
  assert.equal(both.wakeOpen, 2);
  assert.deepEqual(both.startable.map((habit) => habit.id), ['stretch', 'journal', 'read']);
  // An APK without the routine engine: only the 기상 루틴 (it runs in the app).
  assert.deepEqual(routineBarChoices(habits, { appRuns: false }).startable, []);
  // 집중 shows runs only.
  assert.equal(routineBarChoices(habits, { wake: false, appRuns: true }).wakeOpen, 0);
});

test('the routine bar has nothing to offer once the morning is done and no habit has an app or a length', () => {
  const habits = [
    { id: 'water', name: '물 한 잔', after: WAKE, open: false },
    { id: 'read', name: '독서', open: true },
  ];
  assert.deepEqual(routineBarChoices(habits, { appRuns: true }), { wakeOpen: 0, startable: [] });
});

test('a pomodoro-only habit enables routine runs in the routine bar', () => {
  const habits = [
    { id: 'write', name: '글쓰기', pomodoro: { focus: 25, rest: 5 }, open: true },
    { id: 'read', name: '독서', open: true },
  ];
  const choices = routineBarChoices(habits, { appRuns: true });
  assert.deepEqual(choices.startable.map((habit) => habit.id), ['write', 'read']);
});

test('a 뽀모도로 routine goes to the engine as focus and break seconds, with its rounds', () => {
  const steps = runSteps('write', [
    { id: 'write', name: '글쓰기', app: 'com.notes', pomodoro: { focus: 50, rest: 10, rounds: 2 }, open: true },
    { id: 'read', name: '독서', after: 'write', pomodoro: { focus: 25, rest: 5 }, minutes: 30, open: true },
    { id: 'broken', name: '고장', after: 'read', pomodoro: { focus: 0, rest: 5 }, minutes: 10, open: true },
  ]);
  assert.deepEqual(steps, [
    { id: 'write', name: '글쓰기', app: 'com.notes', seconds: 0, focus: 3000, rest: 600, rounds: 2 },
    // 계속: rounds 0. A stray old length beside it does not count.
    { id: 'read', name: '독서', app: '', seconds: 0, focus: 1500, rest: 300, rounds: 0 },
    // Not a valid 뽀모도로: its plain length stands.
    { id: 'broken', name: '고장', app: '', seconds: 600 },
  ]);
  assert.equal(stepLabel({ pomodoro: { focus: 25, rest: 5 } }), '25분 집중 · 5분 휴식');
  assert.equal(stepLabel({ minutes: 10 }), '10분');
  assert.equal(stepLabel({}), '직접 완료');
});

test('a 뽀모도로 run shows its phase, and its focus rounds come back marked as rounds', () => {
  const run = parseRunState('{"active":true,"id":"a","phase":"focus","round":2,"rounds":0}');
  assert.equal(runPhaseLabel(run), '집중 2회차');
  assert.equal(runPhaseLabel({ ...run, rounds: 4 }), '집중 2/4');
  assert.equal(runPhaseLabel({ ...run, phase: 'rest' }), '휴식');
  assert.equal(runPhaseLabel(IDLE_RUN), '');
  assert.equal(parseRunState('{"active":true,"id":"a","phase":"nap"}').phase, '');
  const done = parseDone('[{"id":"a","startedAt":1,"endedAt":2,"seconds":1500,"round":true},{"id":"a","startedAt":2,"endedAt":2,"seconds":0}]');
  assert.equal(done[0].round, true);
  assert.equal(done[1].round, undefined);
});
