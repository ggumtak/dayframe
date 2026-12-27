// AI랑 읽기: the pill on the 관찰일기 tool row and its sheet, 320/360/390 dp, normal and 1.3x text. Invented sample text only.
//   node scripts/preview/run.mjs --shots scripts/preview/diary-handoff-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE);
const back = days => today.subtract({ days }).toString();
const at = '2026-01-01T00:00:00.000Z';
const diary = days => JSON.stringify(Object.fromEntries(days.map(([date, content]) => [date, { date, content, createdAt: at, updatedAt: at }])));
const sample = [
  [back(40), '예전 일기 예시. 비가 와서 천천히 걸었다.'], [back(12), '예전 일기 예시. 새 노트를 샀다.'],
  [back(2), '• 습관 · 물 마시기\n\n회의 전에 조금 긴장했다. 숨을 고르고 물을 마셨다.'],
  [back(1), '산책을 하니 마음이 가벼워졌다.'], [back(0), '아침에 창문을 열었다. 기분이 편했다.'],
];
const start = 'dayframe-diary-observed-from';
const storage = (days = sample, from = back(2)) => ({
  'account-sync/mirror-owner': USER_ID, 'dayframe-diary-section': 'thought',
  'dayframe-diary-entries-v1': diary(days), [start]: from,
  'dayframe-diary-rewrites-v1': JSON.stringify({ [back(1)]: { date: back(1), original: '숨김 원문', rewrite: '숨김 글', createdAt: at, updatedAt: at } }),
});
const size = (width, height = 760) => ({ viewport: { width, height } });
const text13 = largeText.replaceAll('2 * px', '1.3 * px').replaceAll('2 * h', '1.3 * h').replaceAll('2 * size', '1.3 * size').replaceAll('2 * height', '1.3 * height');
const base = { path: '/diary?section=thought', storage: storage(), initScript: rpc + releases };
const open = [{ click: { label: 'AI랑 읽기' } }, { wait: 300 }];

/** Logs the tool row's parts and whether the date and search stayed on the pill's line. */
const row = (oneLine) => ({ measure: async page => {
  const box = async label => page.locator(`[aria-label${label}]`).filter({ visible: true }).first().boundingBox();
  const pill = await box('="AI랑 읽기"'), date = await box('$=" 날짜 선택"'), find = await box('="일기 검색"'), review = await box('="하루 돌아보기"');
  const sameLine = Math.abs(pill.y + pill.height / 2 - find.y - find.height / 2) < 12;
  console.log(JSON.stringify({ width: page.viewportSize().width, review: review?.width, pillEnd: pill.x + pill.width, dateStart: date.x, sameLine }));
  assert.ok(find.x + find.width <= page.viewportSize().width);
  if (oneLine) assert.ok(sameLine, 'date and search moved to a second line');
} });
const catchFile = `(() => {
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = blob => { window.__saved = blob; return make(blob); };
  HTMLAnchorElement.prototype.click = function () { window.__name = this.download; };
})();`;

