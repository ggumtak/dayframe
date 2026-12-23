import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addFeedbackCopies, cleanFeedbacks, feedbackExcerpt, feedbackLength, hydrateFeedbacks, mergeFeedback, parseFeedbacks,
  receiveFeedback, resolveFeedbackCopy, rewriteFeedback, validFeedbackText, writeFeedback,
} from '../../../../../packages/shared/scheduleFeedback.ts';
import { dayHold, feedbackEditor } from './feedbackEditor.ts';

const day = '2026-12-23';

test('an assistant may send 2,000 code points, and NUL or half an emoji is refused', () => {
  assert.equal(feedbackLength('a👩b'), 3);
  assert.ok(validFeedbackText('👩'.repeat(2000)));
  for (const bad of ['👩'.repeat(2001), 'a'.repeat(2001), 'a\u0000', '\ud83d', null]) assert.equal(validFeedbackText(bad), false);
  assert.throws(() => writeFeedback({}, day, 'a\u0000', ''));
  // Her own longer text is stored whole. Only what an assistant is given of it is cut, never inside an emoji.
  assert.equal(feedbackExcerpt('짧은 글'), '짧은 글');
  assert.equal(feedbackExcerpt('a' + '👩'.repeat(2500)), 'a' + '👩'.repeat(1999) + '…');
});

test('an assistant rewrite or clear keeps the text she wrote', () => {
  assert.deepEqual(rewriteFeedback(undefined, '첫 글'), { content: '첫 글' });
  assert.deepEqual(rewriteFeedback({ content: '그녀의 긴 글' }, '요약'), { content: '요약', otherTexts: ['그녀의 긴 글'] });
  assert.deepEqual(rewriteFeedback({ content: '요약', otherTexts: ['그녀의 긴 글'] }, ''),
    { content: '', otherTexts: ['그녀의 긴 글', '요약'] });
  assert.deepEqual(rewriteFeedback({ content: '', otherTexts: ['요약', '다른 글'] }, '요약'), { content: '요약', otherTexts: ['다른 글'] });
});

test('only real dates with readable text are parsed', () => {
  assert.deepEqual(parseFeedbacks({ [day]: { content: ' 원문\n', extra: 1 }, '2026-02-30': { content: 'x' }, bad: { content: 'x' },
    '2026-12-22': { content: 1 } }), { [day]: { content: ' 원문\n' } });
  for (const bad of [null, [], 'text']) assert.deepEqual(parseFeedbacks(bad), {});
  assert.deepEqual(cleanFeedbacks({ [day]: { content: '' }, '2026-12-22': { content: 'a\u0000', otherTexts: ['b', 'c'.repeat(2001)] } }),
    { '2026-12-22': { content: 'a', otherTexts: ['b', 'c'.repeat(2001)] } });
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

test('added copies join the ones already there, however many', () => {
  const many = { content: 'x', otherTexts: ['1', '2', '3', '4', '5'] };
  assert.deepEqual(addFeedbackCopies(many, ['6', '7', '3']).otherTexts, ['1', '2', '3', '4', '5', '6', '7']);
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

test('a refused text whose reply was lost is kept even beside many other copies', () => {
  const copies = ['1', '2', '3', '4', '5'];
  const base = { content: '원래', otherTexts: copies }, mine = { content: 'A의 긴 글', otherTexts: copies };
  const kept = receiveFeedback(mine, { revision: 3, value: { content: 'B의 둘째 글', otherTexts: copies } }, base, { revision: 1, value: mine });
  assert.equal(kept.content, 'B의 둘째 글');
  assert.deepEqual([...kept.otherTexts!].sort(), [...copies, 'A의 긴 글'].sort());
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

test('typed text of any length is saved, and a closed account takes nothing', () => {
  const { state, editor } = editing('짧은 글');
  const long = '가'.repeat(2300);
  editor.type(long);
  state.open = false;
  editor.flush();
  assert.equal(state.map[day].content, '짧은 글');
  state.open = true;
  editor.flush();
  assert.deepEqual(state.map[day], { content: long });
  // Leaving and coming back shows it again.
  assert.equal(feedbackEditor({ stored: () => state.map[day].content, save: () => true }).text(), long);
});

test('the day is held while she writes, and let go once Back closes the keyboard', () => {
  const calls: (string | undefined)[] = [];
  const hold = dayHold(held => calls.push(held));
  hold(day); // focus
  hold(day); hold(day); // keys: the screen hears nothing new
  hold(); // keyboard closed, field still focused
  hold(); // blur
  assert.deepEqual(calls, [day, undefined]);
  hold(day); // a key on a hardware keyboard
  assert.deepEqual(calls, [day, undefined, day]);
});
