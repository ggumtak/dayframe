// Extra shots for reviewing the screens added in the list-and-calendar upgrade.
import assert from 'node:assert/strict';
import { Temporal } from '@js-temporal/polyfill';

import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE);
const weekSaturday = today.subtract({ days: today.dayOfWeek % 7 + 1 }).toString();
const summary = '아침에 루틴을 보지 않아 시간이 부족하다고 합리화하며 가장 중요한 일을 저녁까지 미뤘습니다.';
const rawText = '늦게 일어나서 루틴도 안 봤다. 바쁘다고 핑계 대고 저녁에야 자료를 열었다.';
const entries = [summary, '우산을 잊었습니다.', '회의 전에 자료를 공유하지 못했습니다.'].map((aiSummary, i) => ({
  id: 'review-' + i, date: weekSaturday, weekSaturday, aiStatus: 'done', aiOrder: i + 1, aiSummary,
  rawText: i ? aiSummary : rawText, aiCategory: i ? '준비' : '시간 관리', aiRepeated: !i,
  aiRepeatNote: i ? null : '지난주에도 아침 루틴을 건너뛰었습니다.', fixPlan: '', reviewed: i === 2,
}));
const review = {
  path: '/diary?section=mistake', initScript: rpc,
  storage: {
    'account-sync/mirror-owner': USER_ID,
    'dayframe-mistake-notes-v1': JSON.stringify({ entries, reviews: {} }),
  },
};
const tap = label => ({ click: { label } });
const past = [tap('이전 주 복습'), { expectText: '복습 목록' }];
const expand = tap('1번 실수 요약 펼치기, ' + summary);
const collapse = tap('1번 실수 요약 접기, ' + summary);
// largeText scales leaf nodes. The numbered title has an inline span, so double it too.
const largeReview = largeText + `document.addEventListener('DOMContentLoaded', () => {
  const style = document.createElement('style');
  style.textContent = '[dir="auto"]:has(> span) { font-size: 30px !important; line-height: 46px !important; }';
  document.head.appendChild(style);
});`;

export default [
  { name: 'review-summary', ...review, steps: [
    ...past, { snap: 'compact' }, expand, tap('원래 글 보기'), { expectText: rawText }, { snap: 'both' },
    tap('1번 실수 개선 방법'), { fill: { label: '1번 실수 개선 방법', value: '일어나면 루틴부터 확인하기' } },
    collapse, { expectText: rawText }, tap('원래 글 접기'), { expectText: '일어나면 루틴부터 확인하기' },
  ] },
  { name: 'review-summary-large', ...review, viewport: { width: 320, height: 780 },
    initScript: rpc + largeReview, steps: [...past, { scroll: 250 }, { snap: 'compact' }, expand] },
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
  // Every value of an info row is read whole, down to 320 dp and with doubled text. At 360 it stays beside its name.
  ...[[360, ''], [320, ''], [320, largeText]].map(([width, large]) => ({
    name: 'settings-account-' + width + (large && '-large'), path: '/settings/account', viewport: { width, height: 900 },
    initScript: rpc + releases + large, storage: { 'account-sync/mirror-owner': USER_ID }, steps: [{ measure: async page => {
      await page.getByText('마지막 동기화', { exact: true }).first().waitFor({ timeout: 8000 });
      await new Promise(done => setTimeout(done, 300));
      const rows = await page.evaluate(() => [...document.querySelectorAll('[aria-label]')].filter(el => el.children.length === 3
        && /^(이메일|표준 시간대|할 일 · 습관|마지막 동기화|일기 · 개인 기록) /.test(el.ariaLabel)).map(el => {
        const [name, value] = [...el.children].slice(1).map(child => child.getBoundingClientRect()), text = el.children[2];
        return { row: el.ariaLabel, cut: text.scrollWidth > text.clientWidth || value.right > innerWidth || name.right > innerWidth,
          narrow: value.height > 100, beside: Math.abs(name.top + name.bottom - value.top - value.bottom) < 4 };
      }));
      assert.equal(rows.length, 5);
      assert.deepEqual(rows.filter(row => row.cut || row.narrow || (width === 360 && !row.beside)), []);
    } }],
  })),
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
