import ai from './ai-shots.mjs';
import workout from './workout-shots.mjs';
import { USER_ID } from './fixtures.mjs';

const mirror = (key, payload) => ({
  ['account-sync/base/' + USER_ID + '/' + key]: JSON.stringify({ record_key: key, revision: 1, payload }),
});
const ask = ai.find(shot => shot.name === 'ai-ask-preview');
const recovery = { name: 'record-access', path: '/ai', storage: {
    ...mirror('dayframe-overdue-previous-v1', { version: 1, tasks: [{ id: USER_ID, original: '2026-01-01', stamp: '2026-01-02' }] }),
    ...mirror('dayframe-cleared-previous-v1', { version: 1, name: 'A', log_date: '2026-01-01', habit_id: USER_ID }),
  } };
export default [
  ...workout.filter(shot => ['workout-360-history', 'workout-360-keyboard', 'workout-cards'].includes(shot.name)),
  { name: 'day-recovery', path: '/settings/today', storage: {
    ...mirror('dayframe-day-previous-v1', { version: 1, frames: [{ before: {
      calendar: { custom: [{ id: 'x', label: 'A' }], kinds: {}, week: {}, auto: [] }, assignments: {},
    }, changes: [{ source: 'x' }] }] }),
  }, steps: [{ click: { text: '하루 유형 관리' } }] },
  recovery,
  { ...recovery, name: 'restore-confirm', steps: [{ click: { text: '할 일 1개 원래 날짜로' } }] },
  ...ai.filter(shot => shot.name === 'ai-ask-delete-list-confirm'),
  { name: 'record-picker', path: '/assistant', steps: [...ask.steps, { click: { label: '기록' } }] },
  { name: 'rotation-large', path: '/workout', viewport: { width: 360, height: 760 }, deviceScaleFactor: 1, storage: {
    ...mirror('dayframe-workout-previous-v1', { version: 2, previous: { rows: [null] } }),
    ['local/workout-v1/' + USER_ID + '/dayframe-workout-v1']: JSON.stringify({
      version: 1, revision: 2, base: { version: 1, rows: Array.from({ length: 120 }, (_, i) => ({
        id: 'r' + i, name: 'A ' + i, start: 0, end: 0,
        blocks: Array.from({ length: 24 }, (_, j) => [['B ' + j, [['', '1', 0, false], ['', '2', 0, false]]]]),
      })) },
    }),
  } },
  { name: 'rotation-recovery', path: '/workout', storage: {
    ...mirror('dayframe-workout-previous-v1', { version: 1, revision: 0, previous: { version: 1, rows: [] } }),
    ['local/workout-v1/' + USER_ID + '/dayframe-workout-v1']: JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows: [] } }),
  } },
];
