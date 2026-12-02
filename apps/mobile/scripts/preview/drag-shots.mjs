// 오늘 in list-habit mode (오늘 화면 습관 표시 = 할 일 목록): tasks and habit rows in one sortable list, at rest, while a
// habit row is held and dragged up among the tasks, and after the drop (직접 정렬). Run light and with --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/drag-shots.mjs --out <dir> [--dark]
import { USER_ID } from './fixtures.mjs';

const storage = {
  'account-sync/mirror-owner': USER_ID,
  'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: 'list' }),
};
const drag = (release) => ({ drag: { text: '독서 20분', dx: 0, dy: -190, steps: 12, hold: 600, release }, noSettle: !release });

export default [
  { name: 'today-mixed', path: '/', storage },
  { name: 'today-mixed-dragging', path: '/', storage, steps: [{ scroll: 250 }, drag(false), { wait: 250, noSettle: true }] },
  { name: 'today-mixed-dropped', path: '/', storage, steps: [{ scroll: 250 }, drag(true), { wait: 900 }] },
  { name: 'today-mixed-360', path: '/', storage, viewport: { width: 360, height: 760 } },
];
