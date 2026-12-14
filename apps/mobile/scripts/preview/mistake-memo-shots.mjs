import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';

const path = '/diary?section=mistake';
const today = Temporal.Now.plainDateISO(TIME_ZONE);
const last = today.subtract({ days: today.dayOfWeek % 7 + 1 });
const title = `${last.year === today.year ? '' : last.year + '년 '}${last.month}월 ${last.day}일 (토)`;
const previous = '약속 전날에 출발 시간 확인하기';
const legacy = '회의 전에 자료 공유하기\n하루를 마치기 전에 내일 일정 확인하기';
const rawText = '친구를 만나러 나갈 때 버스 배차 간격을 확인하지 않아서 약속에 늦었다.';
const storage = {
  'account-sync/mirror-owner': USER_ID,
  'dayframe-mistake-memo-v1': JSON.stringify(legacy),
  'dayframe-mistake-weekly-memos-v1': JSON.stringify({
    [last.subtract({ weeks: 2 })]: { content: '발표 전날 리허설하기' },
    [last.subtract({ weeks: 1 })]: { content: '' },
    [last]: { content: previous },
  }),
  'dayframe-mistake-notes-v1': JSON.stringify({ entries: [{
    id: 'late', date: last.toString(), weekSaturday: last.toString(), rawText,
    aiStatus: 'done', aiSummary: '버스 시간을 놓쳐 약속에 늦었다.', aiCategory: '시간관리',
    fixPlan: '출발 전에 배차 간격 확인하기',
  }], reviews: {} }),
};
const tap = label => ({ click: { label } });
const folded = [{ expectText: '기억해 둘 점' }, { expectText: '지난 메모' }];
const opened = [...folded, tap('지난 메모 3개'), { expectText: '이전 메모' }, { expectText: previous }];
const past = [...opened, tap(title + ' 메모'), { expectText: '이 주 메모' }, { expectText: previous }];
const viewport = { width: 320, height: 660 };

export default [
  { name: 'mistake-memo-current', path, storage, steps: folded },
  { name: 'mistake-memo-history', path, storage, steps: opened },
  { name: 'mistake-memo-past', path, storage, steps: past },
  { name: 'mistake-memo-narrow', path, storage, viewport, steps: [...opened, { scroll: 350 }] },
  { name: 'mistake-memo-original', path, storage, viewport, steps: [
    ...past, { click: { text: '버스 시간을 놓쳐' } }, { expectText: rawText },
  ] },
  { name: 'mistake-memo-edit', path, storage, steps: [
    ...past, tap('이 주 메모'), { fill: { label: '이 주 메모', value: '지난주에 새로 쓴 메모' } },
    tap('다음 주 복습'), ...folded, tap('지난 메모 3개'), { expectText: '지난주에 새로 쓴 메모' },
  ] },
];
