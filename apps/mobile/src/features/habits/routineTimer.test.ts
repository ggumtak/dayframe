import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  keepsGoing,
  activePomodoroSubject, advanceTimerPhase, defaultTimerFor, nextPomodoroSubject,
  phaseDurationSeconds, rotationTimerFor, timerPhaseLabel,
} from './routineTimer.ts';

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
  assert.equal(activePomodoroSubject({ kind: 'stopwatch' }), null);
  assert.equal(nextPomodoroSubject({ kind: 'countdown', totalSeconds: 60 }), null);
});

test('single-subject array in pomodoro falls back to classic single-subject timer shape', () => {
  assert.deepEqual(
    defaultTimerFor({ pomodoro: { focus: 25, rest: 5, subjects: [{ name: '일본어' }] } }),
    {
      kind: 'pomodoro',
      focusSeconds: 1500,
      restSeconds: 300,
      phase: 'focus',
      round: 1,
    },
  );
  assert.equal(rotationTimerFor({ items: [{ name: '일본어' }], focus: 25, rest: 5, repeatMode: 'loop' }), null);
});

test('multi-subject pomodoro alternates subjects across finite cycles with per-subject focus durations', () => {
  const jp = { name: '일본어 공부', habitId: 'h-jp' };
  const read = { name: '독서', habitId: 'h-read', minutes: 40 };
  const start = defaultTimerFor({ pomodoro: { focus: 25, rest: 5, rounds: 2, subjects: [jp, read] } })!;

  assert.equal(phaseDurationSeconds(start), 1500);
  assert.equal(timerPhaseLabel(start), '1/2바퀴 · 1/2');
  assert.deepEqual(activePomodoroSubject(start), jp);
  assert.deepEqual(nextPomodoroSubject(start), read);

  // Cycle 1, Subject 0 focus -> rest
  const rest1 = advanceTimerPhase(start);
  assert.equal(rest1.action, 'next_phase');
  if (rest1.action !== 'next_phase') return;
  assert.deepEqual(rest1.completedSubject, jp);
  assert.equal(rest1.toast, '‘일본어 공부’ 집중 완료 · 잠시 휴식 후 ‘독서’로 넘어가요.');
  assert.equal(phaseDurationSeconds(rest1.nextMode), 300);
  assert.equal(timerPhaseLabel(rest1.nextMode), '휴식');
  assert.deepEqual(activePomodoroSubject(rest1.nextMode), jp);
  assert.deepEqual(nextPomodoroSubject(rest1.nextMode), read);

  // Rest -> Cycle 1, Subject 1 (독서, 40m override)
  const focus2 = advanceTimerPhase(rest1.nextMode);
  assert.equal(focus2.action, 'next_phase');
  if (focus2.action !== 'next_phase') return;
  assert.equal(focus2.completedSubject, undefined);
  assert.equal(focus2.toast, '휴식 끝 · ‘독서’ 집중을 시작합니다.');
  assert.equal(phaseDurationSeconds(focus2.nextMode), 2400);
  assert.equal(timerPhaseLabel(focus2.nextMode), '1/2바퀴 · 2/2');
  assert.deepEqual(activePomodoroSubject(focus2.nextMode), read);
  assert.deepEqual(nextPomodoroSubject(focus2.nextMode), jp);

  // Cycle 1, Subject 1 focus -> rest (still cycle 1 while resting, upcoming wraps to jp)
  const rest2 = advanceTimerPhase(focus2.nextMode);
  assert.equal(rest2.action, 'next_phase');
  if (rest2.action !== 'next_phase') return;
  assert.deepEqual(rest2.completedSubject, read);
  assert.equal(rest2.toast, '‘독서’ 집중 완료 · 잠시 휴식 후 ‘일본어 공부’로 넘어가요.');

  // Rest -> Cycle 2, Subject 0 (일본어 공부)
  const focus3 = advanceTimerPhase(rest2.nextMode);
  assert.equal(focus3.action, 'next_phase');
  if (focus3.action !== 'next_phase') return;
  assert.equal(timerPhaseLabel(focus3.nextMode), '2/2바퀴 · 1/2');
  assert.equal(phaseDurationSeconds(focus3.nextMode), 1500);

  // Cycle 2, Subject 0 -> rest -> Cycle 2, Subject 1 (final focus slot)
  const rest3 = advanceTimerPhase(focus3.nextMode);
  assert.equal(rest3.action, 'next_phase');
  if (rest3.action !== 'next_phase') return;
  const focus4 = advanceTimerPhase(rest3.nextMode);
  assert.equal(focus4.action, 'next_phase');
  if (focus4.action !== 'next_phase') return;
  assert.equal(timerPhaseLabel(focus4.nextMode), '2/2바퀴 · 2/2');
  assert.deepEqual(activePomodoroSubject(focus4.nextMode), read);
  assert.equal(nextPomodoroSubject(focus4.nextMode), null);

  // Final focus slot completes the step directly without trailing rest.
  const finished = advanceTimerPhase(focus4.nextMode);
  assert.deepEqual(finished, { action: 'complete_step', completedSubject: read });
});

