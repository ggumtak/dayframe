// 에일리: a wish, a practice log and a weekly 다짐 changed from an attachment, applied and read back. Invented text only.
import assert from 'node:assert/strict';
import { Temporal } from '@js-temporal/polyfill';
import { saveKey } from './ai-shots.mjs';
import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const today = Temporal.Now.zonedDateTimeISO(TIME_ZONE).toPlainDate().toString(), p = '00000000-0000-4000-8010-000000000001';
const saved = items => JSON.stringify({ version: 1, revision: 1, base: { version: 1, items, deletedIds: [] } });
const growth = 'local/growth-v1/' + USER_ID + '/', bucket = 'local/bucket-v2/' + USER_ID;
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  [growth + 'dayframe-practices-v1']: saved([{ kind: 'practice', id: p, name: '영어로 천천히 말하기', unit: '초', createdAt: 1, updatedAt: 1 }]),
  [growth + 'dayframe-practice-days-v1/' + today]: saved([{ kind: 'entry', day: today, id: '00000000-0000-4000-8010-000000000003', practiceId: p,
    did: '원고 없이 도입부 말하기', createdAt: 1, updatedAt: 1 }]),
  [bucket]: JSON.stringify({ revision: 1, base: { wishes: [{ id: 'sea', title: '겨울 바다에서 해돋이 보기', done: false, alternatives: ['겨울 바다 가기'] },
    { id: 'talk', title: '해외 학회에서 발표하기', done: false }], deletedIds: [] }, blocked: [], imported: [] }),
};
const today0 = Temporal.PlainDate.from(today), monday = today0.subtract({ days: today0.dayOfWeek - 1 }).toString();
const link = { kind: 'habit', id: ids.weeklyHabit, since: 1 };
const pledged = { ...storage,
  [growth + 'dayframe-practices-v1']: saved([{ kind: 'practice', id: p, name: '영어로 천천히 말하기', unit: '초', link, createdAt: 1, updatedAt: 1 },
    { kind: 'practice', id: p.slice(0, -1) + '4', name: '그림 그리기', createdAt: 1, updatedAt: 1 }]),
  [growth + 'dayframe-practice-weeks-v1/' + monday]: saved([{ kind: 'week', week: monday, id: p.slice(0, -1) + '5', practiceId: p, text: '매일 십 분 말하기', link, createdAt: 1, updatedAt: 1 }]) };
const saturday = today0.add({ days: (6 - today0.dayOfWeek + 7) % 7 }).toString();
const committed = { 'account-sync/mirror-owner': USER_ID, 'dayframe-mistake-notes-v1': JSON.stringify({ entries: [], reviews: { [saturday]: { weekSaturday: saturday, weeklyInsight: null, weeklyCommitment: '나가기 전에 한 번 더 보기', organizedAt: null, updatedAt: today + 'T00:00:00.000Z' } } }) };
const read = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const says = text => ({ measure: page => page.getByText(text).first().waitFor({ timeout: 5000 }) });
const ask = (area, text) => [...saveKey(), { click: { label: '자유 부탁' } }, { click: { label: '자료' } }, { click: { label: area } }, { wait: 600 },
  { fill: { label: '자유 부탁 메시지', value: text } }, { click: { label: '보내기' } }, { wait: 1000 }, { snap: 'preview' }];
const shot = (name, width, steps, store = storage) => ({ name: name + '-' + width, path: '/assistant', viewport: { width, height: 780 }, storage: store, initScript: rpc + '\n' + releases, steps });

export default [360, 320].flatMap(width => [
  shot('ai-growth', width, [...ask('성장', '오늘 연습이랑 이번 주 다짐 적어 줘'),
    { click: { label: '선택한 3개 적용' } }, { expectText: '3개 반영했습니다.' }, { snap: 'applied' },
    { measure: async page => {
      const day = await read(page, growth + 'dayframe-practice-days-v1/' + today);
      assert.match(JSON.stringify(day), /두 번째 문단까지 말하기/);
      assert.match(JSON.stringify(day), /도입부/);
    } },
    { click: { text: '실행 취소' } }, { wait: 1000 },
    { measure: async page => {
      // The older entry stays, and the 성장 screen shows neither the new one nor the 다짐.
      assert.match(JSON.stringify(await read(page, growth + 'dayframe-practice-days-v1/' + today)), /도입부/);
      await page.goto(new URL('/growth', page.url()).href);
      await page.getByText('원고 없이 도입부 말하기').first().waitFor();
      assert.equal(await page.getByText('두 번째 문단까지 말하기').count(), 0);
      assert.equal(await page.getByText('발표 첫 이 분을 원고 없이 녹음하기').count(), 0);
    } }]),
  shot('ai-wish', width, [...ask('버킷리스트', '발표는 이뤘고 바다는 지워 줘'), { click: { label: '선택한 2개 확인 후 적용' } }, { wait: 500 }, { snap: 'confirm' }]),
  shot('ai-pledge-moved', width, [...ask('성장', '이번 주 다짐은 그림으로 바꿔 줘'), says(/연습에서 이번 주 다짐을 옮겨요.*연결 비움/)], pledged),
  // 일기·피드백 is off, so the present 다짐 was not in the request.
  shot('ai-unseen', width, [...saveKey(), { click: { label: '자유 부탁' } }, { fill: { label: '자유 부탁 메시지', value: '다음 주 한 가지 다짐 바꿔 줘' } },
    { click: { label: '보내기' } }, { wait: 1000 }, { snap: 'reply' }, says(/제안은 뺐어요/), { wait: 400 }], committed),
]);
