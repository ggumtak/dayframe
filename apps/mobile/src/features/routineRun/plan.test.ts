import assert from 'node:assert/strict';
import { test } from 'node:test';

import { IDLE_RUN, parseDone, parseRunState, runSteps, stepLengthLabel } from './plan.ts';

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
    { active: true, index: 1, total: 3, id: 'a', name: '일본어', app: 'com.anki', startedAt: 5, endsAt: 9, next: '복습' });
});
