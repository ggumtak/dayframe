import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WAKE } from '../habits/chain.ts';
import {
  allOpenRunSteps, BREAK_STEP_PREFIX, expandRotationSteps, followingCounts, IDLE_RUN, isBreakStepId,
  isLongBreakStepId, LONG_BREAK_STEP_PREFIX, MAX_ROTATION_FOCUS_STEPS, parseDone, parseRunState,
  routineBarChoices, runClockSeconds, runPhaseLabel, runSteps, stepLabel, stepLengthLabel, WAKE_ANCHOR,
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

test('expandRotationSteps interleaves focus and break steps for cycles, loop, rest=0, and per-subject overrides', () => {
  assert.equal(BREAK_STEP_PREFIX, '__break__:');
  assert.equal(isBreakStepId('__break__:0'), true);
  assert.equal(isBreakStepId('habit-1'), false);
  assert.deepEqual(expandRotationSteps([{ name: '단독' }], { focus: 25, rest: 5, repeatMode: 'loop', fallbackHabitId: 'h' }), []);

  // Finite cycles with rest > 0: no trailing break after the very last focus slot.
  const twoCycles = expandRotationSteps(
    [
      { name: '일본어 공부', habitId: 'jp', app: 'com.anki' },
      { name: '독서', habitId: 'read', minutes: 30 },
    ],
    { focus: 25, rest: 5, repeatMode: 'cycles', cycles: 2, fallbackHabitId: 'fallback', fallbackApp: 'com.fallback' },
  );
  assert.deepEqual(twoCycles, [
    { id: 'jp', name: '일본어 공부', app: 'com.anki', seconds: 0, focus: 1500, rest: 0, rounds: 1 },
    { id: '__break__:0', name: '휴식', app: '', seconds: 300 },
    { id: 'read', name: '독서', app: '', seconds: 0, focus: 1800, rest: 0, rounds: 1 },
    { id: '__break__:1', name: '휴식', app: '', seconds: 300 },
    { id: 'jp', name: '일본어 공부 (2바퀴)', app: 'com.anki', seconds: 0, focus: 1500, rest: 0, rounds: 1 },
    { id: '__break__:2', name: '휴식', app: '', seconds: 300 },
    { id: 'read', name: '독서 (2바퀴)', app: '', seconds: 0, focus: 1800, rest: 0, rounds: 1 },
  ]);

  // Zero rest emits focus steps only.
  const noRest = expandRotationSteps(
    [{ name: 'A' }, { name: 'B' }],
    { focus: 20, rest: 0, repeatMode: 'cycles', cycles: 1, fallbackHabitId: 'h1', fallbackApp: 'com.study' },
  );
  assert.deepEqual(noRest, [
    { id: 'h1', name: 'A', app: 'com.study', seconds: 0, focus: 1200, rest: 0, rounds: 1 },
    { id: 'h1', name: 'B', app: 'com.study', seconds: 0, focus: 1200, rest: 0, rounds: 1 },
  ]);

  // Loop mode pre-expands MAX_ROTATION_FOCUS_STEPS focus slots with interleaved breaks (no trailing break).
  const looped = expandRotationSteps(
    [{ name: '일본어' }, { name: '독서' }],
    { focus: 25, rest: 5, repeatMode: 'loop', fallbackHabitId: 'study' },
  );
  const focusSteps = looped.filter((step) => !isBreakStepId(step.id));
  const breakSteps = looped.filter((step) => isBreakStepId(step.id));
  assert.equal(focusSteps.length, MAX_ROTATION_FOCUS_STEPS);
  assert.equal(breakSteps.length, MAX_ROTATION_FOCUS_STEPS - 1);
  assert.equal(isBreakStepId(looped[looped.length - 1].id), false);
  assert.equal(focusSteps[focusSteps.length - 1].name, '독서 (8바퀴)');
});

test('multi-subject pomodoro habits expand in runSteps/allOpenRunSteps and never inflate wakeOpen with break steps', () => {
  const habits = [
    {
      id: 'study',
      name: '오전 공부',
      after: WAKE_ANCHOR,
      app: 'com.study',
      pomodoro: {
        focus: 25,
        rest: 5,
        rounds: 1,
        subjects: [{ name: '일본어', app: 'com.anki' }, { name: '독서' }],
      },
      open: true,
    },
    { id: 'stretch', name: '스트레칭', after: 'study', minutes: 5, open: true },
  ];

  // When any subject configures its own app, subjects without an app stay app-free instead of inheriting stale fallbackApp.
  const chained = runSteps('study', habits);
  assert.deepEqual(chained, [
    { id: 'study', name: '일본어', app: 'com.anki', seconds: 0, focus: 1500, rest: 0, rounds: 1 },
    { id: '__break__:0', name: '휴식', app: '', seconds: 300 },
    { id: 'study', name: '독서', app: '', seconds: 0, focus: 1500, rest: 0, rounds: 1 },
    { id: 'stretch', name: '스트레칭', app: '', seconds: 300 },
  ]);
  assert.deepEqual(allOpenRunSteps(habits), chained);

  // Two subjects with distinct apps keep both apps across cycles.
  const dualApps = expandRotationSteps(
    [{ name: '안키', app: 'com.anki' }, { name: '독서', app: 'com.ridi' }],
    { focus: 25, rest: 5, repeatMode: 'cycles', cycles: 2, fallbackHabitId: 'study' },
  );
  assert.deepEqual(
    dualApps.filter((step) => !isBreakStepId(step.id)).map((step) => [step.name, step.app]),
    [
      ['안키', 'com.anki'],
      ['독서', 'com.ridi'],
      ['안키 (2바퀴)', 'com.anki'],
      ['독서 (2바퀴)', 'com.ridi'],
    ],
  );

  // Break steps must not be counted as wake habits!
  const choices = routineBarChoices(habits, { appRuns: true });
  assert.equal(choices.wakeOpen, 2);
});

test('expandRotationSteps inserts automatic long breaks by cumulative focus-time budget (25x4, 50x2, and mixed)', () => {
  assert.equal(LONG_BREAK_STEP_PREFIX, '__break__:long:');
  assert.equal(isLongBreakStepId('__break__:long:3'), true);
  assert.equal(isBreakStepId('__break__:long:3'), true);
  assert.equal(isLongBreakStepId('__break__:3'), false);

  const rule = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4 };

  // Classic 25분 × 4 (100분 threshold): long breaks after focus slots 4, 8, 12; short breaks elsewhere; no trailing break.
  const classic = expandRotationSteps(
    [{ name: '일본어' }, { name: '독서' }],
    { focus: 25, rest: 5, repeatMode: 'loop', fallbackHabitId: 'study', longBreak: rule },
  );
  const classicBreaks = classic.filter((step) => isBreakStepId(step.id));
  assert.equal(classicBreaks.length, MAX_ROTATION_FOCUS_STEPS - 1);
  assert.equal(isBreakStepId(classic[classic.length - 1].id), false);
  const longIndices = classicBreaks
    .map((step, idx) => (isLongBreakStepId(step.id) ? idx + 1 : -1))
    .filter((slot) => slot > 0);
  assert.deepEqual(longIndices, [4, 8, 12]);
  for (const step of classicBreaks) {
    if (isLongBreakStepId(step.id)) {
      assert.equal(step.name, '긴 휴식');
      assert.equal(step.seconds, 900);
    } else {
      assert.equal(step.name, '휴식');
      assert.equal(step.seconds, 300);
    }
  }

  // Heavy 50분 × 2 (50 + 50 = 100 >= 100): long break right after 2nd focus slot, no trailing break after 4th.
  const heavy = expandRotationSteps(
    [{ name: '알고리즘' }, { name: '시스템 설계' }],
    { focus: 50, rest: 10, repeatMode: 'cycles', cycles: 2, fallbackHabitId: 'deep', longBreak: rule },
  );
  assert.deepEqual(
    heavy.map((step) => ({ id: step.id, name: step.name, seconds: step.seconds, focus: step.focus })),
    [
      { id: 'deep', name: '알고리즘', seconds: 0, focus: 3000 },
      { id: '__break__:0', name: '휴식', seconds: 600, focus: undefined },
      { id: 'deep', name: '시스템 설계', seconds: 0, focus: 3000 },
      { id: '__break__:long:1', name: '긴 휴식', seconds: 900, focus: undefined },
      { id: 'deep', name: '알고리즘 (2바퀴)', seconds: 0, focus: 3000 },
      { id: '__break__:2', name: '휴식', seconds: 600, focus: undefined },
      { id: 'deep', name: '시스템 설계 (2바퀴)', seconds: 0, focus: 3000 },
    ],
  );

  // Irregular per-subject durations (25분 + 50분 + 25분 = 100분 -> long break right after 3rd slot).
  const irregular = expandRotationSteps(
    [
      { name: '영어', minutes: 25 },
      { name: '코딩', minutes: 50 },
      { name: '복습', minutes: 25 },
      { name: '독서', minutes: 25 },
    ],
    { focus: 25, rest: 5, repeatMode: 'cycles', cycles: 1, fallbackHabitId: 'mix', longBreak: rule },
  );
  assert.deepEqual(
    irregular.filter((step) => isBreakStepId(step.id)).map((step) => ({ name: step.name, seconds: step.seconds, long: isLongBreakStepId(step.id) })),
    [
      { name: '휴식', seconds: 300, long: false },
      { name: '휴식', seconds: 300, long: false },
      { name: '긴 휴식', seconds: 900, long: true },
    ],
  );
});

