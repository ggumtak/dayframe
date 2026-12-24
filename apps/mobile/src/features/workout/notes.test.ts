import assert from 'node:assert/strict';
import { test } from 'node:test';

import { noteLines, noteRows } from './notes.ts';

const joined = (note: string) => noteLines(note).map(l => (l.week ? l.week + ' ' : '') + l.text);

test('a note with several weeks in one run gives each week its own line', () => {
  assert.deepEqual(noteLines('1주차: 4세트 × 10회 @6.5 / 2주차: 4세트 × 9회 @7, 3주차 5x5'), [
    { week: '1주차', text: '4세트 × 10회 @6.5' }, { week: '2주차', text: '4세트 × 9회 @7' }, { week: '3주차', text: '5x5' },
  ]);
  assert.deepEqual(joined('W1 3x8 W2 3x6'), ['W1 3x8', 'W2 3x6']);
  assert.deepEqual(joined('1주: 3x8 2주: 3x6'), ['1주 3x8', '2주 3x6']);
  assert.deepEqual(joined('1~2주차: 가볍게\n3주차: 무겁게'), ['1~2주차 가볍게', '3주차 무겁게']);
});

test('weeks that share a plan stay together, and other notes stay as written', () => {
  assert.equal(noteLines('1주차, 2주차: 4세트').length, 1);
  for (const note of ['천천히 내리기', '2주 동안 같은 무게', '무릎이 아프면 4주차부터', 'WARM up 먼저', '1주차']) {
    assert.deepEqual(joined(note), [note]);
  }
  assert.deepEqual(noteLines(' \n\n'), []);
});

test('no word of a note is lost', () => {
  const note = '시작 전 팔 풀기. 1주차: 4×10 (느리게) / 2주차: 4×9 · 3주차 4×8\n5주차 쉬어가기, 어깨 확인';
  const words = (text: string) => text.match(/[\p{L}\p{N}×]+/gu);
  assert.deepEqual(words(joined(note).join(' ')), words(note));
});

test('a long line counts as several rows', () => {
  assert.equal(noteRows(noteLines('짧게'), 280, 14), 1);
  assert.ok(noteRows(noteLines('가'.repeat(60)), 280, 14) >= 3);
});
