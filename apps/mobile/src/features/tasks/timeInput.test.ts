import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseTimeInput, timeInputText } from './timeInput.ts';

test('typed times read on a 24-hour clock, with or without a colon', () => {
  assert.equal(parseTimeInput('17:30'), 17 * 60 + 30);
  assert.equal(parseTimeInput(' 1730 '), 17 * 60 + 30);
  assert.equal(parseTimeInput('930'), 9 * 60 + 30);
  assert.equal(parseTimeInput('0905'), 9 * 60 + 5);
  assert.equal(parseTimeInput('9'), 9 * 60);
  assert.equal(parseTimeInput('0'), 0);
  assert.equal(parseTimeInput('23:59'), 23 * 60 + 59);
  assert.equal(parseTimeInput('9:5'), 9 * 60 + 5);
  assert.equal(parseTimeInput('17:'), 17 * 60);
});

test('오전/오후 switch to a 12-hour clock', () => {
  assert.equal(parseTimeInput('오후 5:30'), 17 * 60 + 30);
  assert.equal(parseTimeInput('오후5시 30분'), 17 * 60 + 30);
  assert.equal(parseTimeInput('오전 12시'), 0);
  assert.equal(parseTimeInput('오후 12:15'), 12 * 60 + 15);
  assert.equal(parseTimeInput('pm 730'), 19 * 60 + 30);
  assert.equal(parseTimeInput('오후 13시'), null);
});

test('natural Korean periods, 반, and suffix AM/PM forms parse cleanly', () => {
  assert.equal(parseTimeInput('오후 5시 반'), 17 * 60 + 30);
  assert.equal(parseTimeInput('오후5시반'), 17 * 60 + 30);
  assert.equal(parseTimeInput('저녁 7시'), 19 * 60);
  assert.equal(parseTimeInput('저녁 7시 반'), 19 * 60 + 30);
  assert.equal(parseTimeInput('낮 12시'), 12 * 60);
  assert.equal(parseTimeInput('낮 2시'), 14 * 60);
  assert.equal(parseTimeInput('새벽 2시'), 2 * 60);
  assert.equal(parseTimeInput('새벽 12시'), 0);
  assert.equal(parseTimeInput('아침 8시'), 8 * 60);
  assert.equal(parseTimeInput('밤 10시'), 22 * 60);
  assert.equal(parseTimeInput('밤 12시'), 0);
  assert.equal(parseTimeInput('5:30 오후'), 17 * 60 + 30);
  assert.equal(parseTimeInput('5시 오후'), 17 * 60);
  assert.equal(parseTimeInput('5시 반 오후'), 17 * 60 + 30);
  assert.equal(parseTimeInput('5:30pm'), 17 * 60 + 30);
  assert.equal(parseTimeInput('5pm'), 17 * 60);
  assert.equal(parseTimeInput('12:15am'), 15);
  assert.equal(parseTimeInput('9:05 오전'), 9 * 60 + 5);
});

test('정오, 자정, noon, and midnight parse to 12:00 and 00:00', () => {
  assert.equal(parseTimeInput('정오'), 12 * 60);
  assert.equal(parseTimeInput(' 정오 '), 12 * 60);
  assert.equal(parseTimeInput('자정'), 0);
  assert.equal(parseTimeInput(' 자정 '), 0);
  assert.equal(parseTimeInput('noon'), 12 * 60);
  assert.equal(parseTimeInput('NOON'), 12 * 60);
  assert.equal(parseTimeInput('midnight'), 0);
  assert.equal(parseTimeInput('Midnight'), 0);
});

test('anything that is not a clock time is refused', () => {
  for (const text of ['', '24:00', '12:60', '2400', '12345', 'soon', '9:300', '-1', '오후 5시 오후', '5:반', '오후 정오', '정오 1시']) {
    assert.equal(parseTimeInput(text), null, text);
  }
  assert.equal(timeInputText(9 * 60 + 5), '09:05');
  assert.equal(timeInputText(9 * 60 + 5, '12h'), '오전 9:05');
  assert.equal(timeInputText(0, '12h'), '오전 12:00');
  assert.equal(timeInputText(12 * 60, '12h'), '오후 12:00');
  assert.equal(timeInputText(21 * 60 + 45, '12h'), '오후 9:45');
  assert.equal(parseTimeInput(timeInputText(21 * 60 + 45)), 21 * 60 + 45);
  assert.equal(parseTimeInput(timeInputText(21 * 60 + 45, '12h')), 21 * 60 + 45);
  assert.equal(parseTimeInput(timeInputText(0, '12h')), 0);
});