export default [
  { ...base, ...size(320), name: 'handoff-row-320', steps: [row(false)] },
  { ...base, ...size(360), name: 'handoff-row-360', steps: [row(true)] },
  { ...base, ...size(390), name: 'handoff-row-390', steps: [row(true)] },
  ...[320, 360, 390].map(width => ({ ...base, ...size(width), name: 'handoff-row-past-' + width,
    path: '/diary?section=thought&date=' + back(1) + '&at=1', steps: [row(width === 360 || width === 390)] })),
  ...[320, 360, 390].map(width => ({ ...base, ...size(width), name: `handoff-row-past-${width}-large`, initScript: base.initScript + text13,
    path: '/diary?section=thought&date=' + back(1) + '&at=1', steps: [row(false)] })),
  { ...base, ...size(360), name: 'handoff-sheet', steps: [...open, { expectText: '우정잉 일기 기록은 포함되지 않아요.' }] },
  { ...base, ...size(320), name: 'handoff-sheet-320-large', initScript: base.initScript + text13, steps: open },
  { ...base, ...size(360), name: 'handoff-link', path: '/diary?section=thought&handoff=1', steps: [{ expectText: '우정잉 일기 기록은 포함되지 않아요.' }] },
  { ...base, ...size(360), name: 'handoff-custom', steps: [...open, { click: { text: '직접 선택' } }, { expectText: '담을 첫날' }, { expectText: '담을 마지막 날' }] },
  { ...base, ...size(360), name: 'handoff-start', steps: [...open, { click: { text: '관찰일기 시작일' } }, { expectText: '시작일 지우기' }] },
  // Escape (Back on Android) leaves the calendar first, then the sheet.
  { ...base, ...size(360), name: 'handoff-back', steps: [...open, { click: { text: '관찰일기 시작일' } }, { expectText: '뒤로' },
    { press: 'Escape' }, { expectText: '우정잉 일기 기록은 포함되지 않아요.' }, { wait: 300 }] },
  { ...base, ...size(360), name: 'handoff-closed', steps: [...open, { measure: async page => {
      const checked = await page.getByRole('radio').evaluateAll(all => all.map(el => el.getAttribute('aria-checked')));
      assert.deepEqual(checked, ['true', 'false', 'false', 'false']);
    } }, { press: 'Escape' }, { wait: 600 }, { rejectText: '우정잉 일기 기록은 포함되지 않아요.' }] },
  { ...base, ...size(360), name: 'handoff-cleared', steps: [...open, { click: { text: '관찰일기 시작일' } }, { click: { text: '시작일 지우기' } },
    { expectText: '정하지 않음' }, { expectText: '최근 90일' }] },
  { ...base, ...size(360), name: 'handoff-empty-after-start', storage: storage(sample.slice(0, 2)), steps: open },
  { ...base, ...size(360), name: 'handoff-empty', storage: storage([]), steps: [...open, { expectText: '아직 쓴 기록이 없어요.' }] },
  { ...base, ...size(320), name: 'handoff-long', storage: storage([0, 1, 2].map(n => [back(n), '긴 예시 글이에요. '.repeat(3700)])),
    steps: [...open, { expectText: '기록이 길어 AI가 일부만 읽을 수 있어요. 기간을 1~2개월로 줄여 보세요.' }, { click: { text: '복사' } },
      { expectText: '기록이 길어서 복사할 수 없어요. 파일로 저장해 주세요.' }] },
  // A broken day is named, never shown as a day without writing. A broken diary hands over nothing.
  { ...base, ...size(320), name: 'handoff-day-unreadable', storage: { ...storage(), 'dayframe-diary-entries-v1': JSON.stringify({ ...JSON.parse(diary(sample)), [back(1)]: { version: 9 } }) },
    initScript: base.initScript + catchFile, steps: [...open, { expectText: '1일 치 관찰일기는 읽지 못해서 복사하거나 저장할 내용에 들어가지 않아요.' }] },
  { ...base, ...size(360), name: 'handoff-damaged', storage: { ...storage(), 'dayframe-diary-entries-v1': '{"broken' },
    steps: [...open, { expectText: '저장된 일기 일부를 읽지 못해 복사하거나 저장할 수 없어요. 앱이 지운 것은 없어요.' }] },
  { ...base, ...size(360, 1500), name: 'ai-key-writing', path: '/ai-key', steps: [{ expectText: '언제 AI로 글을 보내나요?' }] },
  { ...base, ...size(320, 1500), name: 'ai-key-writing-320-large', path: '/ai-key', initScript: base.initScript + text13, steps: [{ expectText: '언제 AI로 글을 보내나요?' }] },
  { ...base, ...size(360), name: 'handoff-saved', initScript: base.initScript + catchFile, steps: [...open, { click: { text: '전체 기록' } },
    { click: { text: '파일로 저장' } }, { expectText: '파일을 저장했어요. AI 채팅에 첨부해 주세요.' }, { measure: async page => {
      const { name, text } = await page.evaluate(async () => ({ name: window.__name, text: await window.__saved.text() }));
      assert.equal(name, `일기_${back(40)}_${back(0)}.txt`);
      assert.match(text, /지난 일기[^]*관찰일기[^]*총 5일/);
      assert.doesNotMatch(text, /숨김/);
    } }] },
];
