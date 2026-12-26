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
const APART = '작성한 글을 실수노트에 따로 저장했어요.';
const fields = {
  plan: { label: '1번 실수 개선 방법', stored: value => value.entries[0].fixPlan, own: value => value.entries.slice(1).map(entry => entry.fixPlan),
    change: text => `value.entries[0].fixPlan = '${text}'; return value;` },
  promise: { label: '다음 주 한 가지 다짐', stored: value => value.reviews[saturday].weeklyCommitment, own: value => value.entries.slice(1).map(entry => entry.rawText),
    change: text => `value.reviews['${saturday}'].weeklyCommitment = '${text}'; return value;` },
};
const theirs = '비 오는 날에는 더 일찍 나서기. '.repeat(70).trim(), later = '눈 오는 날에는 더 일찍 나서기. '.repeat(70).trim();
/** A text without room beside this one arrives between two keys, and typing goes on through seven pauses. */
const long = ({ label, stored, own, change }, { again = false, closed = false } = {}) => async page => {
  let typed = '가방은 전날 밤에 싸 두기. '.repeat(75).trim();
  const box = () => last(page, label);
  const type = async text => { typed += text; await page.keyboard.type(text, { delay: 15 }); };
  await box().click();
  await box().fill(typed);
  await settled(page, mistakes, stored, typed);
  await page.keyboard.press('Control+End');
  await type(' 점심');
  await elsewhere(page, mistakes, change(theirs));
  for (let i = 0; i < 7; i++) {
    await type(' ' + i);
    await page.waitForTimeout(450);
    assert.equal(await box().inputValue(), typed, 'the box keeps what is typed in it');
    if (again && i === 3) await elsewhere(page, mistakes, change(later));
  }
  const kept = again ? later : theirs;
  await settled(page, mistakes, stored, kept);
  await settled(page, mistakes, value => own(value).join('|'), typed);
  if (closed) {
    // Typed right before the app goes away.
    await type(' 끝');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.waitForTimeout(400);
    await settled(page, mistakes, value => own(value).join('|'), typed);
    return;
  }
  await type(' 끝');
  await page.keyboard.press('Escape');
  await box().evaluate(el => el.blur());
  await page.getByText(APART, { exact: true }).waitFor({ timeout: 3000 });
  await settled(page, mistakes, value => own(value).join('|'), typed);
  await page.getByText(kept, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 3000 });
  // A 다짐 stands in the list, after its number.
  await page.getByText(typed).filter({ visible: true }).first().waitFor({ timeout: 3000 });
  await box().scrollIntoViewIfNeeded();
};
/** The entry a long text got is written on, then deleted on the other phone, while typing goes on. Then the box is emptied. */
const shared = ({ label, stored, own, change }, item) => async page => {
  let typed = '가방은 전날 밤에 싸 두기. '.repeat(75).trim();
  const box = () => last(page, label);
  const type = async text => { typed += text; await page.keyboard.type(text, { delay: 15 }); };
  const holds = text => settled(page, mistakes, value => own(value).join('|'), text);
  await box().click();
  await box().fill(typed);
  await settled(page, mistakes, stored, typed);
  await page.keyboard.press('Control+End');
  await type(' 하나');
  await elsewhere(page, mistakes, change(theirs));
  await settled(page, mistakes, stored, theirs);
  await holds(typed);
  await elsewhere(page, mistakes, `value.entries[1].${item} += '\\n다른 폰에서 쓴 줄'; value.entries[1].reviewed = true; return value;`);
  await holds(typed + '\n다른 폰에서 쓴 줄');
  await type(' 둘');
  await holds(typed + '\n다른 폰에서 쓴 줄');
  assert.equal(await box().inputValue(), typed);
  await elsewhere(page, mistakes, 'value.entries.splice(1); return value;');
  await holds('');
  await type(' 셋');
  await holds(typed);
  assert.equal(await box().inputValue(), typed);
  await box().fill('');
  await page.waitForTimeout(700);
  await holds(typed);
  assert.equal(await box().inputValue(), theirs);
  await settled(page, mistakes, stored, theirs);
};
/** Typed, taken back, and another text came in between: the box shows what is stored. */
const undone = async page => {
  const { label, stored } = fields.plan, joined = '전날 보내기\n받는 사람 확인하기';
  await last(page, label).click();
  await last(page, label).fill('전날 보내기!');
  await elsewhere(page, mistakes, "value.entries[0].fixPlan += '\\n받는 사람 확인하기'; return value;");
  await page.waitForTimeout(60);
  await last(page, label).fill('전날 보내기');
  await settled(page, mistakes, stored, joined);
  await page.waitForTimeout(500);
  assert.equal(await last(page, label).inputValue(), joined);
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
const longQuote = quote('하루에 한 번이면 충분하고 못 한 날은 그냥 내일 하면 된다', '이불이 보송보송하면 잠도 잘 온다는 것을 꼭 기억하기로 하자');

const promised = { ...storage, [mistakes]: JSON.stringify({ entries: [note], reviews: {
  [saturday]: { weekSaturday: saturday, weeklyInsight: null, weeklyCommitment: '', organizedAt: null, updatedAt: createdAt } } }) };

export default [
  shot('plan', '/diary?section=mistake', plan),
  shot('plan-long', '/diary?section=mistake', long(fields.plan)),
  shot('plan-again', '/diary?section=mistake', long(fields.plan, { again: true })),
  shot('plan-closed', '/diary?section=mistake', long(fields.plan, { closed: true })),
  shot('promise-long', '/diary?section=mistake', long(fields.promise, { again: true }), { storage: promised }),
  shot('plan-shared', '/diary?section=mistake', shared(fields.plan, 'fixPlan')),
  shot('promise-shared', '/diary?section=mistake', shared(fields.promise, 'rawText'), { storage: promised }),
  shot('undone', '/diary?section=mistake', undone),
  shot('insight', '/diary?section=insight', insight),
  shot('quote', habit, quote('조금씩', '꾸준히')),
  shot('quote-long', habit, longQuote, { viewport: { width: 320, height: 660 } }),
  shot('quote-large', habit, longQuote, { viewport: { width: 320, height: 660 }, initScript: rpc + releases + largeText }),
];
