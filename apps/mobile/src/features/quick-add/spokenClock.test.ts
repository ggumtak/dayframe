import assert from 'node:assert/strict';
import { test } from 'node:test';

import { analyzeTask } from '../../../../../supabase/functions/api/parser.ts';
import { clockInDigits } from './spokenClock.ts';

test('every hour', () => {
  const words = ['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두'];
  words.forEach((word, i) => {
    for (const said of [`${word} 시에`, `${word}시에`]) assert.equal(clockInDigits(said), `${i + 1}시에`);
  });
  assert.equal(clockInDigits('밤 열 한 시, 열 두 시'), '밤 11시, 12시');
});

test('minutes and the half', () => {
  for (const [said, written] of [
    ['오전 열 시 십 분', '오전 10시 10분'], ['오후 세 시 이십오 분에 치과', '오후 3시 25분에 치과'], ['세시 오분', '3시 5분'], ['네 시 오십 구 분까지', '4시 59분까지'],
    ['내일 두 시 반에 회의', '내일 2시 반에 회의'], ['3시 십오 분', '3시 15분'], ['세 시 30분', '3시 30분'], ['세 시부터 다섯 시까지 공부', '3시부터 5시까지 공부'],
    ['일곱 시쯤 저녁', '7시쯤 저녁'], ['열두 시 반', '12시 반'],
  ]) assert.equal(clockInDigits(said), written);
});

test('durations and other words stay', () => {
  for (const said of [
    '세 시간 공부', '두 시간 반 걷기', '한 시간 십 분 달리기', '십 분 산책', '이십오 분 집중', '다시 시작', '역시 커피', '세 시리즈 보기', '네 시작할게', '한시도 쉬지 않기',
    '한시름 놓기', '우유 두 개', '몇 시에 가지', '동네 시장', '택시 부르기',
  ]) assert.equal(clockInDigits(said), said);
});

test('quick add then reads the time that was said', () => {
  const now = '2026-07-20T01:00:00Z', timeZone = 'Asia/Seoul';
  const at = (said: string) => {
    const { task } = analyzeTask({ text: clockInDigits(said), timezone: timeZone, now });
    return [task.due_at && new Date(task.due_at).toLocaleString('sv-SE', { timeZone }).slice(0, 16), task.title];
  };
  assert.deepEqual(at('내일 오후 세 시에 치과'), ['2026-07-21 15:00', '치과']);
  assert.deepEqual(at('내일 오전 열 시 이십오 분에 회의'), ['2026-07-21 10:25', '회의']);
  assert.deepEqual(at('내일 저녁 일곱 시 반에 운동'), ['2026-07-21 19:30', '운동']);
});
