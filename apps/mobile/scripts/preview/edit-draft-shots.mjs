// Leaving a 깨달음, 다짐 or 실수노트 edit without 저장 keeps the text for the next time and leaves the entry alone.
//   node scripts/preview/run.mjs --shots scripts/preview/edit-draft-shots.mjs --out scripts/preview/out/edit-draft/light [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { checkPair, tab } from './notebooks.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const RESUMED = '지난번에 수정하다 저장 안 한 글이에요.';
const createdAt = '2026-12-10T02:00:00.000Z';
const today = Temporal.Now.plainDateISO(TIME_ZONE);
const saturday = today.add({ days: (6 - today.dayOfWeek + 7) % 7 }).toString();
const insights = 'dayframe-insights-v1', mistakes = 'dayframe-mistake-notes-v1', drafts = 'dayframe-edit-drafts-v1';
const marker = 'account-sync/local/' + USER_ID + '/dayframe-active-resolution-v1';
const rows = [
  { id: 'i1', kind: 'insight', text: '걸으면 생각이 정리된다.', createdAt },
  { id: 'r1', kind: 'resolve', text: '밤 11시에는 휴대폰을 내려놓기', createdAt },
];
const note = (id, rawText) => ({
  id, date: today.toString(), rawText, weekSaturday: saturday, createdAt, updatedAt: createdAt, aiStatus: 'pending', aiSummary: null, aiCategory: null,
  aiOrder: null, aiRepeated: false, aiRepeatNote: null, aiOrganizedAt: null, fixPlan: '', reviewed: false,
});
const storage = {
  'account-sync/mirror-owner': USER_ID, [insights]: JSON.stringify(rows),
  [mistakes]: JSON.stringify({ entries: [note('m1', '회의 자료를 미리 공유하지 못했다.')], reviews: {} }),
};
const read = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
const seen = (page) => page.getByText(RESUMED).filter({ visible: true });
const box = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const button = (page, label) => page.getByRole('button', { name: label, exact: true }).filter({ visible: true }).last();
const gone = async (page, label) => {
  await page.getByLabel(label, { exact: true }).waitFor({ state: 'detached', timeout: 4000 });
};
const leave = async (page, label) => { await page.keyboard.press('Escape'); await gone(page, label); };

// How each place opens its sheet, and what the saved text is there.
const places = {
  insight: {
    path: '/diary?section=insight', label: '내용 수정', saved: rows[0].text, draftKey: 'insight:i1',
    open: (page, text) => page.getByLabel('깨달음: ' + text, { exact: true }).click(),
    texts: async (page) => (await read(page, insights)).map((row) => row.text),
  },
  mistake: {
    path: '/diary?section=mistake', label: '실수 내용 수정 입력', saved: '회의 자료를 미리 공유하지 못했다.', draftKey: 'mistake:m1',
    open: async (page) => {
      await page.getByLabel(/실수 더 보기/).filter({ visible: true }).last().click();
      await page.getByText('내용 수정', { exact: true }).click();
    },
    texts: async (page) => (await read(page, mistakes)).entries.map((entry) => entry.rawText),
  },
  today: {
    path: '/', label: '다짐 입력', saved: rows[1].text, draftKey: 'insight:r1',
    open: async (page, text) => {
      await page.getByLabel('하루의 다짐: ' + text, { exact: true }).click();
      await page.getByText('수정', { exact: true }).filter({ visible: true }).last().click();
    },
    texts: async (page) => (await read(page, insights)).map((row) => row.text),
  },
};
/** Two presses before the screen can answer the first. */
const twice = async (page) => {
  await button(page, '저장').evaluate((el) => { el.click(); el.click(); });
};
const half = (place) => place.saved + ' 그리고 이어서';
const run = (name, place, measure, rest = {}) => ({
  name: 'edit-draft-' + name, path: place.path, viewport: { width: 360, height: 780 }, initScript: rpc + releases,
  storage: { ...storage, [marker]: JSON.stringify({ id: 'r1', at: createdAt }) }, steps: [{ wait: 600 }, { measure: (page) => measure(page, place) }], ...rest,
});
const type = async (page, place, text) => {
  await place.open(page, place.saved);
  await box(page, place.label).fill(text);
  if (place !== places.today) await checkPair(page, '취소', '저장');
};
const resumed = async (page, place, text) => {
  await place.open(page, place.saved);
  await seen(page).waitFor({ timeout: 4000 });
  assert.equal(await box(page, place.label).inputValue(), text);
  if (place !== places.today) await checkPair(page, '취소', '저장');
};

