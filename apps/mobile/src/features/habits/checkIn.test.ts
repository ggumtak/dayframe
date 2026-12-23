import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkInLabel, checkInMessage, doneCount, habitDateLabel, nextCheckIn, routineCompletion } from './checkIn.ts';

test('a tap counts a daily habit up to its goal, then clears the day; a weekly habit ticks once a day', () => {
  const water = { cadence: 'daily' as const, target_count: 3 };
  assert.deepEqual(nextCheckIn(water, 0, 0), { status: 'completed', count: 1, reaches: false });
  assert.deepEqual(nextCheckIn(water, 2, 2), { status: 'completed', count: 3, reaches: true });
  assert.deepEqual(nextCheckIn(water, 3, 3), { status: null, count: 0, reaches: false });
  const run = { cadence: 'weekly' as const, target_count: 3 };
  assert.deepEqual(nextCheckIn(run, 0, 2), { status: 'completed', count: 1, reaches: true });
  assert.deepEqual(nextCheckIn(run, 1, 3), { status: null, count: 0, reaches: false });
});

test('routine completion names the exact daily total it writes and weekly stays one per day', () => {
  const water = { cadence: 'daily' as const, target_count: 8 };
  assert.deepEqual(routineCompletion(water, 5, false), { count: 8, label: '8회까지 채우고 다음' });
  assert.deepEqual(routineCompletion(water, 7, true), { count: 8, label: '8회까지 채우기' });
  assert.deepEqual(nextCheckIn(water, 5, 5).count, 6);
  assert.deepEqual(routineCompletion({ cadence: 'weekly', target_count: 3 }, 0, false), { count: 1, label: '완료하고 다음' });
  assert.deepEqual(routineCompletion({ ...water, target_count: 1 }, 0, true), { count: 1, label: '완료하기' });
});

test('marking a selection done never takes check-ins away', () => {
  const water = { cadence: 'daily' as const, target_count: 8 };
  assert.deepEqual([0, 3, 8, 10].map(count => doneCount(water, count)), [8, 8, 8, 10]);
  assert.deepEqual([0, 1].map(count => doneCount({ cadence: 'weekly', target_count: 3 }, count)), [1, 1]);
});

test('first weekly goal, extra check-in and undo each keep their meaning', () => {
  const gym = { name: '헬스', cadence: 'weekly' as const, target_count: 3 };
  const third = nextCheckIn(gym, 0, 2);
  const fourth = nextCheckIn(gym, 0, 3);
  const clear = nextCheckIn(gym, 1, 4);
  assert.equal(third.reaches, true);
  assert.equal(fourth.reaches, false);
  assert.equal(checkInMessage(gym, 1, 1), '‘헬스’ 이번 주 2/3회 기록했습니다.');
  assert.equal(checkInMessage(gym, 2, third.count), '‘헬스’ 주간 목표 달성 · 3/3회');
  assert.equal(checkInMessage(gym, 3, fourth.count), '‘헬스’ 목표 달성 후 추가 기록 · 이번 주 4회');
  assert.equal(checkInMessage(gym, 4, clear.count), '‘헬스’ 오늘 기록을 취소했습니다.');
  assert.equal(checkInLabel(gym, false, true), '헬스 기록, 주간 목표 달성');
  assert.equal(checkInLabel(gym, true, true), '헬스 기록 취소, 주간 목표 달성');
  assert.equal(checkInLabel(gym, false), '헬스 기록');
});

test('daily goals still report partial progress, completion and count adjustment', () => {
  const water = { name: '물', cadence: 'daily' as const, target_count: 3 };
  assert.equal(checkInMessage(water, 1, 2), '‘물’ 2/3회 기록했습니다.');
  assert.equal(checkInMessage(water, 2, 3), '‘물’ 오늘 목표(3회)를 달성했습니다!');
  assert.equal(checkInLabel(water, true), '물 기록 조절');
});

test('past-date habit adjustments use the actual date label instead of hardcoded 오늘', () => {
  assert.equal(habitDateLabel('2026-12-04', '2026-12-04'), '오늘');
  assert.equal(habitDateLabel('2026-12-03', '2026-12-04'), '어제');
  assert.equal(habitDateLabel('2026-12-01', '2026-12-04'), '12월 1일');
  assert.equal(habitDateLabel('2025-12-31', '2026-01-02'), '2025년 12월 31일');

  const water = { name: '물', cadence: 'daily' as const, target_count: 3 };
  assert.equal(checkInMessage(water, 1, 2, '어제'), '‘물’ 어제 2/3회 기록했습니다.');
  assert.equal(checkInMessage(water, 2, 3, '12월 1일'), '‘물’ 12월 1일 목표(3회)를 달성했습니다!');
  assert.equal(checkInMessage(water, 3, 0, '어제'), '‘물’ 어제 기록을 취소했습니다.');
});
