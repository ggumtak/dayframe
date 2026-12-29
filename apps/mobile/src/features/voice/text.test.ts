import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Added, addSpoken, changeBetween, follow, joinSpoken, placeSpoken, withoutSpoken } from './text.ts';

const followEdit = (before: string, after: string, added: readonly Added[]) => follow(before, after, added).added;

/** `|` is the cursor, `[…]` a selection. */
function say(box: string, words: string, max?: number) {
  const start = box.search(/[|[]/);
  const end = box.includes('|') ? start : box.indexOf(']') - 1;
  const text = box.replace(/[|[\]]/g, '');
  const change = placeSpoken(text, start, end, words, max);
  const next = text.slice(0, change.start) + change.insert + text.slice(change.end);
  const added: Added[] = change.insert ? [{ at: change.start, text: change.insert, over: text.slice(change.start, change.end) }] : [];
  return { text: next, rest: change.rest, added, before: text };
}

test('parts are joined with one space, and none before a comma', () => {
  assert.equal(joinSpoken('', '오늘은'), '오늘은');
  assert.equal(joinSpoken('오늘은', '비가 왔다'), '오늘은 비가 왔다');
  assert.equal(joinSpoken('오늘은 ', '비가 왔다'), '오늘은 비가 왔다');
  assert.equal(joinSpoken('오늘은', ', 그리고'), '오늘은, 그리고');
  assert.equal(joinSpoken('오늘은', ''), '오늘은');
});

test('words go in at the cursor with the spaces they need', () => {
  assert.equal(say('|', ' 치과 ').text, '치과');
  assert.equal(say('내일|', '치과').text, '내일 치과');
  assert.equal(say('내일 |', '치과').text, '내일 치과');
  assert.equal(say('|가기', '치과').text, '치과 가기');
  assert.equal(say('내일| 가기', '치과').text, '내일 치과 가기');
  assert.equal(say('내일|가기', '치과').text, '내일 치과 가기');
  assert.equal(say('내일|.', '치과').text, '내일 치과.');
  assert.equal(say('첫 줄\n|\n끝', '치과').text, '첫 줄\n치과\n끝');
  assert.equal(say('메모 (|)', '치과').text, '메모 (치과)');
  assert.equal(say('장보기 #|', '집').text, '장보기 #집');
});

test('a selection is replaced, and undo brings it back', () => {
  const said = say('내일 [병원] 가기', '치과');
  assert.equal(said.text, '내일 치과 가기');
  assert.equal(withoutSpoken(said.text, said.added), said.before);
});

test('emoji beside the cursor stay whole', () => {
  assert.equal(say('좋다🙂|', '정말').text, '좋다🙂 정말');
  assert.equal(say('|👨‍👩‍👧', '가족').text, '가족 👨‍👩‍👧');
});

test('a full box takes the words that fit and gives back the rest', () => {
  const said = say('내일|', '치과 예약 전화', 9);
  assert.equal(said.text, '내일 치과 예약');
  assert.equal(said.rest, '전화');
  assert.deepEqual([say('가득|', '더', 2).text, say('가득|', '더', 2).rest], ['가득', '더']);
  assert.equal(say('[가득]', '빈 칸', 2).text, '빈');
});

test('a character is never cut in two', () => {
  assert.deepEqual([say('|', '가🙂나', 2).text, say('|', '가🙂나', 2).rest], ['가', '🙂나']);
  assert.equal(say('|', '가🙂나', 3).text, '가🙂');
  assert.equal(say('|', '👨‍👩‍👧', 5).text, '');
  assert.equal(say('|', '👍🏽', 3).text, '');
});

test('nothing fits: a selection is left alone', () => {
  const change = placeSpoken('가나다라', 1, 1, '말', 4);
  assert.deepEqual([change.insert, change.rest], ['', '말']);
});

test('the change between two texts', () => {
  assert.deepEqual(changeBetween('내일 가기', '내일 치과 가기'), { start: 3, end: 3, insert: '치과 ' });
  assert.deepEqual(changeBetween('가', '가'), { start: 1, end: 1, insert: '' });
  assert.deepEqual(changeBetween('가가', '가'), { start: 1, end: 2, insert: '' });
});

test('undo takes out only what was spoken, whatever was typed around and inside it', () => {
  const said = say('내일|', '치과 예약');
  const undo = (typed: string) => withoutSpoken(typed, followEdit(said.text, typed, said.added));
  assert.equal(undo('내일 치과 예약'), '내일');
  assert.equal(undo('꼭 내일 치과 예약'), '꼭 내일');
  assert.equal(undo('내일 치과 예약 9시'), '내일 9시');
  assert.equal(undo('내일 치과 3시 예약'), '내일3시 ');
  assert.equal(undo(''), '');
  assert.equal(undo('내일'), '내일');
  assert.equal(undo('다른 글'), '다른 글');
});

test('several parts with typing between them', () => {
  let text = '', added: Added[] = [];
  const part = (words: string) => {
    const change = placeSpoken(text, text.length, text.length, words);
    const next = text + change.insert;
    added = [...followEdit(text, next, added), { at: change.start, text: change.insert, over: '' }];
    text = next;
  };
  const type = (next: string) => {
    added = followEdit(text, next, added);
    text = next;
  };
  part('첫 마디');
  type('첫 마디, 손으로');
  part('둘째 마디');
  type('제목: ' + text);
  assert.equal(text, '제목: 첫 마디, 손으로 둘째 마디');
  assert.equal(withoutSpoken(text, added), '제목: , 손으로');
});

test('typing the same letters before the spoken ones: every change is told, or undo is not sure', () => {
  const said = [{ at: 0, text: '비', over: '원본' }];
  // As the keyboard does it, letter by letter.
  const edits = [
    { start: 0, removed: '', inserted: 'ㅂ' }, { start: 0, removed: 'ㅂ', inserted: '비' }, { start: 1, removed: '', inserted: '밀' },
    { start: 2, removed: '', inserted: ' ' },
  ];
  const told = follow('비', '비밀 비', said, edits);
  assert.deepEqual([withoutSpoken('비밀 비', told.added), told.sure], ['비밀 원본', true]);
  assert.equal(follow('비', '비밀 비', said).sure, false);
  // Changes that do not lead to this text are not used.
  assert.equal(follow('비', '비밀 비', said, edits.slice(1)).sure, false);
  assert.equal(follow('내일 치과', '내일 치과 꼭', [{ at: 2, text: ' 치과', over: '' }]).sure, true);
  assert.equal(follow('네', '네 네', [{ at: 0, text: '네', over: '' }]).sure, false);
});

test('deleting one of two equal letters', () => {
  const said = [{ at: 1, text: '네', over: '' }];
  assert.equal(follow('네네', '네', said).sure, false);
  assert.deepEqual(follow('네네', '네', said, [{ start: 0, removed: '네', inserted: '' }]), { added: [{ at: 0, text: '네', over: '' }], sure: true });
});

test('speaking over spoken words: undo brings back what was there before the first', () => {
  const text = '내일 원본 가기';
  const first = addSpoken(text, { start: 3, end: 5, insert: '치과' }, []);
  assert.deepEqual(first, [{ at: 3, text: '치과', over: '원본' }]);
  const second = addSpoken('내일 치과 가기', { start: 3, end: 5, insert: '병원' }, first);
  assert.equal(withoutSpoken('내일 병원 가기', second), text);
  // Over a part of it, with something typed before.
  const part = addSpoken('내일 치과 가기', { start: 0, end: 4, insert: '모레 병' }, first);
  assert.equal(withoutSpoken('모레 병과 가기', part), '내일 원본 가기');
});

test('spoken words deleted by hand still know what they replaced', () => {
  const { added } = follow('내일 치과 가기', '내일  가기', [{ at: 3, text: '치과', over: '원본' }]);
  assert.equal(withoutSpoken('내일  가기', added), '내일 원본 가기');
});
