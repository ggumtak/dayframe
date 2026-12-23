import assert from 'node:assert/strict';
import { test } from 'node:test';

import { REVIEW_STARTERS, reviewLine } from './dayReview.ts';
import {
  buildDiaryFile, countText, currentPeriod, diaryAttachment, emptyMessage, handoffFileName, hasAppLines, moveRangeEnd,
  periodOptions, periodRange, type SaveTarget, saveVerified, selectDays, utf8Blocks,
} from './handoff.ts';
import { type DiaryMap, parseDiaryMap } from './model.ts';

const at = '2026-01-01T00:00:00.000Z';
const START = '2026-12-20';
const map = (days: Record<string, string>): DiaryMap =>
  parseDiaryMap(JSON.stringify(Object.fromEntries(Object.entries(days).map(([date, content]) => [date, { content, createdAt: at, updatedAt: at }]))));

test('the lines 하루 돌아보기 writes are the ones the note explains', () => {
  for (const kind of ['완료', '습관', '집중'] as const) assert.ok(hasAppLines('앞 줄\n' + reviewLine(kind, '제목')));
  for (const starter of REVIEW_STARTERS) assert.ok(hasAppLines(starter + ' '));
  assert.ok(!hasAppLines('오늘 고마웠던 건 없었다'));
});

test('periods follow the start date and count back from the logical day', () => {
  assert.deepEqual(periodOptions(START).map(o => o.value), ['observation', 'days30', 'all', 'custom']);
  assert.deepEqual(periodOptions('').map(o => o.value), ['all', 'days30', 'days90', 'custom']);
  assert.equal(currentPeriod(null, START), 'observation');
  assert.equal(currentPeriod('observation', ''), 'all');
  assert.equal(currentPeriod('days90', START), 'observation');
  assert.equal(currentPeriod('days30', ''), 'days30');
  const range = (period: 'days30' | 'days90') => periodRange(period, START, '2026-12-31', {});
  assert.deepEqual(range('days30'), { from: '2026-12-02', to: '2026-12-31' });
  assert.deepEqual(range('days90'), { from: '2026-10-03', to: '2026-12-31' });
  const days = selectDays(map({ '2026-12-01': '밖', '2026-12-02': '안', '2026-12-31': '안', '2027-01-01': '밖' }), START, range('days30'));
  assert.deepEqual(days.map(day => day.date), ['2026-12-02', '2026-12-31']);
  assert.deepEqual(moveRangeEnd({ from: '2026-12-01', to: '2026-12-10' }, 'from', '2026-12-12'), { from: '2026-12-12', to: '2026-12-12' });
  assert.deepEqual(moveRangeEnd({ from: '2026-12-01', to: '2026-12-10' }, 'to', '2026-12-05'), { from: '2026-12-01', to: '2026-12-05' });
});

test('an empty choice says why, and the count is only the words of the diary', () => {
  const early = map({ '2026-12-01': '하나' });
  assert.match(emptyMessage({}, 'observation', START), /아직 쓴/);
  assert.match(emptyMessage(early, 'observation', START), /시작일 이후/);
  assert.match(emptyMessage(early, 'days30', START), /이 기간에는/);
  assert.equal(countText(selectDays(early, START, {})), 2);
  assert.equal(handoffFileName(selectDays(map({ '2026-12-20': 'a', '2026-12-23': 'b' }), START, {})), '관찰일기_2026-12-20_2026-12-23.txt');
  assert.equal(handoffFileName(selectDays(map({ '2026-12-19': 'a', '2026-12-23': 'b' }), START, {})), '일기_2026-12-19_2026-12-23.txt');
  assert.equal(handoffFileName(selectDays(early, '', {})), '일기_2026-12-01_2026-12-01.txt');
});

test('UTF-8 blocks rebuild the text and never cut a character', () => {
  const text = '가😀나'.repeat(500);
  for (const size of [1, 2, 3, 100]) {
    const blocks = [...utf8Blocks(text, size)];
    for (const block of blocks) new TextDecoder('utf-8', { fatal: true }).decode(block);
    assert.equal(Buffer.concat(blocks).toString(), text);
  }
});

test('a file counts as saved only when all of it can be read back for the same account', async () => {
  const file = buildDiaryFile(selectDays(map({ '2026-12-20': '긴 글 😀\n'.repeat(5000) }), START, {}), START, 0);
  let stored = Buffer.alloc(0), current = true;
  const assertCurrent = () => { if (!current) throw new Error('changed'); };
  const target: SaveTarget = {
    write: async blocks => { stored = Buffer.concat([...blocks]); },
    read: async () => stored,
  };
  assert.equal(await saveVerified(async () => target, file, assertCurrent), true);
  assert.equal(stored.toString(), file.text);

  stored = Buffer.alloc(0);
  assert.equal(await saveVerified(async () => null, file, assertCurrent), false);
  assert.equal(stored.length, 0);

  const bad: SaveTarget[] = [
    { ...target, write: async () => { throw new Error('full'); } },
    { ...target, read: async () => stored.subarray(0, stored.length - 1) },
    // An older, longer file whose tail survived.
    { ...target, read: async () => Buffer.concat([stored, Buffer.from('옛 내용')]) },
    { ...target, read: async () => { throw new Error('unreadable'); } },
  ];
  for (const broken of bad) await assert.rejects(saveVerified(async () => broken, file, assertCurrent));

  stored = Buffer.alloc(0);
  await assert.rejects(saveVerified(async () => { current = false; return target; }, file, assertCurrent), /changed/);
  assert.equal(stored.length, 0);
});

test('에일리 gets the newest whole days since the start date within the size limit', () => {
  const small = diaryAttachment(map({ '2026-12-19': '전', '2026-12-20': '가', '2026-12-22': '나' }), START, 4);
  assert.deepEqual(small.entries, [
    { date: '2026-12-20', weekday: '일', kind: 'observation', text: '가' }, { date: '2026-12-22', weekday: '화', kind: 'observation', text: '나' }]);
  assert.deepEqual([small.from, small.to, small.omitted_days, small.observed_from], ['2026-12-20', '2026-12-22', 0, START]);
  assert.match(small.rules, /새벽 4시/);

  const many = Object.fromEntries(Array.from({ length: 28 }, (_, i) => ['2026-12-' + String(i + 1).padStart(2, '0'), '줄\n'.repeat(500)]));
  const cut = diaryAttachment(map(many), '', 0);
  const size = JSON.stringify(cut).length;
  assert.ok(size < 16_000 && size > 13_000, String(size));
  assert.equal(cut.to, '2026-12-28');
  assert.equal(cut.entries.length + cut.omitted_days, 28);
  assert.equal(cut.entries[0].text, many['2026-12-28']);
  assert.match(cut.rules, /아직 정하지 않았어요/);

  const long = diaryAttachment(map({ '2026-12-21': '앞', '2026-12-22': '처음' + '😀\n'.repeat(15_000) + '끝' }), START, 0);
  assert.ok(JSON.stringify(long).length < 16_000);
  assert.equal(long.entries.length, 1);
  assert.equal(long.entries[0].partial, true);
  assert.ok(long.entries[0].text.endsWith('끝') && long.entries[0].text.isWellFormed());
  assert.equal(long.omitted_days, 1);

  const none = diaryAttachment({}, START, 0);
  assert.deepEqual([none.entries, none.from], [[], null]);
  assert.doesNotMatch(none.rules, /아직 정하지/);
});
