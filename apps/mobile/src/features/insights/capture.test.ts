import assert from 'node:assert/strict';
import { test } from 'node:test';

import { takeShared, undoStartOver } from './capture.ts';
import { EMPTY_NOTE } from './writingDraftsModel.ts';

const link = 'https://youtu.be/abc', none = { text: '', link: '' };

test('a share fills the empty box, and a second one goes after what is there', () => {
  const first = takeShared(none, '천천히 가도 된다\n' + link);
  assert.deepEqual(first, { text: '천천히 가도 된다', link });
  assert.deepEqual(takeShared(first, '천천히 가도 된다\n' + link), first);
  assert.deepEqual(takeShared(none, link), { text: '', link });
  assert.equal(takeShared({ text: '적던 글', link: '' }, '새 글').text, '적던 글\n\n새 글');
  const second = takeShared(first, 'https://example.com/a');
  assert.deepEqual(second, { text: '천천히 가도 된다\n\nhttps://example.com/a', link });
});

test('a share is kept whole, however long: saving asks for a shorter text, like for a typed one', () => {
  const written = '가'.repeat(3000), long = '나'.repeat(20_000) + '\u{1F33F}끝';
  assert.deepEqual(takeShared({ text: written, link: '' }, long), { text: written + '\n\n' + long, link: '' });
  assert.equal(long.length, 20_003);
});

test('a share that is only part of what is written is no repeat', () => {
  assert.equal(takeShared({ text: '안 웃었다', link: '' }, '웃었다').text, '안 웃었다\n\n웃었다');
  assert.equal(takeShared({ text: '앞\n\n웃었다\n\n뒤', link: '' }, '웃었다').text, '앞\n\n웃었다\n\n뒤');
});

test('실행 취소 of 새로 적기 has the shared text once, as it was edited since', () => {
  const quote = '아주 긴 문장을 그대로 옮겨 적은 글'.repeat(20), fresh = { ...EMPTY_NOTE, text: quote };
  const text = (before: string, now: string) => undoStartOver({ ...EMPTY_NOTE, text: before }, fresh, { ...fresh, text: now }).text;
  const before = '예전 글\n\n' + quote;
  assert.equal(text(before, quote), before);
  for (const now of [quote + ' 추가', '앞 ' + quote, '앞 ' + quote + ' 뒤', quote.slice(0, 90) + '고침' + quote.slice(92)]) {
    assert.equal(text(before, now), '예전 글\n\n' + now);
    assert.equal(text(before + '\n\n덧붙인 말', now), '예전 글\n\n' + now + '\n\n덧붙인 말', 'in its place');
  }
  // Something else was written instead of it, or nothing: the shared text comes back too.
  assert.equal(text(before, '전혀 다른 말'), before + '\n\n전혀 다른 말');
  assert.equal(text(before, ''), before);
  // Edited before 새로 적기 and the same way after it: there already, as a block of its own.
  const short = (old: string, now: string) => undoStartOver({ ...EMPTY_NOTE, text: old }, { ...EMPTY_NOTE, text: '새 글' }, { ...EMPTY_NOTE, text: now }).text;
  assert.deepEqual([short('예전 글\n\n새 글!', '새 글!'), short('새 글!\n\n예전 글', '새 글!')], ['예전 글\n\n새 글!', '새 글!\n\n예전 글']);
  assert.deepEqual([short('예전 글\n\n새 글!!', '새 글!'), short('예전 새 글!', '새 글!')], ['예전 글\n\n새 글!!\n\n새 글!', '예전 새 글!\n\n새 글!'], 'only a part of one');
  assert.equal(short('예전 글\n\n새 글! ', '새 글!'), '예전 글\n\n새 글! ', 'a space at the end makes no other text');
  assert.equal(short('예전 글\n\n새 글! \n\n다른 글', '새 글!'), '예전 글\n\n새 글! \n\n다른 글', 'nor one before the next block');
  // `$&` is text like any other.
  assert.equal(text(before, quote + ' $& $1'), '예전 글\n\n' + quote + ' $& $1');
});

test('실행 취소 of 새로 적기 gives the old text back and keeps whatever was written since', () => {
  const before = { ...EMPTY_NOTE, text: '예전 글', link, moment: '버스에서' }, fresh = { ...EMPTY_NOTE, text: '새 공유', shares: ['1'] };
  assert.deepEqual(undoStartOver(before, fresh, fresh), { ...before, shares: ['1'] });
  const now = { text: '새 공유에 덧붙인 글', link: 'https://example.com/b', moment: '집에서', meaning: '천천히' };
  assert.deepEqual(undoStartOver(before, fresh, now),
    { text: '예전 글\n\n새 공유에 덧붙인 글\n\n' + link, link: 'https://example.com/b', moment: '버스에서\n\n집에서', meaning: '천천히' });
  assert.equal(undoStartOver({ ...before, link: '' }, { ...fresh, link }, { ...fresh, link }).link, '', 'the shared address goes with the share');
  // A word inside another is not the same writing.
  const said = undoStartOver({ ...before, text: '안 웃었다', moment: '안 쉼' }, EMPTY_NOTE, { ...EMPTY_NOTE, text: '웃었다', moment: '쉼' });
  assert.deepEqual([said.text, said.moment], ['안 웃었다\n\n웃었다', '안 쉼\n\n쉼']);
  assert.equal(undoStartOver(before, fresh, { ...fresh, text: '예전 글' }).text, '예전 글');
});
