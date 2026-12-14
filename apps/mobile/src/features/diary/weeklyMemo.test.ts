import assert from 'node:assert/strict';
import { test } from 'node:test';

import { earlierMemos, hydrateWeeklyMemos, mergeWeeklyMemo, parseWeeklyMemos, writeWeeklyMemo } from './weeklyMemo.ts';

const past = '2026-12-05';
const week = '2026-12-12';
const next = '2026-12-19';
const long = '  예전 원문\r\n'.repeat(8000) + '끝  ';

test('only real Saturdays and typed fields survive parsing, without trimming or capping any memo', () => {
  const valid = { content: long, otherTexts: ['  사본\n'] };
  assert.deepEqual(parseWeeklyMemos(JSON.stringify({
    [week]: { ...valid, otherTexts: [null, long, ...valid.otherTexts, ...valid.otherTexts], extra: 'private' },
    [past]: { content: 1 }, '2026-12-13': valid, '2026-02-30': valid, bad: valid,
  })), { [week]: valid });
  for (const bad of ['{', '[]', 'null', JSON.stringify(long)]) assert.deepEqual(parseWeeklyMemos(bad), {});
});

test('no migration or carryover, earlier nonempty weeks descend and the full legacy memo is separate', () => {
  const map = { [week]: { content: '이번' }, [past]: { content: '지난' }, '2026-11-28': { content: '  ' } };
  assert.deepEqual(earlierMemos({}, week, '', []), { weeks: [], previous: [], count: 0 });
  assert.deepEqual(earlierMemos(map, next, long, [long, '다른 원문']), {
    weeks: [week, past], previous: [long, '다른 원문'], count: 3,
  });
  assert.deepEqual(earlierMemos(map, week, long, []), { weeks: [past], previous: [long], count: 2 });
  assert.deepEqual(writeWeeklyMemo(map, next, '새로 씀', ''), { ...map, [next]: { content: '새로 씀' } });
  assert.deepEqual(writeWeeklyMemo(map, past, '수정', '지난'), { ...map, [past]: { content: '수정' } });
});

test('early writes, in-flight autosave and undo preserve the other edit exactly once', () => {
  const stored = { [past]: { content: '지난주' }, [week]: { content: long } };
  const edit = { content: '입력 중' };
  const merged = hydrateWeeklyMemos(stored, { [week]: edit });
  assert.deepEqual(merged[week], { ...edit, otherTexts: [long] });
  assert.deepEqual(hydrateWeeklyMemos(stored, merged), merged);
  assert.deepEqual(writeWeeklyMemo(stored, week, edit.content, '초안'), merged);
  const organized = writeWeeklyMemo(stored, week, '• 요약', long);
  assert.deepEqual(writeWeeklyMemo(organized, week, long, '• 요약'), stored);
  const newer = writeWeeklyMemo(organized, week, '새로 작성', '• 요약');
  assert.deepEqual(writeWeeklyMemo(newer, week, long, '• 요약')[week], { content: long, otherTexts: ['새로 작성'] });
  assert.deepEqual(mergeWeeklyMemo({ content: '' }, edit, { content: '초안' }), { content: '', otherTexts: [edit.content] });
});
