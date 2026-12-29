import assert from 'node:assert/strict';
import { test } from 'node:test';

import { oneStretch, swapSpoken, tidyFits, worthTidying } from './tidy.ts';

test('two or three words are not worth tidying', () => {
  assert.equal(worthTidying('음 졸려'), false);
  assert.equal(worthTidying('음 어 뭐 그냥 그래'), true);
});

test('only filler and punctuation may differ', () => {
  for (const [spoken, tidy] of [
    ['음 어 뭐 그냥 그래', '그냥 그래.'],
    ['오전 아홉 시 아니 열 시 십 분 그러니까 방금 일어났는데 몸이 좀 무겁고 음 어제 늦게 잔 것 때문인 것 같기도 해',
      '오전 열 시 십 분. 방금 일어났는데 몸이 좀 무겁고, 어제 늦게 잔 것 때문인 것 같기도 해.'],
    ['그 있잖아 그 뭐지 지난번에 봤던 영화 그거 생각이 자꾸 나는데 음 제목은 기억이 안 나', '지난번에 봤던 영화, 그거 생각이 자꾸 나는데 제목은 기억이 안 나.'],
    ['버스 안이고 서 있고 안자 있는 사람이 부럽다', '버스 안이고 서 있고 앉아 있는 사람이 부럽다.'],
  ]) assert.equal(tidyFits(spoken, tidy), true, tidy);
});

test('an empty, longer, much shorter or different answer is not used', () => {
  const spoken = '민수가 아까 그 말 했을 때 솔직히 좀 짜증 났어 근데 근데 티는 안 냈고 음 그냥 웃었어';
  assert.equal(tidyFits(spoken, ''), false);
  assert.equal(tidyFits(spoken, ' … '), false);
  assert.equal(tidyFits(spoken, spoken + ' 그래서 힘든 하루였다'), false);
  assert.equal(tidyFits(spoken, '민수 때문에 짜증 났어.'), false);
  assert.equal(tidyFits(spoken, '많이 속상하셨겠어요. 그럴 때는 잠깐 쉬어 보세요!'), false);
});

test('parts side by side are one stretch, with something typed between them they are not', () => {
  const parts = [{ at: 3, text: ' 둘', over: '' }, { at: 0, text: '하나 ', over: '옛' }];
  assert.deepEqual(oneStretch(parts), { at: 0, text: '하나  둘', over: '옛' });
  assert.equal(oneStretch([{ at: 0, text: '하나', over: '' }, { at: 5, text: '둘', over: '' }]), null);
  assert.equal(oneStretch([]), null);
});

test('the words are swapped without the spaces around them, and back', () => {
  const box = '밥. 음 맛있었다 끝', added = [{ at: 2, text: ' 음 맛있었다 ', over: '' }];
  const there = swapSpoken(added, '음 맛있었다', '맛있었다.')!;
  const text = box.slice(0, there.start) + '맛있었다.' + box.slice(there.end);
  assert.equal(text, '밥. 맛있었다. 끝');
  const back = swapSpoken(there.added, '맛있었다.', '음 맛있었다')!;
  assert.equal(text.slice(0, back.start) + '음 맛있었다' + text.slice(back.end), box);
  assert.deepEqual(back.added, added);
  assert.equal(swapSpoken(added, '맛있었다', '맛'), null);
});
