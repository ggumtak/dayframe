import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WAKE } from '../habits/chain.ts';
import {
  IDLE_RUN, parseDone, parseRunState, routineBarChoices, runClockSeconds, runSteps, stepLengthLabel, WAKE_ANCHOR,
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
  // A loop made by two phones at once ends instead of running forever.
  const loop = [{ id: 'a', name: 'a', after: 'b', open: true }, { id: 'b', name: 'b', after: 'a', open: true }];
  assert.deepEqual(runSteps('a', loop).map((step) => step.id), ['a', 'b']);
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
    { active: true, index: 1, total: 3, id: 'a', name: '일본어', app: 'com.anki', startedAt: 5, endsAt: 9, next: '복습', pausedAt: 0, remaining: 0 });
  assert.equal(parseRunState('{"active":true,"id":"a","pausedAt":70,"remaining":-5}').remaining, 0);
});

test('the run clock counts while running and stands still while paused', () => {
  const timed = { ...IDLE_RUN, active: true, id: 'a', startedAt: 0, endsAt: 600_000 };
  assert.equal(runClockSeconds(timed, 60_000), 540);
  // Paused with 8:50 left: it shows 8:50 however long the pause lasts.
  assert.equal(runClockSeconds({ ...timed, pausedAt: 70_000, remaining: 530_000 }, 999_000), 530);
  const open = { ...IDLE_RUN, active: true, id: 'b', startedAt: 10_000, endsAt: 0 };
  assert.equal(runClockSeconds(open, 70_000), 60);
  // Paused after a minute: a minute it stays.
  assert.equal(runClockSeconds({ ...open, pausedAt: 70_000 }, 500_000), 60);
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