test('endless rotation loops repeat-all indefinitely and rest=0 advances directly to next subject', () => {
  const s1 = { name: '일본어', habitId: 'h1' };
  const s2 = { name: '알고리즘', habitId: 'h2' };
  const loopMode = rotationTimerFor({
    items: [s1, s2],
    focus: 25,
    rest: 0,
    repeatMode: 'loop',
  })!;

  assert.equal(timerPhaseLabel(loopMode), '1바퀴 · 1/2');
  assert.deepEqual(nextPomodoroSubject(loopMode), s2);

  // rest === 0 advances directly from s1 to s2 with completedSubject = s1
  const step2 = advanceTimerPhase(loopMode);
  assert.equal(step2.action, 'next_phase');
  if (step2.action !== 'next_phase') return;
  assert.deepEqual(step2.completedSubject, s1);
  assert.equal(timerPhaseLabel(step2.nextMode), '1바퀴 · 2/2');
  assert.deepEqual(activePomodoroSubject(step2.nextMode), s2);
  assert.deepEqual(nextPomodoroSubject(step2.nextMode), s1);

  // Wraps to cycle 2, subject 0 seamlessly
  const step3 = advanceTimerPhase(step2.nextMode);
  assert.equal(step3.action, 'next_phase');
  if (step3.action !== 'next_phase') return;
  assert.deepEqual(step3.completedSubject, s2);
  assert.equal(timerPhaseLabel(step3.nextMode), '2바퀴 · 1/2');
  assert.deepEqual(activePomodoroSubject(step3.nextMode), s1);

  // Check Korean particle 으로 for consonant-ending subject name during rest transition
  const withRest = rotationTimerFor({ items: [s1, s2], focus: 25, rest: 5, repeatMode: 'loop' })!;
  const restTransition = advanceTimerPhase(withRest);
  assert.equal(restTransition.action, 'next_phase');
  if (restTransition.action === 'next_phase') {
    assert.equal(restTransition.toast, '‘일본어’ 집중 완료 · 잠시 휴식 후 ‘알고리즘’으로 넘어가요.');
  }
});

