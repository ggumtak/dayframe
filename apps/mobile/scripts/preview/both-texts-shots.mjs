// The same 실수노트, 깨달음 or 응원 문구 written on another phone too, before this one synced or while its box is open.
//   node scripts/preview/run.mjs --shots scripts/preview/both-texts-shots.mjs --out scripts/preview/out/both-texts/light [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const createdAt = '2026-12-10T02:00:00.000Z';
const today = Temporal.Now.plainDateISO(TIME_ZONE);
const saturday = today.add({ days: (6 - today.dayOfWeek + 7) % 7 }).toString();
const insights = 'dayframe-insights-v1', mistakes = 'dayframe-mistake-notes-v1', habits = 'dayframe-habit-meta-v1';
const note = {
  id: 'm1', date: today.toString(), rawText: '회의 자료를 늦게 보냈다.', weekSaturday: saturday, createdAt, updatedAt: createdAt, aiStatus: 'pending',
  aiSummary: null, aiCategory: null, aiOrder: null, aiRepeated: false, aiRepeatNote: null, aiOrganizedAt: null, fixPlan: '전날 보내기', reviewed: false,
};
const storage = {
  'account-sync/mirror-owner': USER_ID,
  [insights]: JSON.stringify([{ id: 'i1', kind: 'insight', text: '걸으면 생각이 정리된다.', createdAt }]),
  [mistakes]: JSON.stringify({ entries: [note], reviews: {} }),
  [habits]: JSON.stringify({ [ids.weeklyHabit]: { emoji: '🛏️', quote: '천천히' } }),
};
const row = (page, key) => page.evaluate(name => window.previewRecord(name)?.payload, key);
/** Another phone's save. Its answer comes at once with `sync`, or with this phone's next save. */
const elsewhere = (page, key, change, sync = true) => page.evaluate(([name, source, now]) => {
  const next = new Function('value', source)(structuredClone(window.previewRecord(name).payload));
  if (now) window.previewRecordChange(name, next);
  else Object.assign(window.previewRecord(name), { revision: window.previewRecord(name).revision + 1, payload: next });
}, [key, change, sync]);
const settled = async (page, key, read, expected) => {
  for (let i = 0; i < 40; i++) {
    const server = await row(page, key), local = await page.evaluate(name => JSON.parse(localStorage.getItem(name)), key);
    if (read(server) === expected && read(local) === expected) return;
    await page.waitForTimeout(150);
  }
  assert.equal(read(await row(page, key)), expected);
};
const shot = (name, path, measure, rest = {}) => ({
  name: 'both-texts-' + name, path, storage, viewport: { width: 360, height: 780 }, initScript: rpc + releases,
  steps: [{ wait: 1500 }, { measure }, { wait: 300 }], ...rest,
});
const last = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const save = page => page.getByRole('button', { name: '저장', exact: true }).filter({ visible: true }).last().click();

const plan = async page => {
  const label = '1번 실수 개선 방법';
  await last(page, label).click();
  await last(page, label).fill('전날 보내기');
  await page.keyboard.press('End');
  await page.keyboard.type(' 점심 전에', { delay: 20 });
  // Arrives between two keys, before the box saved itself.
  await elsewhere(page, mistakes, "value.entries[0].fixPlan += '\\n받는 사람 확인하기'; return value;");
  await page.waitForTimeout(100);
  await page.keyboard.type(' 꼭', { delay: 20 });
  await settled(page, mistakes, value => value.entries[0].fixPlan, '전날 보내기 점심 전에 꼭\n받는 사람 확인하기');
  assert.equal(await last(page, label).inputValue(), '전날 보내기 점심 전에 꼭\n받는 사람 확인하기');
  await page.keyboard.press('Escape');
};
const insight = async page => {
  await page.getByLabel('깨달음: 걸으면 생각이 정리된다.', { exact: true }).click();
  await last(page, '내용 고치기').fill('아침에 걸으면 생각이 정리된다.');
  await elsewhere(page, insights, "value[0].text = '비 오는 날 걸으면 생각이 정리된다.'; return value;", false);
  await save(page);
  await settled(page, insights, value => value.map(item => item.text).join('|'), '아침에 걸으면 생각이 정리된다.\n비 오는 날 걸으면 생각이 정리된다.');
};
const quote = (mine, theirs) => async page => {
  await page.getByText('“천천히”', { exact: true }).filter({ visible: true }).waitFor();
  await page.getByLabel(/아이콘/).filter({ visible: true }).first().click();
  await last(page, '응원 문구').fill(mine);
  await elsewhere(page, habits, `value['${ids.weeklyHabit}'].quote = '${theirs}'; return value;`);
  await page.waitForTimeout(600);
  await save(page);
  const both = mine + ' / ' + theirs;
  await settled(page, habits, value => value[ids.weeklyHabit].quote, both);
  await page.getByText('“' + both + '”', { exact: true }).filter({ visible: true }).waitFor();
  // Opened again, the box holds all of it and typing goes on.
  await page.getByLabel(/아이콘/).filter({ visible: true }).first().click();
  assert.equal(await last(page, '응원 문구').inputValue(), both);
  await page.getByRole('button', { name: '취소', exact: true }).filter({ visible: true }).last().click();
};
const habit = '/habit/' + ids.weeklyHabit;
const long = quote('하루에 한 번이면 충분하고 못 한 날은 그냥 내일 하면 된다', '이불이 보송보송하면 잠도 잘 온다는 것을 꼭 기억하기로 하자');

export default [
  shot('plan', '/diary?section=mistake', plan),
  shot('insight', '/diary?section=insight', insight),
  shot('quote', habit, quote('조금씩', '꾸준히')),
  shot('quote-long', habit, long, { viewport: { width: 320, height: 660 } }),
  shot('quote-large', habit, long, { viewport: { width: 320, height: 660 }, initScript: rpc + releases + largeText }),
];
