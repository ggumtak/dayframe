import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkInLabel, checkInMessage, nextCheckIn } from './checkIn.ts';

test('a tap counts a daily habit up to its goal, then clears the day; a weekly habit ticks once a day', () => {
  const water = { cadence: 'daily' as const, target_count: 3 };
  assert.deepEqual(nextCheckIn(water, 0, 0), { status: 'completed', count: 1, reaches: false });
  assert.deepEqual(nextCheckIn(water, 2, 2), { status: 'completed', count: 3, reaches: true });
  assert.deepEqual(nextCheckIn(water, 3, 3), { status: null, count: 0, reaches: false });
  const run = { cadence: 'weekly' as const, target_count: 3 };
  assert.deepEqual(nextCheckIn(run, 0, 2), { status: 'completed', count: 1, reaches: true });
  assert.deepEqual(nextCheckIn(run, 1, 3), { status: null, count: 0, reaches: false });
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
