import { guardDeadline } from '../focusGuard/deadline.ts';
import { quietDeadline } from '../focusGuard/quietDeadline.ts';
import { chimeTimes } from './chimes.ts';
import { breakBannerSchedule } from './breakPopupModel.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { breakStart, defaultFocusPrefs, eligibleTaskTarget, nextBreak, startableSessions, tapTime } from './model.ts';

test('a start waits only while a first read or cache restore could still reveal a running session', () => {
  const list = [{ id: 'a' }];
  assert.equal(startableSessions({ data: list, fetchStatus: 'fetching' }, true), list);
  assert.equal(startableSessions({ fetchStatus: 'fetching' }, false), undefined);
  assert.equal(startableSessions({ fetchStatus: 'idle' }, true), undefined);
  assert.equal(startableSessions(undefined, true), undefined);
  // Offline cold start with nothing saved: main allowed this start, and nothing can be doubled.
  assert.deepEqual(startableSessions({ fetchStatus: 'paused' }, false), []);
  assert.deepEqual(startableSessions({ fetchStatus: 'idle' }, false), []);
  assert.deepEqual(startableSessions(undefined, false), []);
});

test('the final finite round contributes no rest to guard, quiet, chime or break banners', () => {
  const session = { started_at: new Date(1000).toISOString(), planned_seconds: 60 };
  const mod = { pausedAt: null, pausedMs: 0, extraSeconds: 0 };
  const prefs = { ...defaultFocusPrefs, mode: 'pomodoro' as const };
  assert.ok(nextBreak(prefs, 0));
  const rest = nextBreak(prefs, 0, true);
  assert.equal(guardDeadline(session, prefs.mode, mod, rest, null), 61000);
  assert.equal(quietDeadline(true, true, session, mod, false, rest, null), 61000);
  assert.deepEqual(chimeTimes(session, prefs.mode, mod, rest, null, 0), [{ at: 61000, rising: false }]);
  assert.deepEqual(breakBannerSchedule(session, prefs.mode, mod, rest, null, 0), []);
});

test('a pending switch must recheck the destination before stopping the old focus', () => {
  const tasks = [{ id: 'b', completed_at: null }];
  const focus = new Set(['a', 'b']);
  const eligible = () => eligibleTaskTarget('b', tasks, focus, () => false);
  assert.ok(eligible());
  focus.delete('b');
  assert.equal(eligible(), false);
  focus.add('b');
  tasks.pop();
  assert.equal(eligible(), false);
});

test('a button answered late counts at its tap, never before the session nor in the future', () => {
  assert.equal(tapTime(5_000, 1_000, 9_000), 5_000);
  assert.equal(tapTime(500, 1_000, 9_000), 1_000);
  assert.equal(tapTime(9_500, 1_000, 9_000), 9_000);
  // A button on the screen passes nothing, or its press event.
  assert.equal(tapTime(undefined, 1_000, 9_000), 9_000);
  assert.equal(tapTime({ nativeEvent: {} }, 1_000, 9_000), 9_000);
  assert.equal(tapTime(NaN, 1_000, 9_000), 9_000);
});

test('the break after a late 종료 counts from the tap, or from the end of a set that was over by then', () => {
  assert.equal(breakStart(5_000, 1_000, 60_000, 9_000), 5_000);
  assert.equal(breakStart(500, 1_000, 60_000, 9_000), 1_000);
  assert.equal(breakStart(20_000, 1_000, 60_000, 9_000), 9_000);
  assert.equal(breakStart(5_000, 1_000, 4_000, 9_000), 4_000);
  // On the screen it begins now, whatever the set had left.
  assert.equal(breakStart(undefined, 1_000, 4_000, 9_000), 9_000);
});
