import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addDuration, durationChips, minutesLabel, normalizeDurations, normalizePomodoro, parseDurationInput, pomodoroLabel, removeDuration,
} from './durations.ts';

test('the saved list stays sorted, without repeats, without 25 and within 1 minute to 8 hours', () => {
  assert.deepEqual(normalizeDurations([45, 10, 45, 25, 0, 481, 7.5, '30', 90]), [10, 45, 90]);
  assert.deepEqual(normalizeDurations('nonsense'), []);
  assert.deepEqual(addDuration([10, 90], 45), [10, 45, 90]);
  assert.deepEqual(addDuration([10, 45], 45), [10, 45]);
  assert.deepEqual(addDuration([10], 25), [10]);
  assert.deepEqual(removeDuration([10, 45, 90], 45), [10, 90]);
  assert.deepEqual(removeDuration([10], 99), [10]);
});

test('typed lengths read as minutes, hours and minutes included', () => {
  assert.equal(parseDurationInput('90'), 90);
  assert.equal(parseDurationInput(' 45 '), 45);
  assert.equal(parseDurationInput('1:30'), 90);
  assert.equal(parseDurationInput('1시간 30분'), 90);
  assert.equal(parseDurationInput('2시간'), 120);
  assert.equal(parseDurationInput('1h30m'), 90);
  assert.equal(parseDurationInput('40분'), 40);
  assert.equal(parseDurationInput('0'), null);
  assert.equal(parseDurationInput('481'), null);
  assert.equal(parseDurationInput('9시간'), null);
  assert.equal(parseDurationInput('abc'), null);
  assert.equal(parseDurationInput(''), null);
});

test('lengths read naturally', () => {
  assert.equal(minutesLabel(25), '25분');
  assert.equal(minutesLabel(60), '1시간');
  assert.equal(minutesLabel(90), '1시간 30분');
});

test('the chips: 25, the saved ones (removable), and the habit\'s own length even when it is in neither', () => {
  assert.deepEqual(durationChips([45, 90], undefined), [
    { minutes: 25, removable: false }, { minutes: 45, removable: true }, { minutes: 90, removable: true },
  ]);
  // A habit on an older built-in length keeps it, shown in its place and not removable.
  assert.deepEqual(durationChips([45], 10), [
    { minutes: 10, removable: false }, { minutes: 25, removable: false }, { minutes: 45, removable: true },
  ]);
  // A length taken off the list stays on the habit that uses it.
  assert.deepEqual(durationChips([], 45), [{ minutes: 25, removable: false }, { minutes: 45, removable: false }]);
  assert.deepEqual(durationChips([45], 45).length, 2);
});

test('a stored 뽀모도로 is read defensively', () => {
  assert.deepEqual(normalizePomodoro({ focus: 25, rest: 5 }), { focus: 25, rest: 5 });
  assert.deepEqual(normalizePomodoro({ focus: 50, rest: 10, rounds: 4 }), { focus: 50, rest: 10, rounds: 4 });
  assert.deepEqual(normalizePomodoro({ focus: 50, rest: 10, rounds: 0 }), { focus: 50, rest: 10 });
  assert.equal(normalizePomodoro({ focus: 0, rest: 5 }), null);
  assert.equal(normalizePomodoro('25/5'), null);
  assert.equal(pomodoroLabel({ focus: 25, rest: 5 }), '25분 집중 · 5분 휴식');
  assert.equal(pomodoroLabel({ focus: 50, rest: 10, rounds: 2 }), '50분 집중 · 10분 휴식 · 2회');
});
