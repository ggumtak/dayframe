// Run both with and without --dark. Each shot starts in its own signed-in fixture.
import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';

const path = '/diary?section=rewrite';
const tap = label => ({ click: { label } });
const fill = (label, value) => ({ fill: { label, value } });
const today = Temporal.Now.plainDateISO(TIME_ZONE);
const ago = days => today.subtract({ days }).toString();
const original = '발표하다가 말이 꼬였다. 자꾸 생각나서 속상하다.';
const rewrite = '잠깐 멈췄지만 끝까지 해냈다. 고개를 끄덕여 준 동료도 있었다.';
const raw = fill('솔직한 마음', original);
const cover = [raw, tap('내용 가리기'), { expectText: '다르게 보면' }];
const save = [...cover, fill('다시 쓴 글', rewrite), tap('한 줄 남기기'), { expectText: rewrite }];
const day = (n, original, rewrite) => ({
  date: ago(n), original, rewrite, createdAt: ago(n) + 'T13:00:00Z', updatedAt: ago(n) + 'T13:01:00Z',
});
const past = [
  day(1, '비를 맞고 집에 왔다.', '따뜻한 물로 씻으니 금세 몸이 풀렸다.'),
  day(2, '아무것도 하기 싫었다.', '오늘은 산책 한 번이면 충분하다.'),
  { ...day(3, '잠을 설쳤다.', ''), draft: '그래도 고마웠던 건 ' },
  day(4, '하루 종일 일이 밀렸다.', '늦은 점심에도 따뜻한 밥을 먹었다.'),
  day(6, '버스를 놓쳤다.', '한 정거장 걸으며 노을을 봤다.'),
  day(11, '피곤하다.', '일찍 잠자리에 들 수 있어 좋다.'),
];
const second = { ...day(1, '버스를 놓쳤다.', '걸어오면서 노을을 봤다.'), id: 'second', createdAt: ago(1) + 'T14:00:00Z' };
const third = { ...day(1, '약속이 취소됐다.', '책 한 권을 다 읽었다.'), id: 'third', createdAt: ago(1) + 'T15:00:00Z' };
const prior = today.subtract({ days: 1 });
const priorLabel = `${prior.year === today.year ? '' : prior.year + '년 '}${prior.month}월 ${prior.day}일`;
const yesterday = path + '&date=' + ago(1);
const storage = {
  'account-sync/mirror-owner': USER_ID,
  'dayframe-diary-rewrites-v1': JSON.stringify(Object.fromEntries(past.map(row => [row.date, row]))),
};
const withMore = (...more) => ({
  ...storage,
  'dayframe-diary-rewrites-v1': JSON.stringify({ ...JSON.parse(storage['dayframe-diary-rewrites-v1']),
    [ago(1)]: { ...past[0], more } }),
});
const multi = withMore(second, third);
const narrow = { width: 320, height: 660 };
const happiness = '따뜻한 밥 한 끼와 저녁 산책';
const happinessLabel = '오늘의 행복 기준';
const line = { text: happiness, updatedAt: ago(1) + 'T17:00:00Z' };
const withLine = {
  ...multi,
  'dayframe-diary-rewrites-v1': JSON.stringify({ ...JSON.parse(multi['dayframe-diary-rewrites-v1']),
    [ago(1)]: { ...past[0], more: [second, third], happiness: line } }),
};
const reveal = [tap('2번째 글 원래 글 보기'), { expectText: second.original }, { expectText: '다시 가리기' }];
const lineOnly = [fill(happinessLabel, happiness), { press: 'Enter' }, { expectText: '최근 7일' }];

