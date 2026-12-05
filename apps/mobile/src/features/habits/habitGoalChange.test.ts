import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PomodoroRotationGroup } from '../routineRun/rotationsModel.ts';
import type { TaskLink } from '../tasks/taskChain.ts';
import { WAKE } from './chain.ts';
import {
  clampTargetForCadence,
  remapHabitMetaForMigration,
  remapRotationsForMigration,
  remapTaskLinksForMigration,
  replaceIdInList,
} from './habitGoalChangeModel.ts';
import type { HabitMeta } from './habitMeta.ts';

test('replaceIdInList replaces oldId in place without mutating input', () => {
  const original = ['h1', 'old', 'h2', 'h3'];
  assert.deepEqual(replaceIdInList(original, 'old', 'new'), ['h1', 'new', 'h2', 'h3']);
  assert.deepEqual(original, ['h1', 'old', 'h2', 'h3']);

  assert.deepEqual(
    replaceIdInList(['task-1', 'habit:old', 'task-2'], 'habit:old', 'habit:new'),
    ['task-1', 'habit:new', 'task-2'],
  );
  assert.deepEqual(replaceIdInList(['h1', 'h2'], 'missing', 'new'), ['h1', 'h2']);
  assert.deepEqual(replaceIdInList([], 'old', 'new'), []);
});

test('replaceIdInList deduplicates when newId already exists or oldId is repeated', () => {
  assert.deepEqual(replaceIdInList(['h1', 'old', 'h2', 'new', 'h3'], 'old', 'new'), ['h1', 'new', 'h2', 'h3']);
  assert.deepEqual(replaceIdInList(['h1', 'new', 'h2', 'old', 'h3'], 'old', 'new'), ['h1', 'new', 'h2', 'h3']);
  assert.deepEqual(replaceIdInList(['old', 'h1', 'old'], 'old', 'new'), ['new', 'h1']);
  assert.deepEqual(replaceIdInList(['h1', 'same', 'h2'], 'same', 'same'), ['h1', 'same', 'h2']);
});

test('remapHabitMetaForMigration moves old meta, re-points followers, and remaps pomodoro subjects', () => {
  const metaMap: Record<string, HabitMeta> = {
    parent: { timeOfDay: 'morning', emoji: '☀️' },
    old: {
      timeOfDay: 'morning',
      after: 'parent',
      days: 'work',
      weekdays: [1, 3, 5],
      app: 'com.example.reader',
      appLabel: '리더',
      minutes: 25,
      emoji: '📚',
      color: 'blue',
      quote: '꾸준히 읽기',
      pomodoro: {
        focus: 25,
        rest: 5,
        rounds: 2,
        subjects: [
          { name: '독서', habitId: 'old', minutes: 20 },
          { name: '자유 주제' },
        ],
      },
    },
    follower1: { after: 'old', timeOfDay: 'morning', emoji: '✍️' },
    follower2: {
      after: 'old',
      timeOfDay: 'morning',
      pomodoro: {
        focus: 30,
        rest: 5,
        subjects: [
          { name: '독서', habitId: 'old', app: 'com.example.reader', appLabel: '리더' },
          { name: '영어', habitId: 'other' },
        ],
      },
    },
    pomodoroOnly: {
      timeOfDay: 'evening',
      after: WAKE,
      pomodoro: {
        focus: 25,
        rest: 5,
        subjects: [
          { name: '복습', habitId: 'old' },
          { name: '코딩', habitId: 'other' },
        ],
      },
    },
    unrelated: { timeOfDay: 'afternoon', after: 'parent' },
  };

  const remapped = remapHabitMetaForMigration(metaMap, 'old', 'new');

  assert.equal('old' in remapped, false);
  assert.deepEqual(remapped.new, {
    timeOfDay: 'morning',
    after: 'parent',
    days: 'work',
    weekdays: [1, 3, 5],
    app: 'com.example.reader',
    appLabel: '리더',
    minutes: 25,
    emoji: '📚',
    color: 'blue',
    quote: '꾸준히 읽기',
    pomodoro: {
      focus: 25,
      rest: 5,
      rounds: 2,
      subjects: [
        { name: '독서', habitId: 'new', minutes: 20 },
        { name: '자유 주제' },
      ],
    },
  });
  assert.deepEqual(remapped.follower1, { after: 'new', timeOfDay: 'morning', emoji: '✍️' });
  assert.deepEqual(remapped.follower2, {
    after: 'new',
    timeOfDay: 'morning',
    pomodoro: {
      focus: 30,
      rest: 5,
      subjects: [
        { name: '독서', habitId: 'new', app: 'com.example.reader', appLabel: '리더' },
        { name: '영어', habitId: 'other' },
      ],
    },
  });
  assert.deepEqual(remapped.pomodoroOnly, {
    timeOfDay: 'evening',
    after: WAKE,
    pomodoro: {
      focus: 25,
      rest: 5,
      subjects: [
        { name: '복습', habitId: 'new' },
        { name: '코딩', habitId: 'other' },
      ],
    },
  });
  assert.deepEqual(remapped.unrelated, { timeOfDay: 'afternoon', after: 'parent' });
  assert.deepEqual(remapped.parent, { timeOfDay: 'morning', emoji: '☀️' });

  // Original input must remain completely unmutated.
  assert.equal(metaMap.follower1.after, 'old');
  assert.equal(metaMap.old.pomodoro?.subjects?.[0].habitId, 'old');
  assert.equal(metaMap.pomodoroOnly.pomodoro?.subjects?.[0].habitId, 'old');
});

