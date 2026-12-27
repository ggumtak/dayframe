import assert from 'node:assert/strict';
import test from 'node:test';

import { BREAK_POPUP_DURATION_MS, breakBannerSchedule, buildBreakPopupContent } from './breakPopupModel.ts';

test('break start builds short and long rest copy with optional minute badge', () => {
  const short = buildBreakPopupContent({ event: 'start', long: false, minutes: 5 });
  assert.equal(short.title, '쉬는 시간 시작');
  assert.equal(short.badge, '5분');
  assert.equal(short.subtitle, '잠시 숨을 고르고 눈을 쉬게 해 주세요.');

  const long = buildBreakPopupContent({ event: 'start', long: true, minutes: 15 });
  assert.equal(long.title, '긴 휴식 시작');
  assert.equal(long.badge, '15분');
  assert.equal(long.subtitle, '잠시 자리에서 일어나 스트레칭해 보세요.');
});

test('break end builds short and long rest end copy and honors custom detail', () => {
  const ended = buildBreakPopupContent({ event: 'end', long: false });
  assert.equal(ended.title, '쉬는 시간 끝');
  assert.equal(ended.badge, null);
  assert.equal(ended.subtitle, '다시 집중을 시작할 시간이에요.');

  const longEnded = buildBreakPopupContent({ event: 'end', long: true, detail: '다음 집중을 시작해요.' });
  assert.equal(longEnded.title, '긴 휴식 끝');
  assert.equal(longEnded.badge, null);
  assert.equal(longEnded.subtitle, '다음 집중을 시작해요.');
});

test('invalid or zero minutes omit the badge cleanly', () => {
  assert.equal(buildBreakPopupContent({ event: 'start', minutes: 0 }).badge, null);
  assert.equal(buildBreakPopupContent({ event: 'start', minutes: Number.NaN }).badge, null);
  assert.ok(BREAK_POPUP_DURATION_MS >= 2000 && BREAK_POPUP_DURATION_MS <= 4000);
});

test('breakBannerSchedule schedules start & end for pomodoro, skips timer/paused/final-round, and schedules end during active break', () => {
  const startedAt = '2026-12-05T00:00:00.000Z';
  const startMs = Date.parse(startedAt);
  const running = { started_at: startedAt, planned_seconds: 1500 };
  const mod = { pausedAt: null, pausedMs: 0, extraSeconds: 0 };

  // Running Pomodoro earning 5m short break -> schedules break start (+25m) and break end (+30m)
  const scheduled = breakBannerSchedule(
    running,
    'pomodoro',
    mod,
    { minutes: 5, seconds: 300, long: false },
    null,
    startMs,
    { autoNextFocus: true },
  );
  assert.equal(scheduled.length, 2);
  assert.equal(scheduled[0].at, startMs + 1500_000);
  assert.equal(scheduled[0].title, '쉬는 시간 시작');
  assert.equal(scheduled[0].badge, '5분');
  assert.equal(scheduled[0].isStart, true);
  assert.equal(scheduled[1].at, startMs + 1800_000);
  assert.equal(scheduled[1].title, '쉬는 시간 끝');
  assert.equal(scheduled[1].isStart, false);

  // Timer, paused, or final finite round -> no break banners
  assert.deepEqual(breakBannerSchedule(running, 'timer', mod, null, null, startMs), []);
  assert.deepEqual(breakBannerSchedule(running, 'pomodoro', { ...mod, pausedAt: startMs + 1000 }, { minutes: 5, seconds: 300, long: false }, null, startMs), []);
  assert.deepEqual(
    breakBannerSchedule(running, 'pomodoro', mod, { minutes: 5, seconds: 300, long: false }, null, startMs, { isFinalFiniteRound: true }),
    [],
  );

  // Active long break -> schedules long break end banner only
  const activeRest = breakBannerSchedule(
    null,
    'pomodoro',
    mod,
    null,
    { endsAt: startMs + 900_000, long: true, autoNextFocus: false },
    startMs,
  );
  assert.equal(activeRest.length, 1);
  assert.equal(activeRest[0].title, '긴 휴식 끝');
  assert.equal(activeRest[0].isStart, false);
});