export default [
  { name: 'rewrite-empty', path, steps: [{ expectText: '있는 그대로' }] },
  { name: 'rewrite-raw', path, steps: [raw] },
  { name: 'rewrite-covered', path, steps: cover },
  { name: 'rewrite-cover-sweep', path, steps: [
    raw, { ...tap('내용 가리기'), noSettle: true }, { wait: 110, noSettle: true }, { snap: 'mid' },
    { wait: 450 }, { expectText: '다르게 보면' },
  ] },
  { name: 'rewrite-editor-reveal', path, steps: [
    ...cover, tap('원래 글 보기'), { expectText: original }, { snap: 'shown' }, tap('다시 가리기'), { expectText: '원래 글 보기' },
  ] },
  { name: 'rewrite-gratitude', path, steps: [
    ...cover, tap('고마웠던 건'), { expectText: '수도꼭지 틀면 따뜻한 물 나오지?' }, { snap: 'first' },
    tap('고마웠던 건'), { expectText: '시키면 따끈한 밥이 문 앞까지 오지?' },
  ] },
  { name: 'rewrite-revealed-in-place', path: yesterday, storage: multi, steps: reveal },
  { name: 'rewrite-revealed-narrow', path: yesterday, storage: multi, viewport: narrow, steps: reveal },
  { name: 'rewrite-recovered', path: yesterday, storage: multi, steps: [
    ...reveal, tap('다시 가리기'), { expectText: second.rewrite }, { expectText: '원래 글 보기' },
  ] },
  { name: 'rewrite-happiness-empty', path, steps: [...save, { expectText: happinessLabel }] },
  { name: 'rewrite-happiness-filled', path, steps: [...save, fill(happinessLabel, happiness), { press: 'Enter' }] },
  { name: 'rewrite-happiness-only', path, steps: lineOnly },
  { name: 'rewrite-happiness-narrow', path, viewport: narrow, steps: lineOnly },
  { name: 'rewrite-happiness-past', path: yesterday, storage: withLine,
    steps: [{ expectText: happinessLabel }, { scroll: 900 }] },
  { name: 'rewrite-happiness-archive', path, storage: withLine,
    steps: [tap('다시 쓴 글 모아보기'), { expectText: happiness }] },
  { name: 'rewrite-saved', path, steps: save },
  { name: 'rewrite-past', path: path + '&date=' + ago(1), storage, steps: [{ expectText: past[0].rewrite }] },
  { name: 'rewrite-add-second', path: yesterday, storage, steps: [
    tap('하나 더 쓰기'), fill('솔직한 마음', second.original), tap('내용 가리기'), fill('다시 쓴 글', second.rewrite),
    { snap: 'covered' }, tap('한 줄 남기기'), { expectText: past[0].rewrite }, { expectText: second.rewrite },
  ] },
  { name: 'rewrite-three', path: yesterday, storage: multi,
    steps: [past[0], second, third].map(item => ({ expectText: item.rewrite })) },
  { name: 'rewrite-edit-middle', path: yesterday, storage: multi, steps: [
    tap('2번째 글 수정'), fill('다시 쓴 글', '천천히 걸으며 노을을 봤다.'), { snap: 'editing' },
    tap('수정 저장'), { expectText: '천천히 걸으며 노을을 봤다.' }, { expectText: third.rewrite },
    tap('2번째 글 원래 글 보기'), { expectText: second.original }, { snap: 'original' }, tap('다시 가리기'),
  ] },
  { name: 'rewrite-delete-middle', path: yesterday, storage: multi, steps: [
    tap('2번째 글 더 보기'), tap('이 글 삭제'), { expectText: '이 글을 삭제할까요?' }, { snap: 'confirm' },
    tap('삭제'), { expectText: past[0].rewrite }, { expectText: third.rewrite }, { expectText: '다시 쓴 글 · 2' },
  ] },
  { name: 'rewrite-delete-day', path: yesterday, storage: multi, steps: [
    tap('더 보기'), tap('이 날짜 기록 삭제'), { expectText: `${priorLabel} 기록 3개를 모두 삭제할까요?` },
  ] },
  { name: 'rewrite-two-narrow', path: yesterday, storage: withMore(second), viewport: narrow,
    steps: [{ expectText: second.rewrite }] },
  { name: 'rewrite-resume', path: path + '&date=' + ago(3), storage, steps: [{ expectText: '다르게 보면' }] },
  { name: 'rewrite-week', path, storage: multi, steps: [{ expectText: '최근 7일 · 4일' }, { expectText: third.rewrite }] },
  { name: 'rewrite-archive', path, storage: multi, steps: [
    tap('다시 쓴 글 모아보기'), { expectText: past[0].rewrite }, { expectText: second.rewrite }, { expectText: past[1].rewrite },
  ] },
  { name: 'rewrite-private-search', path, storage: multi, steps: [
    tap('더 보기'), tap('우정잉 일기 검색'), fill('다시 쓴 글 검색', '비를 맞고'), { expectText: '일치하는 글이 없어요.' },
  ] },
  { name: 'rewrite-pretend', path, viewport: narrow, steps: [
    ...cover, tap('그냥 우기기'), tap('한 줄 남기기'), { expectText: '오늘은 정말 최고로 행복했다!' },
  ] },
  { name: 'rewrite-narrow', path, viewport: narrow, steps: [...cover, tap('고마웠던 건')] },
  { name: 'rewrite-calendar', path, storage, steps: [
    { measure: page => page.locator('[aria-label$=" 날짜 선택"]').first().click({ timeout: 3000 }) },
    { expectText: '날짜 선택' },
  ] },
  { name: 'rewrite-day-review', path: '/diary?section=thought&review=1&date=' + ago(0),
    steps: [{ expectText: '우정잉 일기 쓰기' }, { snap: 'cue' }, tap('우정잉 일기 쓰기'), { expectText: '있는 그대로' }] },
  { name: 'rewrite-recover', path, steps: [
    ...save, tap('원래 글 보기'), { expectText: original }, { snap: 'original' }, tap('다시 가리기'), { expectText: rewrite },
  ] },
  { name: 'rewrite-confirm', path: path + '&date=' + ago(1), storage, steps: [
    tap('더 보기'), tap('이 날짜 기록 삭제'), { expectText: '원래 글과 다시 쓴 글이 모두 삭제돼요.' },
  ] },
];