// A new 하루의 다짐, from the card's 다른 다짐으로 바꾸기 or from 할 일 (하루 한눈에 after noon) while none is chosen.
const NEW = '물을 자주 마시기', NEW_NOTE = '지난번에 쓰다가 저장 안 한 글이에요.', newKey = 'resolution:new';
const label = places.today.label;
const replace = async (page) => {
  await page.getByLabel('하루의 다짐: ' + rows[1].text, { exact: true }).click();
  await page.getByText('다른 다짐으로 바꾸기', { exact: true }).filter({ visible: true }).last().click();
};
const pick = async (page) => {
  // A line on 할 일 until noon, in 하루 한눈에 after that.
  const line = page.getByText('하루의 다짐 정하기', { exact: true }).filter({ visible: true });
  if (!await line.count()) await page.getByLabel(/^하루 한눈에, /).filter({ visible: true }).last().click();
  await line.last().click();
};
const holds = async (page, text) => {
  await page.getByText(NEW_NOTE).filter({ visible: true }).waitFor({ timeout: 4000 });
  assert.equal(await box(page, label).inputValue(), text);
};
const begun = async (page, open) => {
  await open(page);
  assert.equal(await box(page, label).inputValue(), '');
  await box(page, label).fill(NEW);
  await leave(page, label);
  assert.equal((await read(page, insights)).length, 2, 'nothing is saved yet');
  assert.equal((await read(page, drafts))[newKey].text, NEW);
  await open(page);
  await holds(page, NEW);
};
const anew = [
  run('new-keep', places.today, async (page) => {
    await begun(page, replace);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(1200);
    await replace(page);
    await holds(page, NEW);
  }),
  run('new-save', places.today, async (page) => {
    await begun(page, replace);
    await button(page, '새 다짐으로 표시').evaluate((el) => { el.click(); el.click(); });
    await gone(page, label);
    await page.getByLabel('하루의 다짐: ' + NEW, { exact: true }).waitFor({ timeout: 4000 });
    assert.deepEqual((await places.today.texts(page)).sort(), [...rows.map((row) => row.text), NEW].sort());
    assert.deepEqual(await read(page, drafts), {});
  }),
  run('new-cancel', places.today, async (page) => {
    await begun(page, replace);
    await button(page, '취소').click();
    await gone(page, label);
    assert.deepEqual(await read(page, drafts), {});
    await replace(page);
    assert.equal(await box(page, label).inputValue(), '');
    assert.equal(await page.getByText(NEW_NOTE).count(), 0);
  }),
  // Clearing the box is no draft either, and the draft of a saved 다짐 is another one.
  run('new-and-edit', places.today, async (page, place) => {
    await type(page, place, half(place));
    await leave(page, label);
    await begun(page, replace);
    await box(page, label).fill('');
    await leave(page, label);
    assert.deepEqual(Object.keys(await read(page, drafts)), [place.draftKey]);
    await resumed(page, place, half(place));
  }),
  // Picking a saved 다짐 instead leaves the text waiting.
  run('new-choice', places.today, async (page) => {
    await begun(page, replace);
    await page.getByRole('button', { name: '일찍 일어나기', exact: true }).filter({ visible: true }).last().click();
    await gone(page, label);
    await page.getByLabel('하루의 다짐: 일찍 일어나기', { exact: true }).waitFor({ timeout: 4000 });
    assert.equal((await read(page, drafts))[newKey].text, NEW);
  }, { storage: { ...storage, [marker]: JSON.stringify({ id: 'r1', at: createdAt }),
    [insights]: JSON.stringify([rows[1], { id: 'r2', kind: 'resolve', text: '일찍 일어나기', createdAt }]) } }),
  run('new-picker', places.today, (page) => begun(page, pick), { storage }),
  run('new-320-large', places.today, (page) => begun(page, replace), { viewport: { width: 320, height: 700 }, initScript: rpc + releases + largeText }),
];

const weekly = run('weekly', places.mistake, async page => {
  for (const [label, text] of [
    ['1번 실수 개선 방법', '전날 자료를 보내기'], ['이번 주 메모', '아침에 다시 보기'], ['다음 주 한 가지 다짐', '혼자 결정하지 않기'],
  ]) {
    const add = button(page, label + ' 추가');
    await (await add.count() ? add : button(page, label)).click();
    await box(page, label).fill(text);
    await tab(page, 'note').click();
    await tab(page, 'mistake').click();
    await button(page, label).getByText(text, { exact: true }).waitFor({ timeout: 4000 });
  }
});