test('single-subject pomodoro triggers long rest on round 4 and returns to short rest on round 5', () => {
  const rule = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4 };
  let mode = defaultTimerFor({ pomodoro: { focus: 25, rest: 5 } }, { longBreak: rule })!;

  // Rounds 1, 2, 3 -> short 5m rest
  for (let round = 1; round <= 3; round += 1) {
    const toRest = advanceTimerPhase(mode);
    assert.equal(toRest.action, 'next_phase');
    if (toRest.action !== 'next_phase') return;
    assert.equal(phaseDurationSeconds(toRest.nextMode), 300);
    assert.equal(timerPhaseLabel(toRest.nextMode), '휴식');
    assert.equal(toRest.nextMode.kind === 'pomodoro' && toRest.nextMode.isLongRest, false);
    const toNextFocus = advanceTimerPhase(toRest.nextMode);
    assert.equal(toNextFocus.action, 'next_phase');
    if (toNextFocus.action !== 'next_phase') return;
    mode = toNextFocus.nextMode;
  }

  // Round 4 (cumulative 100m >= 100m) -> 15m long rest
  const toLongRest = advanceTimerPhase(mode);
  assert.equal(toLongRest.action, 'next_phase');
  if (toLongRest.action !== 'next_phase') return;
  assert.equal(toLongRest.nextMode.kind, 'pomodoro');
  if (toLongRest.nextMode.kind !== 'pomodoro') return;
  assert.equal(toLongRest.nextMode.isLongRest, true);
  assert.equal(toLongRest.nextMode.accumulatedFocusSeconds, 0);
  assert.equal(phaseDurationSeconds(toLongRest.nextMode), 900);
  assert.equal(timerPhaseLabel(toLongRest.nextMode), '긴 휴식');
  assert.equal(toLongRest.toast, '긴 휴식 시간입니다. 충분히 쉬고 다음으로 넘어가세요.');

  // Long rest -> Round 5 focus -> back to short 5m rest
  const toRound5 = advanceTimerPhase(toLongRest.nextMode);
  assert.equal(toRound5.action, 'next_phase');
  if (toRound5.action !== 'next_phase') return;
  assert.equal(toRound5.toast, '긴 휴식 끝 · 집중 5회차를 시작합니다.');
  assert.equal(toRound5.nextMode.kind === 'pomodoro' && toRound5.nextMode.isLongRest, false);

  const round5Rest = advanceTimerPhase(toRound5.nextMode);
  assert.equal(round5Rest.action, 'next_phase');
  if (round5Rest.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(round5Rest.nextMode), 300);
  assert.equal(timerPhaseLabel(round5Rest.nextMode), '휴식');
  assert.equal(round5Rest.nextMode.kind === 'pomodoro' && round5Rest.nextMode.isLongRest, false);
});

test('rotationTimerFor tracks cumulative focus seconds across mixed per-subject durations and heavy 50m sessions', () => {
  const rule = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4 };
  const mixed = rotationTimerFor({
    items: [
      { name: '일본어', minutes: 25 },
      { name: '독서', minutes: 50 },
      { name: '단어', minutes: 25 },
    ],
    focus: 25,
    rest: 5,
    repeatMode: 'loop',
    longBreak: rule,
  })!;

  // Slot 1: 일본어 25m (acc = 1500s) -> short rest
  const r1 = advanceTimerPhase(mixed);
  assert.equal(r1.action, 'next_phase');
  if (r1.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(r1.nextMode), 300);
  assert.equal(timerPhaseLabel(r1.nextMode), '휴식');

  const f2 = advanceTimerPhase(r1.nextMode);
  assert.equal(f2.action, 'next_phase');
  if (f2.action !== 'next_phase') return;
  // Slot 2: 독서 50m (acc = 4500s) -> short rest
  const r2 = advanceTimerPhase(f2.nextMode);
  assert.equal(r2.action, 'next_phase');
  if (r2.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(r2.nextMode), 300);
  assert.equal(timerPhaseLabel(r2.nextMode), '휴식');

  const f3 = advanceTimerPhase(r2.nextMode);
  assert.equal(f3.action, 'next_phase');
  if (f3.action !== 'next_phase') return;
  // Slot 3: 단어 25m (acc = 6000s >= 6000s) -> long rest (900s), resets accumulatedFocusSeconds to 0!
  const r3 = advanceTimerPhase(f3.nextMode);
  assert.equal(r3.action, 'next_phase');
  if (r3.action !== 'next_phase') return;
  assert.equal(r3.nextMode.kind === 'pomodoro' && r3.nextMode.isLongRest, true);
  assert.equal(r3.nextMode.kind === 'pomodoro' && r3.nextMode.accumulatedFocusSeconds, 0);
  assert.equal(phaseDurationSeconds(r3.nextMode), 900);
  assert.equal(timerPhaseLabel(r3.nextMode), '긴 휴식');
  assert.equal(r3.toast, '‘단어’ 집중 완료 · 긴 휴식 후 ‘일본어’로 넘어가요.');

  // Long rest -> Cycle 2 일본어 -> short rest again
  const f4 = advanceTimerPhase(r3.nextMode);
  assert.equal(f4.action, 'next_phase');
  if (f4.action !== 'next_phase') return;
  assert.equal(f4.toast, '긴 휴식 끝 · ‘일본어’ 집중을 시작합니다.');
  const r4 = advanceTimerPhase(f4.nextMode);
  assert.equal(r4.action, 'next_phase');
  if (r4.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(r4.nextMode), 300);
  assert.equal(timerPhaseLabel(r4.nextMode), '휴식');

  // Heavy 50m x 2 with default focusMinutes=25 (threshold 100m): triggers long break right after 2nd focus slot.
  const heavy = rotationTimerFor({
    items: [{ name: '알고리즘' }, { name: '설계' }],
    focus: 50,
    rest: 10,
    repeatMode: 'loop',
    longBreak: rule,
  })!;
  const hr1 = advanceTimerPhase(heavy);
  assert.equal(hr1.action, 'next_phase');
  if (hr1.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(hr1.nextMode), 600);
  const hf2 = advanceTimerPhase(hr1.nextMode);
  assert.equal(hf2.action, 'next_phase');
  if (hf2.action !== 'next_phase') return;
  const hr2 = advanceTimerPhase(hf2.nextMode);
  assert.equal(hr2.action, 'next_phase');
  if (hr2.action !== 'next_phase') return;
  assert.equal(phaseDurationSeconds(hr2.nextMode), 900);
  assert.equal(timerPhaseLabel(hr2.nextMode), '긴 휴식');
});