test('allOpenRunSteps respects cumulative focus-time budget across mixed timed, micro, and Pomodoro habits', () => {
  const rule = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4 };

  // Irregular schedule: 25분 + 직접 완료(0) + 50분 + 5분 micro + 25분 (=100분!) + 독서 25분.
  // Untimed and <10min steps neither add to the budget nor trigger breaks; long break lands right at 100분.
  const irregularHabits = [
    { id: 'en', name: '영어', minutes: 25, open: true },
    { id: 'water', name: '물 마시기', open: true },
    { id: 'code', name: '알고리즘', minutes: 50, open: true },
    { id: 'stretch', name: '스트레칭', minutes: 5, open: true },
    { id: 'jp', name: '일본어', minutes: 25, open: true },
    { id: 'read', name: '독서', minutes: 25, open: true },
  ];
  // Omitting longBreak or passing invalid rule preserves exact original output.
  assert.equal(allOpenRunSteps(irregularHabits).some((step) => isBreakStepId(step.id)), false);
  assert.deepEqual(
    allOpenRunSteps(irregularHabits, { longBreak: { longBreakMinutes: 15, roundsBeforeLongBreak: 0 } }),
    allOpenRunSteps(irregularHabits),
  );

  const plannedIrregular = allOpenRunSteps(irregularHabits, { longBreak: rule });
  assert.deepEqual(
    plannedIrregular.map((step) => ({ id: step.id, name: step.name, seconds: step.seconds })),
    [
      { id: 'en', name: '영어', seconds: 1500 },
      { id: 'water', name: '물 마시기', seconds: 0 },
      { id: 'code', name: '알고리즘', seconds: 3000 },
      { id: 'stretch', name: '스트레칭', seconds: 300 },
      { id: 'jp', name: '일본어', seconds: 1500 },
      { id: '__break__:long:all-4', name: '긴 휴식', seconds: 900 },
      { id: 'read', name: '독서', seconds: 1500 },
    ],
  );

  // Mixed finite single-subject Pomodoro (25/5 × 2 = 50m) + multi-subject Pomodoro (25/5 × 2 = 50m) + trailing timed habit:
  // short breaks inside each pomodoro, then a 15m long break at cumulative 100m before the next habit (no trailing break).
  const mixedPomodoroHabits = [
    { id: 'write', name: '글쓰기', app: 'com.notes', pomodoro: { focus: 25, rest: 5, rounds: 2 }, open: true },
    {
      id: 'study',
      name: '오전 공부',
      app: 'com.study',
      pomodoro: { focus: 25, rest: 5, rounds: 1, subjects: [{ name: '일본어', app: 'com.anki' }, { name: '독서' }] },
      open: true,
    },
    { id: 'review', name: '복습', minutes: 25, open: true },
    { id: 'endless', name: '자유 집중', pomodoro: { focus: 25, rest: 5 }, open: true },
  ];
  const plannedMixed = allOpenRunSteps(mixedPomodoroHabits, { longBreak: rule });
  assert.deepEqual(
    plannedMixed.map((step) => ({ id: step.id, name: step.name, seconds: step.seconds, focus: step.focus, rounds: step.rounds })),
    [
      { id: 'write', name: '글쓰기 (1/2)', seconds: 0, focus: 1500, rounds: 1 },
      { id: '__break__:all-0-0', name: '휴식', seconds: 300, focus: undefined, rounds: undefined },
      { id: 'write', name: '글쓰기 (2/2)', seconds: 0, focus: 1500, rounds: 1 },
      { id: 'study', name: '일본어', seconds: 0, focus: 1500, rounds: 1 },
      { id: '__break__:all-1-0', name: '휴식', seconds: 300, focus: undefined, rounds: undefined },
      { id: 'study', name: '독서', seconds: 0, focus: 1500, rounds: 1 },
      { id: '__break__:long:all-1-1', name: '긴 휴식', seconds: 900, focus: undefined, rounds: undefined },
      { id: 'review', name: '복습', seconds: 1500, focus: undefined, rounds: undefined },
      { id: 'endless', name: '자유 집중', seconds: 0, focus: 1500, rounds: 0 },
    ],
  );

  // Reaching 100m on the very last open habit must NOT emit a trailing long break.
  const exactEnd = allOpenRunSteps(
    [
      { id: 'a', name: '딥워크 1', minutes: 50, open: true },
      { id: 'b', name: '딥워크 2', minutes: 50, open: true },
    ],
    { longBreak: rule },
  );
  assert.equal(exactEnd.some((step) => isBreakStepId(step.id)), false);
});

