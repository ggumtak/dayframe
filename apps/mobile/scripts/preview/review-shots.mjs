// Extra shots for reviewing the screens added in the list-and-calendar upgrade.
import { ids } from './fixtures.mjs';

export default [
  { name: 'today', path: '/' },
  { name: 'today-menu', path: '/', steps: [{ click: { label: '더 보기' } }, { wait: 500 }] },
  { name: 'upcoming-year', path: '/upcoming', steps: [{ click: { text: '연' } }, { wait: 600 }] },
  { name: 'habits', path: '/habits' },
  { name: 'habit-overview', path: '/habit/overview' },
  { name: 'habit-overview-month', path: '/habit/overview', steps: [{ click: { text: '월간' } }, { wait: 500 }] },
  { name: 'routines', path: '/routines' },
  { name: 'habit-new', path: '/habit/new' },
  { name: 'settings', path: '/settings' },
  { name: 'appearance', path: '/appearance' },
  { name: 'tab-bar', path: '/tab-bar' },
  { name: 'settings-search', path: '/settings', steps: [{ fill: { label: '설정 검색', value: '알림' } }, { wait: 400 }] },
  { name: 'settings-account', path: '/settings/account' },
  { name: 'settings-today', path: '/settings/today' },
  { name: 'settings-gestures', path: '/settings/gestures' },
  { name: 'settings-focus', path: '/settings/focus' },
  { name: 'settings-reminders', path: '/settings/reminders' },
  { name: 'settings-data', path: '/settings/data' },
  { name: 'settings-keyboard', path: '/settings/keyboard' },
  { name: 'focus-block', path: '/focus-block' },
  { name: 'ai-key', path: '/ai-key' },
  { name: 'ai', path: '/ai' },
  { name: 'app-update', path: '/app-update' },
  { name: 'task-detail', path: '/task/' + ids.detailTask },
];