test('remapHabitMetaForMigration handles absent old meta, corrupt self-loops, and same-id no-op', () => {
  const withoutOld: Record<string, HabitMeta> = {
    follower: { after: 'old', timeOfDay: 'anytime' },
  };
  const remapped = remapHabitMetaForMigration(withoutOld, 'old', 'new');
  assert.equal('new' in remapped, false);
  assert.deepEqual(remapped.follower, { after: 'new', timeOfDay: 'anytime' });

  const selfLoop: Record<string, HabitMeta> = {
    old: { after: 'old', emoji: '🔁' },
  };
  assert.deepEqual(remapHabitMetaForMigration(selfLoop, 'old', 'new'), {
    new: { emoji: '🔁' },
  });

  const unchanged = remapHabitMetaForMigration(withoutOld, 'old', 'old');
  assert.deepEqual(unchanged, withoutOld);
});

test('remapTaskLinksForMigration re-points habit links only and preserves task links', () => {
  const links: Record<string, TaskLink> = {
    taskA: { kind: 'habit', id: 'old' },
    taskB: { kind: 'habit', id: 'other-habit' },
    taskC: { kind: 'task', id: 'old' },
    taskD: { kind: 'task', id: 'taskA' },
  };

  const remapped = remapTaskLinksForMigration(links, 'old', 'new');
  assert.deepEqual(remapped, {
    taskA: { kind: 'habit', id: 'new' },
    taskB: { kind: 'habit', id: 'other-habit' },
    taskC: { kind: 'task', id: 'old' },
    taskD: { kind: 'task', id: 'taskA' },
  });
  assert.equal(links.taskA.id, 'old');
  assert.deepEqual(remapTaskLinksForMigration({}, 'old', 'new'), {});
});

test('remapRotationsForMigration re-points matching items across groups without mutating untouched groups', () => {
  const untouchedGroup: PomodoroRotationGroup = {
    id: 'g2',
    name: '운동 루틴',
    items: [
      { name: '스트레칭', habitId: 'other-1' },
      { name: '러닝', habitId: 'other-2' },
    ],
    focus: 20,
    rest: 5,
    repeatMode: 'loop',
  };
  const groups: PomodoroRotationGroup[] = [
    {
      id: 'g1',
      name: '공부 순환',
      items: [
        { name: '일본어', habitId: 'old', minutes: 25, app: 'com.anki', appLabel: 'Anki' },
        { name: '자유 메모' },
        { name: '복습', habitId: 'old', minutes: 15 },
      ],
      focus: 25,
      rest: 5,
      repeatMode: 'cycles',
      cycles: 3,
    },
    untouchedGroup,
  ];

  const remapped = remapRotationsForMigration(groups, 'old', 'new');
  assert.deepEqual(remapped[0], {
    id: 'g1',
    name: '공부 순환',
    items: [
      { name: '일본어', habitId: 'new', minutes: 25, app: 'com.anki', appLabel: 'Anki' },
      { name: '자유 메모' },
      { name: '복습', habitId: 'new', minutes: 15 },
    ],
    focus: 25,
    rest: 5,
    repeatMode: 'cycles',
    cycles: 3,
  });
  assert.equal(remapped[1], untouchedGroup);
  assert.equal(groups[0].items[0].habitId, 'old');
  assert.deepEqual(remapRotationsForMigration([], 'old', 'new'), []);
});

test('clampTargetForCadence clamps weekly targets to 1..7 and daily targets to 1..100', () => {
  assert.equal(clampTargetForCadence('weekly', 0), 1);
  assert.equal(clampTargetForCadence('weekly', -4), 1);
  assert.equal(clampTargetForCadence('weekly', 1), 1);
  assert.equal(clampTargetForCadence('weekly', 5), 5);
  assert.equal(clampTargetForCadence('weekly', 7), 7);
  assert.equal(clampTargetForCadence('weekly', 8), 7);
  assert.equal(clampTargetForCadence('weekly', 50), 7);
  assert.equal(clampTargetForCadence('weekly', Number.NaN), 1);
  assert.equal(clampTargetForCadence('weekly', Number.POSITIVE_INFINITY), 7);
  assert.equal(clampTargetForCadence('weekly', Number.NEGATIVE_INFINITY), 1);

  assert.equal(clampTargetForCadence('daily', 0), 1);
  assert.equal(clampTargetForCadence('daily', -10), 1);
  assert.equal(clampTargetForCadence('daily', 1), 1);
  assert.equal(clampTargetForCadence('daily', 20), 20);
  assert.equal(clampTargetForCadence('daily', 50), 50);
  assert.equal(clampTargetForCadence('daily', 100), 100);
  assert.equal(clampTargetForCadence('daily', 101), 100);
  assert.equal(clampTargetForCadence('daily', 999), 100);
  assert.equal(clampTargetForCadence('daily', 2.4), 2);
  assert.equal(clampTargetForCadence('daily', 2.6), 3);
  assert.equal(clampTargetForCadence('daily', Number.NaN), 1);
  assert.equal(clampTargetForCadence('daily', Number.POSITIVE_INFINITY), 100);
  assert.equal(clampTargetForCadence('daily', Number.NEGATIVE_INFINITY), 1);
});
