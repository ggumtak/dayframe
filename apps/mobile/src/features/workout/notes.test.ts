import assert from 'node:assert/strict';
import { test } from 'node:test';

import { noteLines, noteRows } from './notes.ts';

const shown = (note: string) => noteLines(note).map(l => l.week ? [l.week, l.text] : l.text);
const whole = (note: string) => assert.deepEqual(noteLines(note), note.split('\n').map(text => ({ text })), note);

test('a note with several weeks in one run gives each week its own line', () => {
  assert.deepEqual(shown('1주차: 4세트 × 10회 @6.5 / 2주차: 4세트 × 9회 @7, 3주차 5x5'),
    [['1주차', '4세트 × 10회 @6.5'], ['2주차', '4세트 × 9회 @7'], ['3주차', '5x5']]);
  assert.deepEqual(shown('W1 3x8 W2 3x6'), [['W1', '3x8'], ['W2', '3x6']]);
  assert.deepEqual(shown('1주: 3x8 2주: 3x6'), [['1주', '3x8'], ['2주', '3x6']]);
  assert.deepEqual(shown('1~2주차: 가볍게\n3주차: 무겁게'), [['1~2주차', '가볍게'], ['3주차', '무겁게']]);
  assert.deepEqual(shown('시작 전 팔 풀기. 1주차: 4×10 (느리게) / 2주차: 4×9'), ['시작 전 팔 풀기.', ['1주차', '4×10 (느리게)'], ['2주차', '4×9']]);
});

test('weeks that share a plan stay together with all of it', () => {
  assert.deepEqual(shown('1·4주 4~7회@8 + 9~11회@8 / 2주 3×9~11회@7 / 3·5주 5회@9'),
    [['1·4주', '4~7회@8 + 9~11회@8'], ['2주', '3×9~11회@7'], ['3·5주', '5회@9']]);
  assert.deepEqual(shown('1,2주차 4x8 / 3,4주차 4x6'), [['1,2주차', '4x8'], ['3,4주차', '4x6']]);
  assert.deepEqual(shown('1·2주차 4x8, 3·4주차 4x6'), [['1·2주차', '4x8'], ['3·4주차', '4x6']]);
  for (const [a, b] of [['1·2주', '3·4주'], ['1, 2주차', '3, 4주차'], ['1/2주차', '3/4주차'], ['1~2주', '3~4주'], ['1-2주차', '3-4주차'],
    ['1 및 2주차', '3 및 4주'], ['1 · 2 주차', '3 · 4 주'], ['1주차, 2주차', '3주차, 4주차'], ['1주차 / 2주차', '3주차 / 4주차'], ['1주·3주', '2주·4주'], ['1ㆍ4주', '3ㆍ5주'], ['1・4주차', '3•5주차'], ['1.4주', '3.5주'],
    ['W1-2', 'W3-4'], ['W1/W2', 'W3, W4']]) {
    assert.deepEqual(shown(a + ' 4x8 / ' + b + ' 4x6 + 2x12'), [[a, '4x8'], [b, '4x6 + 2x12']], a);
    assert.deepEqual(shown(a + ': 가볍게 | ' + b + ': 무겁게'), [[a, '가볍게'], [b, '무겁게']], a);
  }
});

test('weeks out of order or named twice are shown as written', () => {
  assert.deepEqual(shown('3주차 4x6 / 1주차 4x8 / 1주차 5x5'), [['3주차', '4x6'], ['1주차', '4x8'], ['1주차', '5x5']]);
});

test('what can be read in two ways stays whole', () => {
  for (const note of ['1 / 2주차 4x8 / 3 / 4주차 4x6', '1 2주차 4x8 3 4주차 4x6', '1주차 10, 8, 6, 2주차 8, 6, 4', '1주차 4x8/3/4주차 4x6',
    '1주차 20, 2주차 22.5', '1주차 5회, 3 · 4주차 4회', '1, 2 · 3주차 4x8 / 4주차 4x6', '7주 4회 / 3 · 5주 4회 · 6주 4회', '4·1주 4x8 / 2주 4x6', '1주차 4x8 / 2주차 4x6 / 4주 뒤 측정', '1주차 4x8 (느리게, 2주차 같음) / 3주차 4x6',
    '1주차부터 4x8 / 2주차 4x6', '1주차 / 2주차', '1주차 4x8 / 2주차', '1주 4x8 2주 4x6', '(1주차) 4x8 (2주차) 4x6', '1주차, 4x8, 2주차, 4x6',
    'Week 1 4x8 / Week 2 4x6', '1~99주 4x8 / 2주 4x6', '천천히 내리기', '2주 동안 같은 무게', '무릎이 아프면 4주차부터', 'WARM up 먼저', '1주차', '주 3회 / 1주 뒤']) whole(note);
  assert.deepEqual(noteLines(' \n\n'), []);
});

