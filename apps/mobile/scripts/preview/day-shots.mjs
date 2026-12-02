// 할 일 as a per-date view: today, tomorrow (habits shown, not checked in), yesterday (checked in after the fact), the
// date picker, 360 dp, the calendar of 출근 / 쉬는 날, the 습관 tab's view filter and its settings. Light and --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/day-shots.mjs --out <dir> [--dark]
import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE);
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
const spoken = (date) => `${date.month}월 ${date.day}일 ${WEEKDAYS[date.dayOfWeek - 1]}요일`;
const titleLabel = `할 일, 오늘, ${spoken(today)}`;
const storage = {
  'account-sync/mirror-owner': USER_ID,
  'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: 'list' }),
};
const swipe = (dx) => ({ drag: { label: titleLabel, dx, dy: 0, steps: 10, release: true } });
const SMALL = { width: 360, height: 760 };

export default [
  { name: 'day-today', path: '/', storage },
  { name: 'day-tomorrow', path: '/', storage, steps: [swipe(-170), { wait: 600 }] },
  { name: 'day-yesterday', path: '/', storage, steps: [swipe(170), { wait: 600 }] },
  { name: 'day-picker', path: '/', storage, steps: [{ click: { label: `${spoken(today)}, 날짜 고르기` } }, { wait: 500 }] },
  { name: 'day-360', path: '/', storage, viewport: SMALL },
  { name: 'day-360-tomorrow', path: '/', storage, viewport: SMALL, steps: [swipe(-150), { wait: 600 }] },
  { name: 'day-kinds', path: '/', storage, steps: [{ hold: { label: '오늘은 출근하는 날' } }, { wait: 600 }] },
  { name: 'habits-filter-rest', path: '/habits', storage, steps: [{ click: { label: '쉬는 날 습관 보기' } }, { wait: 300 }] },
  { name: 'settings-today', path: '/settings/today', storage },
];
