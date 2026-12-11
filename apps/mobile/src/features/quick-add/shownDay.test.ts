import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { analyzeTask } from '../../lib/shared.ts';
import { draftKey, hasAnchoredDate, shiftLiterals, updateBatch } from './shownDay.ts';
import { applyScheduleWord, parseChecklistLines } from './suggest.ts';

const tz = 'Asia/Seoul';
const now = '2026-12-12T05:30:00Z';
const day = '2026-12-13';
const parse = (text: string, shownDate?: string) => analyzeTask({ text, timezone: tz, now }, { shownDate });
const local = (text: string, shownDate: string | undefined = day) => {
  const at = parse(text, shownDate).task.due_at;
  return at && Temporal.Instant.from(at).toZonedDateTimeISO(tz).toPlainDateTime().toString().slice(0, 16);
};

test('use the selected calendar day for unanchored clocks, and leave explicit and relative dates alone', () => {
  for (const [clock, expected] of [['3시', '15:00'], ['14:00', '14:00'], ['09:00', '09:00']]) {
    assert.equal(local(clock + ' 회의', '2026-12-09'), '2026-12-09T' + expected);
  }
  assert.equal(local('내일 3시 회의', '2026-12-09'), day + 'T15:00');
  assert.equal(local('오늘 3시 회의'), '2026-12-12T15:00');
  assert.equal(local('30분 후 확인'), '2026-12-12T15:00');
  assert.equal(local('in 30 mins call'), '2026-12-12T15:00');
  assert.equal(parse('09:00 회의').task.due_at, '2026-12-13T00:00:00Z');
  assert.equal(local('회의'), null);
});

test('calculate the first matching occurrence from the displayed day for all-day and timed series', () => {
  assert.equal(local('매일 독서하기'), '2026-12-13T00:00');
  assert.equal(local('매주 월요일 오전 9시 회의'), '2026-12-14T09:00');
  assert.equal(local('매주 월요일 오전 9시 회의', '2026-12-28'), '2026-12-28T09:00');
  assert.equal(local('매달 말일 정산', '2027-02-04'), '2027-02-28T00:00');
  assert.equal(local('오늘 매일 독서하기'), '2026-12-12T00:00');
  assert.equal(local('매주 금요일 밤 12시 회의'), '2026-12-19T00:00');
});

test('user can keep a word in the title without discarding unrelated tokens', () => {
  const text = '매일 경제 읽기 #업무 p2';
  const first = parse(text).tokens[0];
  const { task } = analyzeTask({ text, timezone: tz, now }, { literalTokens: [first] });
  assert.equal(task.title, '매일 경제 읽기');
  assert.equal(task.project, '업무');
  assert.equal(task.priority, 2);
  assert.equal(task.recurrence_rule, null);
});

test('decimals, dates and percentages survive, bulk date preserves anchored lines', () => {
  const raw = '1.5L 물 마시기\n3.3% 정산\n12.15 서류 검토';
  assert.deepEqual(parseChecklistLines(raw), raw.split('\n'));
  const changed = updateBatch('전화\n오늘 회의\n30분 후 확인\n\n장보기', tz,
    (line, tokens) => hasAnchoredDate(tokens) ? line : applyScheduleWord(line, '내일', 'date', tokens));
  assert.equal(changed, '전화 내일\n오늘 회의\n30분 후 확인\n\n장보기 내일');
  for (const word of ['2시간 뒤', 'in 30 mins', '30분 후']) assert.ok(hasAnchoredDate([{ kind: 'time', text: word }]));
  assert.ok(!hasAnchoredDate([{ kind: 'time', text: '오후 3시' }]));
});

test('draft keys isolate lists, time slots, dates, sections and parents', () => {
  const defaults = { dueToday: true, initialText: '오전 9시 ' };
  const key = draftKey(defaults, day);
  assert.equal(key, draftKey({ ...defaults }, day));
  for (const prop of [{ projectId: null }, { projectId: 'work' }, { initialText: '오후 2시 ' }, { sectionId: 's' },
    { dueDate: '2026-12-16' }, { parentTaskId: 'p' }]) {
    assert.notEqual(key, draftKey({ ...defaults, ...prop }, day));
  }
});

test('editing around an ignored word preserves its position until the word itself changes', () => {
  const text = '매일 경제';
  const original = [parse(text).tokens[0]];
  const moved = shiftLiterals(text, '신문 매일 경제', original);
  assert.equal(moved[0].start, 3);
  assert.deepEqual(shiftLiterals('신문 매일 경제', '신문 매일 경제 읽기', moved), moved);
  assert.deepEqual(shiftLiterals(text, '매주 경제', original), []);
});
