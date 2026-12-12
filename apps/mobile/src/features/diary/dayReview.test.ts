import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appendDayReview, REVIEW_STARTERS, reviewLine } from './dayReview.ts';
import { MAX_DIARY_CHARS } from './model.ts';

test('day review preserves the draft and only appends selected records and the chosen sentence opening', () => {
  const task = reviewLine('완료', '  이력서\n쓰기  ');
  const habit = reviewLine('습관', '산책');
  const starter = REVIEW_STARTERS[2];
  const draft = ' 오늘은 기분이 좋았다.   \n';
  assert.deepEqual(appendDayReview(draft, [task, habit], starter), {
    status: 'ok', content: draft + '\n• 완료 · 이력서 쓰기\n• 습관 · 산책\n\n다음에 해 볼 작은 일은 ',
  });
  assert.deepEqual(appendDayReview('', [], starter), { status: 'ok', content: starter + ' ' });
});

test('day review skips repeated lines and never truncates the entry or the selected text', () => {
  const focus = reviewLine('집중', '25분 · 1회');
  const task = reviewLine('완료', '보고서');
  assert.deepEqual(appendDayReview(task + '\n\n', [task, focus, focus], null), {
    status: 'ok', content: task + '\n\n' + focus,
  });
  assert.deepEqual(appendDayReview(task, [task], null), { status: 'empty' });
  assert.deepEqual(appendDayReview('', [], null), { status: 'empty' });
  assert.deepEqual(appendDayReview('가'.repeat(MAX_DIARY_CHARS - 1), [task], null), { status: 'tooLong' });
});