test('expandRotationSteps startSlot and runSteps completedSetsByHabit resume only the remaining Pomodoro sets', () => {
  const resumedRotation = expandRotationSteps(
    [
      { name: '영어', habitId: 'en' },
      { name: '일본어', habitId: 'jp' },
    ],
    { focus: 25, rest: 5, repeatMode: 'cycles', cycles: 3, fallbackHabitId: '', startSlot: 2 },
  );
  // 2 of 6 slots already done (cycle 1 complete) -> resumes with 영어 (2바퀴) .. 일본어 (3바퀴) (4 focus slots + 3 breaks)
  assert.deepEqual(
    resumedRotation.map((step) => ({ id: step.id, name: step.name })),
    [
      { id: 'en', name: '영어 (2바퀴)' },
      { id: '__break__:2', name: '휴식' },
      { id: 'jp', name: '일본어 (2바퀴)' },
      { id: '__break__:3', name: '휴식' },
      { id: 'en', name: '영어 (3바퀴)' },
      { id: '__break__:4', name: '휴식' },
      { id: 'jp', name: '일본어 (3바퀴)' },
    ],
  );

  // Starting on odd slot (1 of 6 done -> 영어 1 done, 일본어 1 next) preserves alternation order!
  const oddResume = expandRotationSteps(
    [{ name: '영어' }, { name: '일본어' }],
    { focus: 25, rest: 5, repeatMode: 'cycles', cycles: 2, fallbackHabitId: '', startSlot: 1, syntheticIdPrefix: '__slot__:g1:' },
  );
  assert.deepEqual(
    oddResume.filter((step) => !isBreakStepId(step.id)).map((step) => ({ id: step.id, name: step.name })),
    [
      { id: '__slot__:g1:1', name: '일본어' },
      { id: '__slot__:g1:2', name: '영어 (2바퀴)' },
      { id: '__slot__:g1:3', name: '일본어 (2바퀴)' },
    ],
  );

  // Single-subject finite Pomodoro habit with 1 of 3 sets done today -> runs only (2/3) and (3/3)
  const rule = { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4 };
  const habits = [
    { id: 'eng', name: '영어 공부', pomodoro: { focus: 25, rest: 5, rounds: 3 }, open: true },
    { id: 'done', name: '완료된 루틴', minutes: 10, open: false },
  ];
  const remainingSingle = runSteps('eng', habits, {
    longBreak: rule,
    completedSetsByHabit: new Map([['eng', 1]]),
  });
  assert.deepEqual(
    remainingSingle.map((step) => ({ id: step.id, name: step.name })),
    [
      { id: 'eng', name: '영어 공부 (2/3)' },
      { id: '__break__:all-0-1', name: '휴식' },
      { id: 'eng', name: '영어 공부 (3/3)' },
    ],
  );

  // Without longBreak rule, rounds shrinks to remaining count (3 - 1 = 2)
  const remainingCompact = runSteps('eng', habits, { completedSetsByHabit: new Map([['eng', 1]]) });
  assert.equal(remainingCompact[0]?.rounds, 2);

  // includeStartIfDone allows explicitly starting a habit even if already checked off today
  assert.equal(runSteps('done', habits).length, 0);
  assert.deepEqual(
    runSteps('done', habits, { includeStartIfDone: true }).map((step) => step.id),
    ['done'],
  );

  // singleOnly starts only the requested habit (preserving its linked app & timer/Pomodoro) without chaining into followers
  const chain = [
    { id: 'first', name: '명상', app: 'com.calm.app', minutes: 10, open: true },
    { id: 'second', name: '영어', after: 'first', app: 'com.duolingo', minutes: 25, open: true },
  ];
  assert.deepEqual(runSteps('first', chain).map((step) => ({ id: step.id, app: step.app })), [
    { id: 'first', app: 'com.calm.app' },
    { id: 'second', app: 'com.duolingo' },
  ]);
  assert.deepEqual(runSteps('first', chain, { singleOnly: true }), [
    { id: 'first', name: '명상', app: 'com.calm.app', seconds: 600 },
  ]);
});

