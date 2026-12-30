import assert from 'node:assert/strict';
import { test } from 'node:test';

import { analyzeTask } from '../../lib/shared.ts';
import { editAnalysisLine, moveTime, resetInput } from './inputModel.ts';

const timezone = 'Asia/Seoul';
const move = (text: string, time: string) =>
  editAnalysisLine(resetInput(text), { timezone, checklistMode: false }, (line, tokens) => moveTime(line, time, tokens)).text.trim();

test('a range moved to a new time keeps its length', () => {
  for (const [text, minutes] of [['내일 회의 14:00-15:00', 60], ['오후 2시~3시 반 회의', 90], ['회의 23:00-01:00', 120]] as const) {
    const { task } = analyzeTask({ text: move(text, '오후 5:30'), timezone }, { draft: true });
    assert.equal(task.duration_minutes, minutes, text);
    assert.equal(task.title, '회의', text);
    assert.match(task.due_at!, /T08:30/, text);
  }
});

test('a single time, a written length or no time at all adds no length', () => {
  assert.equal(move('회의 14:00', '17:30'), '회의 17:30');
  assert.equal(move('회의 14:00-15:00 30분간', '17:30'), '회의 17:30 30분간');
  assert.equal(move('회의', '17:30'), '회의 17:30');
});

test('each pasted line keeps its own length', () => {
  assert.equal(move('회의 14:00-15:00\n운동 18:00-18:30', '17:30'), '회의 17:30 60분간\n운동 17:30 30분간');
});
