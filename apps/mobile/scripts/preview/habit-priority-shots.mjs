import { ids, USER_ID } from './fixtures.mjs';

const id = i => '00000000-0000-4000-8005-00000000000' + i;
const mix = {
  [id(1)]: { priority: 2, emoji: '💧' },
  [id(2)]: { priority: 3 },
  [id(3)]: { priority: 2 },
  [id(4)]: { priority: 1 },
  [id(7)]: { priority: 1 },
};
const click = label => ({ click: { label } });
// 우선순위 is a line of 추가 설정 on 새 습관 and of 습관 설정 on the habit's page.
const line = name => ({ measure: page => page.locator(`[aria-label^="${name}, "]`).filter({ visible: true }).first().click({ timeout: 5000 }) });
const inForm = [line('추가 설정'), line('우선순위')];

export default [320, 360].flatMap(width => {
  const shot = (name, path, meta = mix, position = 'top', storage = {}, steps) => ({
    name: name + '-' + width, path, viewport: { width, height: 800 }, steps,
    storage: {
      'account-sync/mirror-owner': USER_ID,
      'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: position }),
      'dayframe-habit-meta-v1': JSON.stringify(meta),
      ...storage,
    },
  });
  return [
    shot('habits-none', '/habits', {}),
    shot('today-none', '/', {}),
    shot('list-none', '/', {}, 'list'),
    shot('habits', '/habits'),
    shot('today', '/'),
    shot('priority-sort', '/', mix, 'list', { 'dayframe-today-sort': 'priority' }),
    shot('priority-group', '/', mix, 'list', { 'dayframe-today-group': 'priority' }),
    shot('manual', '/', mix, 'top', { 'dayframe-habit-order-v1': JSON.stringify([1, 2, 3, 4, 7].map(id)) }),
    shot('panel', '/?view=list&overview=1&at=1'),
    shot('detail', '/habit/' + ids.detailHabit, mix, 'top', {}, [line('습관 설정'), line('우선순위')]),
    shot('form', '/habit/new', {}, 'top', {}, [...inForm, click('우선순위 높음')]),
    shot('batch', '/habits', mix, 'top', {}, [
      click('습관 메뉴'), { wait: 450 }, click('여러 개 선택'), { wait: 450 },
      { click: { text: '모두 선택' } },
      { snap: 'mixed' }, click('우선순위 높음'),
    ]),
    shot('runner', '/habits?remaining=1&at=1', mix, 'top', {}, [{ click: { text: '차례로 시작' } }]),
    shot('shortcut', '/habits', {}, 'top', {}, [{ press: 'ArrowDown' }, { press: 'Shift+1' }]),
    { ...shot('large', '/habit/new', mix, 'top', {}, inForm), initScript: `
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = '[role="radio"] [dir="auto"] { font-size: 17px !important; line-height: 24px !important; }';
        document.head.appendChild(style);
      });` },
    shot('menu', '/habits', mix, 'top', {}, [{ press: 'ArrowDown' }, { press: 'm' }, { wait: 500 }]),
  ];
});
