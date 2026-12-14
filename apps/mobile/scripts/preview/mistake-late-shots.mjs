import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';

const path = '/diary?section=mistake';
const today = Temporal.Now.plainDateISO(TIME_ZONE);
const saturday = today.subtract({ days: today.dayOfWeek % 7 + 1 });
const year = saturday.year === today.year ? '' : `${saturday.year}년 `;
const cue = `지난 복습 남음 · ${year}${saturday.month}월 ${saturday.day}일 (토) · 2개`;
const tap = label => ({ click: { label } });
const notes = ['회의 자료를 미리 공유하지 못했다.', '장바구니를 두고 나왔다.', '약속 시간에 늦었다.'];
const entries = notes.map((rawText, index) => {
  const date = saturday.subtract({ days: 5 - index }).toString();
  const createdAt = date + 'T10:00:00Z';
  return {
    id: 'late-' + index, date, rawText, weekSaturday: saturday.toString(), createdAt, updatedAt: createdAt,
    aiStatus: 'pending', aiSummary: null, aiCategory: null, aiOrder: null, aiRepeated: false,
    aiRepeatNote: null, aiOrganizedAt: null, fixPlan: '', reviewed: index === 2,
  };
});
const seed = entries => ({
  'account-sync/mirror-owner': USER_ID,
  'dayframe-mistake-notes-v1': JSON.stringify({ entries, reviews: {} }),
});
const storage = seed(entries);
const steps = [{ expectText: cue }];

export default [
  { name: 'mistake-late-current', path, storage, steps },
  { name: 'mistake-late-edit', path, storage, steps: [
    tap(cue), { expectText: '지난 복습' }, tap('1번 실수 개선 방법'),
    { fill: { label: '1번 실수 개선 방법', value: '회의 전날 자료를 공유하기' } },
  ] },
  { name: 'mistake-late-done', path, storage: seed(entries.map(entry => ({ ...entry, reviewed: true }))),
    steps: [{ expectText: '이번 주에 기록한 실수가 없습니다' }] },
  { name: 'mistake-late-narrow', path, storage, steps, viewport: { width: 320, height: 660 } },
];
