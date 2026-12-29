import assert from 'node:assert/strict';
import { test } from 'node:test';

import { takeShared, undoStartOver } from './capture.ts';

const link = 'https://youtu.be/abc', none = { text: '', link: '' };

test('a share fills the empty box, and a second one goes after what is there', () => {
  const first = takeShared(none, '천천히 가도 된다\n' + link);
  assert.deepEqual(first, { text: '천천히 가도 된다', link, cut: false });
  assert.deepEqual(takeShared(first, '천천히 가도 된다\n' + link), first);
  assert.deepEqual(takeShared(none, link), { text: '', link, cut: false });
  assert.equal(takeShared({ text: '적던 글', link: '' }, '새 글').text, '적던 글\n\n새 글');
  const second = takeShared(first, 'https://example.com/a');
  assert.deepEqual(second, { text: '천천히 가도 된다\n\nhttps://example.com/a', link, cut: false });
});

test('only an endless share is cut, which is said, never through a letter and never what was written', () => {
  const written = '가'.repeat(3000), whole = takeShared({ text: written, link: '' }, '나'.repeat(5000));
  assert.deepEqual(whole, { text: written + '\n\n' + '나'.repeat(5000), link: '', cut: false });
  const taken = takeShared({ text: written, link: '' }, '나'.repeat(19_999) + '\u{1F33F}'.repeat(5));
  assert.ok(taken.cut && taken.text.startsWith(written + '\n\n나') && taken.text.length === 3002 + 19_999);
  assert.doesNotMatch(taken.text, /[\uD800-\uDBFF]$/);
});

test('실행 취소 of 새로 적기 gives the old text back and keeps whatever was written since', () => {
  const before = { text: '예전 글', link, more: { moment: '버스에서' } }, fresh = { text: '새 공유', link: '', more: {} };
  assert.deepEqual(undoStartOver(before, fresh, fresh), { text: '예전 글', link, more: { moment: '버스에서', meaning: '' } });
  const now = { text: '새 공유에 덧붙인 글', link: 'https://example.com/b', more: { moment: '집에서', meaning: '천천히' } };
  assert.deepEqual(undoStartOver(before, fresh, now),
    { text: '예전 글\n\n새 공유에 덧붙인 글\n\n' + link, link: 'https://example.com/b', more: { moment: '버스에서\n\n집에서', meaning: '천천히' } });
  assert.equal(undoStartOver({ ...before, link: '' }, { ...fresh, link }, { ...fresh, link }).link, '', 'the shared address goes with the share');
});
