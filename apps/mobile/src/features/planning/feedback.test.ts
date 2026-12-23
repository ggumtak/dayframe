import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addFeedbackCopies, cleanFeedbacks, feedbackLength, hydrateFeedbacks, mergeFeedback, parseFeedbacks, receiveFeedback,
  resolveFeedbackCopy, validFeedbackText, writeFeedback,
} from '../../../../../packages/shared/scheduleFeedback.ts';
import { feedbackEditor } from './feedbackEditor.ts';

const day = '2026-12-23';

test('2,000 code points is the limit, and NUL or half an emoji is refused', () => {
  assert.equal(feedbackLength('a👩b'), 3);
  assert.ok(validFeedbackText('👩'.repeat(2000)));
  for (const bad of ['👩'.repeat(2001), 'a'.repeat(2001), 'a\u0000', '\ud83d', null]) assert.equal(validFeedbackText(bad), false);
  assert.throws(() => writeFeedback({}, day, 'a'.repeat(2001), ''));
});

test('only real dates with readable text are parsed', () => {
  assert.deepEqual(parseFeedbacks({ [day]: { content: ' 원문\n', extra: 1 }, '2026-02-30': { content: 'x' }, bad: { content: 'x' },
    '2026-12-22': { content: 1 } }), { [day]: { content: ' 원문\n' } });
  for (const bad of [null, [], 'text']) assert.deepEqual(parseFeedbacks(bad), {});
  assert.deepEqual(cleanFeedbacks({ [day]: { content: '' }, '2026-12-22': { content: 'a\u0000', otherTexts: ['b', 'c'.repeat(2001)] } }),
    { '2026-12-22': { content: '', otherTexts: ['b'] } });
});

test('an ordinary edit or clear leaves no copy, and typing over an unseen text keeps it', () => {
  let map = writeFeedback({}, day, '', '');
  assert.deepEqual(map, {});
  map = writeFeedback(map, day, '처음', '');
  map = writeFeedback(map, day, '고침', '처음');
  assert.deepEqual(map, { [day]: { content: '고침' } });
  assert.equal(writeFeedback(map, day, '고침', '무엇이든'), map);
  assert.deepEqual(writeFeedback(map, day, '', '고침'), { [day]: { content: '' } });
  assert.deepEqual(writeFeedback(map, day, '이어 씀', '처음'), { [day]: { content: '이어 씀', otherTexts: ['고침'] } });
});

test('a restored or removed copy stays resolved when another device still has it', () => {
  const base = { content: '본문', otherTexts: ['사본', '둘째'] };
  const map = { [day]: base };
  assert.deepEqual(resolveFeedbackCopy(map, day, '사본', false)[day], { content: '본문', otherTexts: ['둘째'] });
  const restored = resolveFeedbackCopy(map, day, '사본', true)[day];
  assert.deepEqual(restored, { content: '사본', otherTexts: ['둘째', '본문'] });
  assert.deepEqual(mergeFeedback(restored, base, base), restored);
  assert.deepEqual(mergeFeedback(base, restored, base), restored);
  assert.equal(resolveFeedbackCopy(map, day, '없음', true), map);
});

test('an untouched or empty day adopts the stored text without a copy', () => {
  assert.deepEqual(mergeFeedback({ content: '' }, { content: '서버' }), { content: '서버' });
  assert.deepEqual(mergeFeedback({ content: '여기' }, { content: '' }), { content: '여기' });
  assert.deepEqual(hydrateFeedbacks({ [day]: { content: '저장' } }, { [day]: { content: '입력' } }),
    { [day]: { content: '입력', otherTexts: ['저장'] } });
});

test('import copies fill free places only', () => {
  const full = { content: 'x', otherTexts: ['1', '2', '3', '4', '5'] };
  assert.equal(addFeedbackCopies(full, ['6']), full);
  assert.deepEqual(addFeedbackCopies({ content: 'x', otherTexts: ['1', '2', '3', '4'] }, ['6', '7']).otherTexts, ['7', '1', '2', '3', '4']);
  const two = { content: 'x', otherTexts: ['1'] };
  assert.equal(addFeedbackCopies(two, ['x', '1', ' ']), two);
});

test('the row right after an unanswered submission proves it was refused', () => {
  const base = { content: '원래' }, sent = { revision: 1, value: { content: '보냄' } };
  // Revision 2 is not ours, so ours was never stored: an ordinary conflict.
  assert.deepEqual(receiveFeedback({ content: '보냄' }, { revision: 2, value: { content: '다른 기기' } }, base, sent),
    { content: '보냄', otherTexts: ['다른 기기'] });
  assert.deepEqual(receiveFeedback({ content: '더 씀' }, { revision: 2, value: { content: '보냄' } }, base, sent), { content: '더 씀' });
});

function editing(content = '') {
  const state = { map: content ? { [day]: { content } } : {} as ReturnType<typeof parseFeedbacks>, open: true, saves: 0 };
  const editor = feedbackEditor({
    stored: () => state.map[day]?.content ?? '',
    save: (text, expected) => {
      if (!state.open) return false;
      state.saves++;
      state.map = writeFeedback(state.map, day, text, expected);
      return true;
    },
  });
  return { state, editor };
}

test('typing saves once after the pause, and at once when the writer leaves', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, editor } = editing();
  for (const text of ['가', '가나', '가나다']) { editor.type(text); t.mock.timers.tick(200); }
  assert.equal(state.saves, 0);
  t.mock.timers.tick(300);
  assert.equal(state.saves, 1);
  editor.type('가나다라\u0000');
  editor.flush();
  t.mock.timers.tick(1000);
  assert.equal(state.saves, 2);
  assert.deepEqual(state.map[day], { content: '가나다라' });
});

test('text arriving under the cursor is not shown, is kept as a copy once typing goes on, and shows after leaving', () => {
  const { state, editor } = editing('처음');
  state.map = { [day]: { content: '다른 기기' } };
  assert.equal(editor.receive(true), undefined);
  assert.equal(editor.receive(false), '다른 기기');
  state.map = { [day]: { content: '또 다른 글' } };
  editor.type('이어서');
  editor.flush();
  assert.deepEqual(state.map[day], { content: '이어서', otherTexts: ['또 다른 글'] });
  assert.equal(editor.receive(false), undefined);
});

test('unseen text that happens to match what was typed is still kept', () => {
  const { state, editor } = editing('a');
  state.map = { [day]: { content: 'ab' } };
  editor.type('ab');
  editor.flush();
  editor.type('abc');
  editor.flush();
  assert.deepEqual(state.map[day], { content: 'abc', otherTexts: ['ab'] });
  editor.type('abcd');
  editor.flush();
  assert.deepEqual(state.map[day], { content: 'abcd', otherTexts: ['ab'] });
});

test('an over-limit text stays in the field unsaved until it is shortened, and a closed account takes nothing', () => {
  const { state, editor } = editing('짧은 글');
  editor.type('가'.repeat(2001));
  editor.flush();
  assert.equal(state.saves, 0);
  assert.equal(editor.receive(false), undefined);
  editor.type('가'.repeat(2000));
  state.open = false;
  editor.flush();
  assert.equal(state.map[day].content, '짧은 글');
  state.open = true;
  editor.flush();
  assert.equal(state.map[day].content.length, 2000);
});
