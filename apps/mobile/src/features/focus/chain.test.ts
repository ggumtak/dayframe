import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ACCENTS } from '../settings/palettes.ts';
import { type FollowingStep, nextText, roundAfterBreak, stepsAfter } from './chain.ts';
import { buildFocusLivePayload, liveNotificationSyncKey } from './liveNotificationModel.ts';
import { defaultFocusPrefs, nextRoundId, parseFocusRestState } from './model.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const prefs = { ...defaultFocusPrefs, mode: 'pomodoro' as const, focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsBeforeLongBreak: 4, autoNextFocus: true };
const round = { id: ID, seconds: 1500, prefs, done: 0 };
const told = (steps: FollowingStep[]) => steps.map(s => `${s.kind === 'focus' ? 'focus' : s.long ? 'long' : 'short'} ${s.from / 60_000}`);

test('a round goes on through its breaks up to the long one', () => {
  assert.deepEqual(told(stepsAfter(round, 0)), ['short 0', 'focus 5', 'short 30', 'focus 35', 'short 60', 'focus 65', 'long 90']);
  assert.deepEqual(told(stepsAfter({ ...round, done: 3 }, 0)).slice(0, 3), ['long 0', 'focus 15', 'short 40']);
  const ids = stepsAfter(round, 0).flatMap(s => s.kind === 'focus' ? [s.id] : []);
  assert.deepEqual(ids, [nextRoundId(ID), nextRoundId(nextRoundId(ID)), nextRoundId(nextRoundId(nextRoundId(ID)))]);
});

test('a number of sets ends after its last set, without a break, and goes on over a long one', () => {
  assert.deepEqual(told(stepsAfter({ ...round, left: 2 }, 0)), ['short 0', 'focus 5']);
  assert.deepEqual(stepsAfter({ ...round, left: 1 }, 0), []);
  assert.deepEqual(told(stepsAfter({ ...round, done: 3, left: 2 }, 0)), ['long 0', 'focus 15']);
});

test('nobody there: only so many rounds begin', () => {
  const endless = { ...round, prefs: { ...prefs, roundsBeforeLongBreak: 0 } };
  assert.equal(stepsAfter(endless, 0).filter(s => s.kind === 'focus').length, 3);
  assert.equal(stepsAfter(endless, 0).at(-1)?.kind, 'break');
});

test('without 자동 집중, or where the next round is not known, only the break follows', () => {
  assert.deepEqual(told(stepsAfter({ ...round, prefs: { ...prefs, autoNextFocus: false } }, 0)), ['short 0']);
  assert.deepEqual(told(stepsAfter({ ...round, breakOnly: true }, 0)), ['short 0']);
  assert.deepEqual(roundAfterBreak({ ...round, breakOnly: true }, 0), []);
  assert.deepEqual(stepsAfter({ ...round, prefs: { ...prefs, mode: 'timer' } }, 0), []);
});

test('the break a running round leads to is the one the app shows once it is there', () => {
  const START = 1_800_000_000_000, end = START + 1_500_000;
  const common = { activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 }, isRunningStopwatch: false, activeMode: 'pomodoro' as const,
    targetName: '독서, 1장', accentColor: '#5850EC' };
  const running = { id: ID, started_at: new Date(START).toISOString(), planned_seconds: 1500 };
  const following = stepsAfter(round, end);
  const now = buildFocusLivePayload({ ...common, running, rest: null, nowMs: START, following, autoNextFocus: true });
  const rest = buildFocusLivePayload({ ...common, running: null, rest: { endsAt: end + 300_000, seconds: 300, long: false, autoNextFocus: true }, nowMs: end });
  const second = buildFocusLivePayload({ ...common, running: { ...running, id: nextRoundId(ID), started_at: new Date(end + 300_000).toISOString() }, rest: null, nowMs: end + 300_000 });
  assert.ok(now?.next && rest && second);
  assert.deepEqual(now.next.split('\n').slice(0, 2), nextText([rest, second]).split('\n'));
  assert.equal(now.next.split('\n').length, 7);
  assert.notEqual(liveNotificationSyncKey(now), liveNotificationSyncKey({ ...now, next: '' }));
  // The app asleep past the break's end must not take away what Android went on to.
  const over = { endsAt: end + 300_000, seconds: 300, long: false, autoNextFocus: true };
  const late = { ...common, running: null, rest: over, nowMs: end + 400_000 };
  assert.equal(buildFocusLivePayload(late), null);
  assert.equal(buildFocusLivePayload({ ...late, following: following.slice(1) })?.next?.split('\n')[0], nextText([second]));
  const paused = buildFocusLivePayload({ ...common, activeMod: { pausedAt: START + 1, pausedMs: 0, extraSeconds: 0 }, running, rest: null, nowMs: START + 1, following });
  assert.equal(paused?.next, undefined);
});

test('the text and the colours are the ones FocusSteps.kt reads', () => {
  const spec = { phase: 'break' as const, isCountdown: true, targetEpochMs: 400, pausedText: '', title: 'a, b\n%c', badgeText: '휴식 중', subtitle: '5분',
    progress: 0, progressMax: 1000, canExtend: false, accentColor: '#107E77', session: 'rest:400' };
  const folder = '../../../modules/focus-live-notification/android/src/';
  const read = (file: string) => readFileSync(new URL(folder + file, import.meta.url), 'utf8');
  assert.ok(read('test/java/com/ggumtak/dayframe/focuslive/FocusStepsTest.kt').includes('"' + nextText([spec]) + '"'));
  const dark = /DARK_ACCENTS = setOf\((.*)\)/.exec(read('main/java/com/ggumtak/dayframe/focuslive/FocusSteps.kt'))?.[1];
  assert.equal(dark, ACCENTS.map(a => JSON.stringify(a.dark.accent)).join(', '));
});

test('a break over long ago is kept only for a round Android began after it', () => {
  const raw = JSON.stringify({ endsAt: 1000, seconds: 300, long: false, nextSessionId: ID });
  const late = 1000 + 2 * 3_600_000;
  assert.equal(parseFocusRestState(raw, late), null);
  assert.equal(parseFocusRestState(raw, late, () => 0), null);
  assert.equal(parseFocusRestState(raw, late, id => id === ID ? 1000 : 0)?.nextSessionId, ID);
});