export default Object.entries(places).flatMap(([name, place]) => [
  // Back at once, before the second is over; then a fresh start; then saved.
  run(name + '-keep', place, async (page) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    assert.ok((await place.texts(page)).includes(place.saved), 'the saved text is untouched');
    if (name !== 'today') {
      await tab(page, 'bucket').click();
      await tab(page, name).click();
    }
    await resumed(page, place, half(place));
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(1200);
    await resumed(page, place, half(place));
  }),
  run(name + '-save', place, async (page) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    await resumed(page, place, half(place));
    await button(page, '저장').click();
    await gone(page, place.label);
    const texts = await place.texts(page);
    assert.ok(texts.includes(half(place)) && !texts.includes(place.saved), JSON.stringify(texts));
    assert.deepEqual(await read(page, drafts), {});
    await place.open(page, half(place));
    assert.equal(await box(page, place.label).inputValue(), half(place));
    assert.equal(await seen(page).count(), 0);
  }),
  run(name + '-cancel', place, async (page) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    await resumed(page, place, half(place));
    await button(page, '취소').click();
    await gone(page, place.label);
    assert.deepEqual(await read(page, drafts), {});
    await place.open(page, place.saved);
    assert.equal(await box(page, place.label).inputValue(), place.saved);
    assert.equal(await seen(page).count(), 0);
  }),
  // Android ends the app with the sheet open.
  run(name + '-killed', place, async (page) => {
    await type(page, place, half(place));
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(200);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(1200);
    await resumed(page, place, half(place));
  }),
  run(name + '-320-large', place, async (page) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    await resumed(page, place, half(place));
  }, { viewport: { width: 320, height: 700 }, initScript: rpc + releases + largeText }),
]).concat([
  weekly,
  // The entry changed on another device meanwhile: that text stays, the draft is saved as an entry of its own.
  run('elsewhere', places.insight, async (page, place) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    const other = '다른 기기에서 고친 글';
    await page.evaluate(([k, value]) => window.previewRecordChange(k, value), [insights, [{ ...rows[0], text: other }, rows[1]]]);
    await page.getByLabel('깨달음: ' + other, { exact: true }).waitFor({ timeout: 6000 });
    await place.open(page, other);
    assert.equal(await box(page, place.label).inputValue(), half(place));
    await twice(page);
    await gone(page, place.label);
    assert.deepEqual((await place.texts(page)).sort(), [other, rows[1].text, half(place)].sort());
  }),
  run('elsewhere-mistake', places.mistake, async (page, place) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    const other = '다른 기기에서 고친 실수';
    await page.evaluate(([k, value]) => window.previewRecordChange(k, value), [mistakes, { entries: [note('m1', other)], reviews: {} }]);
    await page.getByText(other).first().waitFor({ timeout: 6000 });
    await resumed(page, place, half(place));
    await twice(page);
    await gone(page, place.label);
    assert.deepEqual((await place.texts(page)).sort(), [other, half(place)].sort());
  }),
  // Opened only to pin it or to make it a 다짐: the saved text stays and the draft goes on waiting.
  ...['맨 위에 고정', '다짐으로 바꾸기'].map((chip, i) => run('chip-' + i, places.insight, async (page, place) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    await resumed(page, place, half(place));
    await button(page, chip).click();
    await gone(page, place.label);
    const row = (await read(page, insights)).find((item) => item.id === 'i1');
    assert.equal(row.text, place.saved);
    assert.ok(i ? row.kind === 'resolve' : row.pinned);
    assert.equal((await read(page, drafts))[place.draftKey].text, half(place));
  })),
  // Deleted here: the draft goes with it and 실행 취소 brings both back.
  run('delete', places.insight, async (page, place) => {
    await type(page, place, half(place));
    await button(page, '삭제').click();
    await gone(page, place.label);
    assert.deepEqual(await read(page, drafts), {});
    await page.getByText('실행 취소', { exact: true }).last().click();
    await resumed(page, place, half(place));
  }),
  // Opened from 할 일, continued in the 깨달음 list: one entry, one draft. A search result opens the sheet at once.
  run('shared', places.today, async (page, place) => {
    await type(page, place, half(place));
    await leave(page, place.label);
    await page.goto(new URL('/diary?section=insight&item=r1', page.url()).href, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    await seen(page).waitFor({ timeout: 4000 });
    assert.equal(await box(page, '내용 수정').inputValue(), half(place));
  }),
], anew);
