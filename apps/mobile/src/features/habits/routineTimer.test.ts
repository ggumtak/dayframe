import assert from 'node:assert/strict';
import { test } from 'node:test';

import { advanceTimerPhase, defaultTimerFor, phaseDurationSeconds, timerPhaseLabel } from './routineTimer.ts';

test('defaultTimerFor builds pomodoro, countdown, or null from habit meta', () => {
  assert.deepEqual(defaultTimerFor({ pomodoro: { focus: 25, rest: 5, rounds: 2 } }), {
    kind: 'pomodoro',
    focusSeconds: 1500,
    restSeconds: 300,
    rounds: 2,
    phase: 'focus',
    round: 1,
  });
  assert.deepEqual(defaultTimerFor({ minutes: 10 }), { kind: 'countdown', totalSeconds: 600 });
  assert.equal(defaultTimerFor({}), null);
  assert.equal(defaultTimerFor(undefined), null);
});

test('pomodoro transitions cleanly through focus -> rest -> next round -> complete_step', () => {
  const start = defaultTimerFor({ pomodoro: { focus: 25, rest: 5, rounds: 2 } })!;
  assert.equal(phaseDurationSeconds(start), 1500);
  assert.equal(timerPhaseLabel(start), '집중 1/2');

  const toRest = advanceTimerPhase(start);
  assert.equal(toRest.action, 'next_phase');
  if (toRest.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(toRest.nextMode), 300);
  assert.equal(timerPhaseLabel(toRest.nextMode), '휴식');

  const toRound2 = advanceTimerPhase(toRest.nextMode);
  assert.equal(toRound2.action, 'next_phase');
  if (toRound2.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(toRound2.nextMode), 1500);
  assert.equal(timerPhaseLabel(toRound2.nextMode), '집중 2/2');

  const done = advanceTimerPhase(toRound2.nextMode);
  assert.deepEqual(done, { action: 'complete_step' });
});

test('continuous pomodoro (no round cap) and zero-rest pomodoro keep advancing without prematurely completing', () => {
  const open = defaultTimerFor({ pomodoro: { focus: 25, rest: 5 } })!;
  assert.equal(timerPhaseLabel(open), '집중 1회차');
  const r1 = advanceTimerPhase(open);
  assert.equal(r1.action, 'next_phase');
  if (r1.action === 'next_phase') {
    const r2 = advanceTimerPhase(r1.nextMode);
    assert.equal(r2.action, 'next_phase');
    if (r2.action === 'next_phase') {
      assert.equal(timerPhaseLabel(r2.nextMode), '집중 2회차');
    }
  }

  const noRest = defaultTimerFor({ pomodoro: { focus: 20, rest: 0, rounds: 2 } })!;
  const skipRest = advanceTimerPhase(noRest);
  assert.equal(skipRest.action, 'next_phase');
  if (skipRest.action === 'next_phase') {
    assert.equal(timerPhaseLabel(skipRest.nextMode), '집중 2/2');
    assert.deepEqual(advanceTimerPhase(skipRest.nextMode), { action: 'complete_step' });
  }
});

test('plain countdown completes immediately and stopwatch has null duration', () => {
  assert.deepEqual(advanceTimerPhase({ kind: 'countdown', totalSeconds: 60 }), { action: 'complete_step' });
  assert.equal(phaseDurationSeconds({ kind: 'stopwatch' }), null);
  assert.equal(timerPhaseLabel({ kind: 'stopwatch' }), '');
});
