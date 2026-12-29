import assert from 'node:assert/strict';
import { test } from 'node:test';

import { takeShared } from './capture.ts';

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

test('a long share keeps what was written and says that it was cut, never through a letter', () => {
  const taken = takeShared({ text: '가', link: '' }, '나'.repeat(1996) + '\u{1F33F}'.repeat(5));
  assert.ok(taken.cut && taken.text.startsWith('가\n\n나') && taken.text.length <= 2000);
  assert.doesNotMatch(taken.text, /[\uD800-\uDBFF]$/);
});