test('defaultTimerFor startRound and rotationTimerFor startSlot resume at the exact remaining round/subject', () => {
  const resumedSingle = defaultTimerFor({ pomodoro: { focus: 25, rest: 5, rounds: 4 } }, { startRound: 3 });
  assert.equal(resumedSingle?.kind, 'pomodoro');
  if (resumedSingle?.kind !== 'pomodoro') return;
  assert.equal(resumedSingle.round, 3);
  assert.equal(resumedSingle.rounds, 4);
  assert.equal(timerPhaseLabel(resumedSingle), '집중 3/4');

  // Resuming rotation group at slot 3 (out of 2 subjects × 3 cycles = 6 slots):
  // slot 3 = index 1 (일본어), cycle 2 -> only 3 slots remain before complete_step!
  const resumedRotation = rotationTimerFor({
    items: [{ name: '영어' }, { name: '일본어' }],
    focus: 25,
    rest: 0,
    repeatMode: 'cycles',
    cycles: 3,
    startSlot: 3,
  })!;
  assert.equal(resumedRotation.kind, 'pomodoro');
  if (resumedRotation.kind !== 'pomodoro') return;
  assert.equal(resumedRotation.subjectIndex, 1);
  assert.equal(resumedRotation.cycle, 2);
  assert.equal(timerPhaseLabel(resumedRotation), '2/3바퀴 · 2/2');

  // Remaining 3 focus slots: slot 3 (일본어) -> slot 4 (영어) -> slot 5 (일본어) -> complete_step
  const step1 = advanceTimerPhase(resumedRotation);
  assert.equal(step1.action, 'next_phase');
  if (step1.action !== 'next_phase') return;
  const step2 = advanceTimerPhase(step1.nextMode);
  assert.equal(step2.action, 'next_phase');
  if (step2.action !== 'next_phase') return;
  const step3 = advanceTimerPhase(step2.nextMode);
  assert.equal(step3.action, 'complete_step');
});


test('the next timer starts by itself only while the routine is going', () => {
  assert.equal(keepsGoing({ hasTimer: true, running: true, going: false }), true);
  // Paused, reset or not started yet: the next one waits too, whatever happened before.
  assert.equal(keepsGoing({ hasTimer: true, running: false, going: true }), false);
  // A step without a length of its own passes on what the step before it did.
  assert.equal(keepsGoing({ hasTimer: false, running: false, going: true }), true);
  assert.equal(keepsGoing({ hasTimer: false, running: false, going: false }), false);
});
