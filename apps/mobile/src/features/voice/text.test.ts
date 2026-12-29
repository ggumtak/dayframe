import assert from 'node:assert/strict';
import { test } from 'node:test';

import { changeBetween, joinSpoken, placeSpoken } from './text.ts';

/** `|` is the cursor, `[…]` a selection. */
function say(box: string, words: string, max?: number) {
  const start = box.search(/[|[]/);
  const end = box.includes('|') ? start : box.indexOf(']') - 1;
  const text = box.replace(/[|[\]]/g, '');
  const change = placeSpoken(text, start, end, words, max);
  const next = text.slice(0, change.start) + change.insert + text.slice(change.end);
  return { text: next, rest: change.rest };
}

test('parts are joined with one space, and none before a comma', () => {
  assert.equal(joinSpoken('', '오늘은'), '오늘은');
  assert.equal(joinSpoken('오늘은', '비가 왔다'), '오늘은 비가 왔다');
  assert.equal(joinSpoken('오늘은 ', '비가 왔다'), '오늘은 비가 왔다');
  assert.equal(joinSpoken('오늘은', ', 그리고'), '오늘은, 그리고');
  assert.equal(joinSpoken('오늘은', ''), '오늘은');
});

test('words go in at the cursor with the spaces they need', () => {
  assert.equal(say('|', ' 치과 ').text, '치과');
  assert.equal(say('내일|', '치과').text, '내일 치과');
  assert.equal(say('내일 |', '치과').text, '내일 치과');
  assert.equal(say('|가기', '치과').text, '치과 가기');
  assert.equal(say('내일| 가기', '치과').text, '내일 치과 가기');
  assert.equal(say('내일|가기', '치과').text, '내일 치과 가기');
  assert.equal(say('내일|.', '치과').text, '내일 치과.');
  assert.equal(say('첫 줄\n|\n끝', '치과').text, '첫 줄\n치과\n끝');
  assert.equal(say('메모 (|)', '치과').text, '메모 (치과)');
  assert.equal(say('장보기 #|', '집').text, '장보기 #집');
});

test('a selection is replaced', () => {
  assert.equal(say('내일 [병원] 가기', '치과').text, '내일 치과 가기');
});

test('emoji beside the cursor stay whole', () => {
  assert.equal(say('좋다🙂|', '정말').text, '좋다🙂 정말');
  assert.equal(say('|👨‍👩‍👧', '가족').text, '가족 👨‍👩‍👧');
});

test('a full box takes the words that fit and gives back the rest', () => {
  const said = say('내일|', '치과 예약 전화', 9);
  assert.equal(said.text, '내일 치과 예약');
  assert.equal(said.rest, '전화');
  assert.deepEqual([say('가득|', '더', 2).text, say('가득|', '더', 2).rest], ['가득', '더']);
  assert.equal(say('[가득]', '빈 칸', 2).text, '빈');
});

test('a character is never cut in two', () => {
  assert.deepEqual([say('|', '가🙂나', 2).text, say('|', '가🙂나', 2).rest], ['가', '🙂나']);
  assert.equal(say('|', '가🙂나', 3).text, '가🙂');
  assert.equal(say('|', '👨‍👩‍👧', 5).text, '');
  assert.equal(say('|', '👍🏽', 3).text, '');
});

test('nothing fits: a selection is left alone', () => {
  const change = placeSpoken('가나다라', 1, 1, '말', 4);
  assert.deepEqual([change.insert, change.rest], ['', '말']);
});

test('the change between two texts', () => {
  assert.deepEqual(changeBetween('내일 가기', '내일 치과 가기'), { start: 3, end: 3, insert: '치과 ' });
  assert.deepEqual(changeBetween('가', '가'), { start: 1, end: 1, insert: '' });
  assert.deepEqual(changeBetween('가가', '가'), { start: 1, end: 2, insert: '' });
});
