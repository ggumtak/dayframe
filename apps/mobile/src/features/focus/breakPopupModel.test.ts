import assert from 'node:assert/strict';
import test from 'node:test';

import { BREAK_POPUP_DURATION_MS, buildBreakPopupContent } from './breakPopupModel.ts';

test('break start builds short and long rest copy with optional minute badge', () => {
  const short = buildBreakPopupContent({ event: 'start', long: false, minutes: 5 });
  assert.equal(short.title, '쉬는 시간 시작');
  assert.equal(short.badge, '5분');
  assert.equal(short.subtitle, '잠시 숨을 고르고 눈을 쉬어 가세요');

  const long = buildBreakPopupContent({ event: 'start', long: true, minutes: 15 });
  assert.equal(long.title, '긴 휴식 시작');
  assert.equal(long.badge, '15분');
  assert.equal(long.subtitle, '잠시 자리에서 일어나 스트레칭해 보세요');
});

test('break end builds short and long rest end copy and honors custom detail', () => {
  const ended = buildBreakPopupContent({ event: 'end', long: false });
  assert.equal(ended.title, '쉬는 시간 끝');
  assert.equal(ended.badge, null);
  assert.equal(ended.subtitle, '다시 집중을 시작할 시간이에요');

  const longEnded = buildBreakPopupContent({ event: 'end', long: true, detail: '다음 집중을 시작합니다' });
  assert.equal(longEnded.title, '긴 휴식 끝');
  assert.equal(longEnded.badge, null);
  assert.equal(longEnded.subtitle, '다음 집중을 시작합니다');
});

test('invalid or zero minutes omit the badge cleanly', () => {
  assert.equal(buildBreakPopupContent({ event: 'start', minutes: 0 }).badge, null);
  assert.equal(buildBreakPopupContent({ event: 'start', minutes: Number.NaN }).badge, null);
  assert.ok(BREAK_POPUP_DURATION_MS >= 2000 && BREAK_POPUP_DURATION_MS <= 4000);
});
