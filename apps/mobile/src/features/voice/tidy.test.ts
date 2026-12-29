import assert from 'node:assert/strict';
import { test } from 'node:test';

import { oneStretch, swapSpoken, tidyFits, worthTidying } from './tidy.ts';

test('two or three words are not worth tidying', () => {
  assert.equal(worthTidying('음 졸려'), false);
  assert.equal(worthTidying('음 어 뭐 그냥 그래'), true);
});

test('only filler, repeats, corrections and punctuation may differ', () => {
  for (const [spoken, tidy] of [
    ['음 지금 세 시 이십 분이고 어 그 카페에 앉아 있는데 뭐 딱히 하는 건 없고 그냥 창밖 보고 있어',
      '지금 세 시 이십 분이고 카페에 앉아 있는데 딱히 하는 건 없고 그냥 창밖 보고 있어.'],
    ['오전 아홉 시 아니 열 시 십 분 그러니까 방금 일어났는데 몸이 좀 무겁고 음 어제 늦게 잔 것 때문인 것 같기도 해',
      '오전 열 시 십 분, 방금 일어났는데 몸이 좀 무겁고 어제 늦게 잔 것 때문인 것 같기도 해.'],
    ['약간 불안한 것 같다 뭐 때문인지는 모르겠는데 그 뭐지 가슴이 좀 답답하고 막 손에 땀이 나',
      '약간 불안한 것 같다. 뭐 때문인지는 모르겠는데 가슴이 좀 답답하고 손에 땀이 나.'],
    ['민수가 아까 그 말 했을 때 솔직히 좀 짜증 났어 근데 근데 티는 안 냈고 음 그냥 웃었어',
      '민수가 아까 그 말 했을 때 솔직히 좀 짜증 났어. 근데 티는 안 냈고 그냥 웃었어.'],
    ['그 사람 표정이 막 굳어 있길래 내가 뭐 잘못했나 싶었는데 어 나중에 보니까 그냥 피곤한 거였대',
      '그 사람 표정이 굳어 있길래 내가 뭐 잘못했나 싶었는데, 나중에 보니까 그냥 피곤한 거였대.'],
    ['진짜 진짜 싫었다 회의가 어 두 시간 아니 세 시간 가까이 했는데 결론이 없었어',
      '진짜 진짜 싫었다. 회의가 세 시간 가까이 했는데 결론이 없었어.'],
    ['음 어 뭐 그냥 그래',
      '그냥 그래.'],
    ['엄마한테 전화했는데 음 엄마가 좀 목소리가 안 좋았고 그래서 어 걱정이 되긴 하는데 뭐 별일 아니라고 하셔서 일단 끊었어요',
      '엄마한테 전화했는데 엄마가 좀 목소리가 안 좋았고 그래서 걱정이 되긴 하는데, 별일 아니라고 하셔서 일단 끊었어요.'],
    ['막 도착했어 집에 일곱 시 사십오 분이고 비를 좀 맞아서 어 양말이 젖었고 기분이 별로야',
      '막 도착했어. 집에 일곱 시 사십오 분이고 비를 좀 맞아서 양말이 젖었고 기분이 별로야.'],
    ['그 있잖아 그 뭐지 지난번에 봤던 영화 그거 생각이 자꾸 나는데 음 제목은 기억이 안 나',
      '지난번에 봤던 영화 그거 생각이 자꾸 나는데 제목은 기억이 안 나.'],
    ['여섯 시에 그러니까 여섯 시쯤에 운동 가려고 했는데 안 갔고 음 안 간 게 좀 찔리는데 또 엄청 후회되는 건 아니야',
      '여섯 시쯤에 운동 가려고 했는데 안 갔고, 안 간 게 좀 찔리는데 또 엄청 후회되는 건 아니야.'],
    ['개빡쳤어 진짜 택배가 또 안 왔어 세 번째야 세 번째 어 고객센터는 전화도 안 받고',
      '개빡쳤어. 진짜 택배가 또 안 왔어. 세 번째야, 세 번째. 고객센터는 전화도 안 받고.'],
    ['지수랑 지우가 왔는데 지우가 아니 지수가 케이크를 사 왔고 초코였고 음 맛있었어 두 조각 먹었어',
      '지수랑 지우가 왔는데 지수가 케이크를 사 왔고 초코였고 맛있었어. 두 조각 먹었어.'],
    ['열 시 십 분 어 아니 음 이십 분에 갔다', '열 시 이십 분에 갔다.'],
    ['띄어 쓰기만 달라요', '띄어쓰기만 달라요.'],
  ]) assert.equal(tidyFits(spoken, tidy), true, tidy);
});

test('a "no", a doubt or any other word is never gone, and none is new', () => {
  for (const [spoken, tidy] of [
    ['오늘은 약 안 먹었다', '오늘은 약 먹었다.'], ['오늘 오전 열 시', '네.'], ['어제 잠을 못 잤어', '어제 잠을 잤어.'], ['먹지 않았어', '먹었어.'],
    ['좀 아픈 것 같아', '아픈 것 같아.'], ['좀 아픈 것 같아', '좀 아파.'], ['약이 하나도 없어', '약이 하나도.'],
    ['약 먹었어 아니 안 먹었어', '안 먹었어.'], ['안 먹었어 아니 먹었어', '안 먹었어.'], ['안 먹었어 아니 먹었어', '먹었어.'],
    ['친구랑 싸웠다 아니 화가 났다', '화가 났다.'], ['사실이 아니 괜찮아', '사실이 괜찮아.'],
    ['뭐 때문인지 모르겠어', '때문인지 모르겠어.'], ['내가 뭐 잘못했나', '내가 잘못했나.'], ['오늘 뭐 했는지 몰라', '오늘 했는지 몰라.'],
    ['막 도착했어', '도착했어.'], ['그 사람 봤어', '사람 봤어.'], ['이거 뭐지 하고 봤어', '이거 하고 봤어.'], ['돈이 있잖아 그래서 샀어', '돈이 그래서 샀어.'],
    ['번호가 삼 삼 오', '번호가 삼 오.'], ['밥 먹었어 그러니까 밥 먹지', '밥 먹지.'], ['이제 자야겠다', '자야겠다.'], ['약간 불안해', '불안해.'],
    ['안자 있었다', '앉아 있었다.'], ['세 시에 갔다', '3시에 갔다.'], ['비가 왔다 그리고 잤다', '잤다. 비가 왔다.'], ['맛있었다', '맛있었다 🙂'],
  ]) assert.equal(tidyFits(spoken, tidy), false, tidy);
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
