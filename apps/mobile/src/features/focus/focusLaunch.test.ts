import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resolveHabitFocusLaunch, resolveTaskFocusLaunch, targetModeFor } from './focusLaunch.ts';

test('resolveTaskFocusLaunch uses timer mode when task has duration_minutes and inherits mode when unset', () => {
  assert.deepEqual(resolveTaskFocusLaunch({ duration_minutes: 25 }), { mode: 'timer', minutes: 25 });
  assert.deepEqual(resolveTaskFocusLaunch({ duration_minutes: 90 }), { mode: 'timer', minutes: 90 });
  assert.deepEqual(resolveTaskFocusLaunch({ duration_minutes: 600 }), { mode: 'timer', minutes: 479 });
  assert.deepEqual(resolveTaskFocusLaunch({ duration_minutes: null }), { mode: undefined, minutes: null });
  assert.deepEqual(resolveTaskFocusLaunch({ duration_minutes: 0 }), { mode: undefined, minutes: null });
  assert.deepEqual(resolveTaskFocusLaunch(undefined), { mode: undefined, minutes: null });
});

test('resolveHabitFocusLaunch selects timer for plain minutes and pomodoro with remaining sets for pomodoro habits', () => {
  // Plain timed habit -> timer mode
  assert.deepEqual(resolveHabitFocusLaunch({ minutes: 25 }), {
    mode: 'timer',
    minutes: 25,
    shortBreakMinutes: null,
    totalSets: null,
    remainingSets: null,
    resumedFromSets: 0,
    isMultiSubject: false,
  });

  // Unconfigured habit -> inherit user's Focus mode
  assert.deepEqual(resolveHabitFocusLaunch(undefined), {
    mode: undefined,
    minutes: null,
    shortBreakMinutes: null,
    totalSets: null,
    remainingSets: null,
    resumedFromSets: 0,
    isMultiSubject: false,
  });

  // Endless Pomodoro habit -> pomodoro mode without finite cap
  assert.deepEqual(resolveHabitFocusLaunch({ pomodoro: { focus: 25, rest: 5 } }), {
    mode: 'pomodoro',
    minutes: 25,
    shortBreakMinutes: 5,
    totalSets: null,
    remainingSets: null,
    resumedFromSets: 0,
    isMultiSubject: false,
  });

  // Finite Pomodoro habit: 0 completed -> full 3 sets
  assert.deepEqual(resolveHabitFocusLaunch({ pomodoro: { focus: 50, rest: 10, rounds: 3 } }, 0), {
    mode: 'pomodoro',
    minutes: 50,
    shortBreakMinutes: 10,
    totalSets: 3,
    remainingSets: 3,
    resumedFromSets: 0,
    isMultiSubject: false,
  });

  // Finite Pomodoro habit: 1 of 3 sets already done today -> resumes with 2 remaining sets
  assert.deepEqual(resolveHabitFocusLaunch({ pomodoro: { focus: 50, rest: 10, rounds: 3 } }, 1), {
    mode: 'pomodoro',
    minutes: 50,
    shortBreakMinutes: 10,
    totalSets: 3,
    remainingSets: 2,
    resumedFromSets: 1,
    isMultiSubject: false,
  });

  // Finite Pomodoro habit: already finished all 3 sets today -> starts a fresh 3-set cycle
  assert.deepEqual(resolveHabitFocusLaunch({ pomodoro: { focus: 50, rest: 10, rounds: 3 } }, 3), {
    mode: 'pomodoro',
    minutes: 50,
    shortBreakMinutes: 10,
    totalSets: 3,
    remainingSets: 3,
    resumedFromSets: 0,
    isMultiSubject: false,
  });

  // Multi-subject Pomodoro habit: picks the next unfinished subject's custom minutes
  assert.deepEqual(
    resolveHabitFocusLaunch(
      {
        pomodoro: {
          focus: 25,
          rest: 5,
          rounds: 2,
          subjects: [{ name: '영어', minutes: 20 }, { name: '일본어', minutes: 35 }],
        },
      },
      1,
    ),
    {
      mode: 'pomodoro',
      minutes: 35,
      shortBreakMinutes: 5,
      totalSets: 4,
      remainingSets: 3,
      resumedFromSets: 1,
      isMultiSubject: true,
    },
  );
});

test('the mode of a chosen task counts for that task only', () => {
  const chosen = { id: 'a', mode: 'timer', saved: 'pomodoro' } as const;
  assert.equal(targetModeFor(chosen, 'a', 'pomodoro'), 'timer');
  assert.equal(targetModeFor(chosen, 'b', 'pomodoro'), null);
  assert.equal(targetModeFor(chosen, undefined, 'pomodoro'), null);
  // The owner picked another mode since, or it was theirs already.
  assert.equal(targetModeFor(chosen, 'a', 'stopwatch'), null);
  assert.equal(targetModeFor({ ...chosen, saved: 'timer' }, 'a', 'timer'), null);
  assert.equal(targetModeFor(null, 'a', 'pomodoro'), null);
});