test('a load that changes sign or meaning when cut stays with its number', () => {
  assert.deepEqual(shown('1주차 -10% / 2주차 -5%'), [['1주차', '-10%'], ['2주차', '-5%']]);
  assert.deepEqual(shown('1주차 4x8 RPE 8 / 2주차 4 x 8 / 3주차 4x6'), [['1주차', '4x8 RPE 8'], ['2주차', '4 x 8'], ['3주차', '4x6']]);
});

// Anything between the pieces, in the order they are shown, must be a separator or a space.
function keepsEverything(note: string) {
  let at = 0;
  for (const { week, text } of noteLines(note)) for (const piece of week ? [week, text] : [text]) {
    const found = note.indexOf(piece, at);
    assert.ok(found >= 0, JSON.stringify([note, piece]));
    assert.match(note.slice(at, found), /^[\s,/|·ㆍ;:：]*$/, JSON.stringify([note, piece]));
    at = found + piece.length;
  }
  assert.match(note.slice(at), /^[\s,/|·ㆍ;:：]*$/, JSON.stringify(note));
}
let seed = 7;
const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const pick = <T>(list: readonly T[]) => list[roll(list.length)];

test('whatever the note, the pieces give back all of it in order', () => {
  const bits = ['1', '2', '3', '12', '80', '주', '주차', 'W', 'W1', 'W2-3', '차', '·', 'ㆍ', '.', ',', '/', ' / ', '~', '-', '및', ' ', ' ', ' + ', ':', '：', '|', ';', '\n',
    '4x8', '3×9~11회@7', '@8', 'RPE 8', '(', ')', '가볍게', '동안', '부터', '세트', '.', '-5%'];
  for (let i = 0; i < 40_000; i++) keepsEverything(Array.from({ length: 1 + roll(14) }, () => pick(bits)).join(''));
});

test('a list of plans is split into exactly those plans or not at all', () => {
  const plan = ['4x8', '4~7회@8 + 9~11회@8', '3×9~11회@7', '5회@9', '4세트 × 10회 @6.5', '4x8, 4x6', '80 x 5 / 느리게', '10, 8, 6', '가볍게', '20', '5회, 3회', '-10%', '4회 / 3회'];
  let split = 0;
  for (let i = 0; i < 40_000; i++) {
    const mark = pick(['·', 'ㆍ', '.', ',', ', ', '/', '~', '-', ' 및 ', ' · ', ' ', ' / ']), suffix = pick(['주', '주차', ' 주차']);
    const between = pick([' / ', '/', ', ', ' ', ' | ', ' · ', '; ']), colon = pick([' ', ': ', ':']);
    const rows = Array.from({ length: 2 + roll(3) }, () => {
      const first = 1 + roll(8);
      const week = pick([[first], [first, first + 1 + roll(3)], [first, first + 1, first + 2]]).join(mark) + suffix;
      return [week, pick(plan)];
    });
    const note = rows.map(row => row.join(colon)).join(between);
    const lines = shown(note);
    if (lines.length === 1 && lines[0] === note) continue;
    split++;
    assert.deepEqual(lines, rows, note);
  }
  assert.ok(split > 10_000, String(split));
});

test('a long line counts as several rows, and so does every line break', () => {
  assert.equal(noteRows(noteLines('짧게'), 280, 14), 1);
  assert.ok(noteRows(noteLines('가'.repeat(60)), 280, 14) >= 3);
  assert.equal(noteRows([{ text: '하나\n둘\n셋' }], 280, 14), 3);
});
