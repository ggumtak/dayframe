// The tasks-area fixes on screen: tomorrow on 할 일 with its repeat previews, quick add on tomorrow with a time typed
// without a date, and the AI 자유 부탁 screen with its pinned input. Light and --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/audit-shots.mjs --out <dir> [--dark]
import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE);
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
const titleLabel = `할 일, 오늘, ${today.month}월 ${today.day}일 ${WEEKDAYS[today.dayOfWeek - 1]}요일`;
const storage = {
  'account-sync/mirror-owner': USER_ID,
  'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: 'list' }),
};
const tomorrow = { drag: { label: titleLabel, dx: -170, dy: 0, steps: 10, release: true } };
const KEY = 'sk-ant-api03-preview' + 'x'.repeat(60) + 'abcd';

export default [
  { name: 'audit-tomorrow-repeats', path: '/', storage, steps: [tomorrow, { wait: 600 }, { scroll: 500 }] },
  { name: 'audit-quickadd-tomorrow', path: '/', storage, steps: [
    tomorrow, { wait: 600 }, { click: { label: '할 일 빠른 추가' } }, { fill: { label: '할 일 입력', value: '3시 회의' } }, { wait: 400 },
  ] },
  { name: 'audit-ai-ask', path: '/assistant', steps: [
    { click: { label: '먼저 AI 연결 키를 저장해 주세요' } }, { fill: { label: 'AI 연결 키', value: KEY } }, { click: { label: '저장' } },
    { wait: 300 }, { click: { label: '뒤로' } }, { fill: { label: '무엇을 도와드릴까요?', value: '내일 할 일 정리해 줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
  ] },
];
