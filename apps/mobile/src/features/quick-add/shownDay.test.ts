import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TaskToken } from '../../lib/shared.ts';
import { draftKey, hasAnchoredDate, shiftLiterals, updateBatch } from './shownDay.ts';
import { applyScheduleWord, parseChecklistLines } from './suggest.ts';

const day = '2026-12-13';

test('decimals, dates and percentages survive, bulk date preserves anchored lines', () => {
  const raw = '1.5L 물 마시기\n3.3% 정산\n12.15 서류 검토';
  assert.deepEqual(parseChecklistLines(raw), raw.split('\n'));
  const analyzeLine = (text: string) => {
    const tokens: TaskToken[] = [];
    if (text.startsWith('오늘')) tokens.push({ kind: 'date', start: 0, end: 2, text: '오늘' });
    if (text.startsWith('30분 후')) tokens.push({ kind: 'time', start: 0, end: 5, text: '30분 후' });
    return { text, tokens };
  };
  const changed = updateBatch('전화\n오늘 회의\n30분 후 확인\n\n장보기', analyzeLine,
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
  const original: TaskToken[] = [{ kind: 'recurrence', start: 0, end: 2, text: '매일' }];
  const moved = shiftLiterals(text, '신문 매일 경제', original);
  assert.equal(moved[0].start, 3);
  assert.deepEqual(shiftLiterals('신문 매일 경제', '신문 매일 경제 읽기', moved), moved);
  assert.deepEqual(shiftLiterals(text, '매주 경제', original), []);
});
