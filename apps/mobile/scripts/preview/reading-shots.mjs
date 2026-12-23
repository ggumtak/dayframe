// Local-only fixtures. Use the real v1 validators and a fresh account per shot.
import { Temporal } from '@js-temporal/polyfill';
import { readingKey } from '../../../../packages/shared/reading.ts';
import { editReadingBook, editReadingPlan, newReadingBook } from '../../../../packages/shared/readingEdits.ts';
import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { rpc, releases } from './record-preview.mjs';

const now = Temporal.Now.plainDateISO(TIME_ZONE);
const viewport = { width: 360, height: 760 };
const uid = i => '00000000-0000-4000-8080-' + String(i).padStart(12, '0');
const prefix = 'local/reading-v1/' + USER_ID + '/';
const saved = base => JSON.stringify({ version: 1, revision: 1, base });
const tap = label => ({ click: { label } });
const fill = (label, value) => ({ fill: { label, value } });
const text = expectText => ({ expectText });
const init = rpc + '\n' + releases + '\n' + `(() => {
  const original = window.fetch.bind(window);
  window.fetch = async (url, args) => {
    if (!String(url).startsWith('https://openlibrary.org/')) return original(url, args);
    if (String(url).includes('/search.json')) return Response.json({docs: [
      {key: '/works/OL1W', title: '가을의 우체국', author_name: ['테스트 작가']}
    ]});
    return Response.json({entries: [310, 280].map((number_of_pages, index) => ({
      key: '/books/OL' + (10 + index) + 'M', title: '가을의 우체국', number_of_pages,
      publish_date: String(2024 - index), publishers: ['예시 출판사'], languages: [{key: '/languages/kor'}]
    }))});
  };
})();`;

const checkStrip = { measure: async page => {
  const strip = await page.getByLabel('오늘 독서 기록하기', { exact: true }).boundingBox();
  const task = await page.getByText('팀 스탠드업').first().boundingBox();
  if (!strip || strip.height < 44 || strip.height > 48 || !task || task.y < strip.y + strip.height - 1
    || task.y + task.height > viewport.height) throw Error('Reading strip displaced the first task');
} };

function data(mode, date = now) {
  const storage = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
  const today = date.toString();
  const start = mode === 'behind' ? date.subtract({ days: 6 }).toString() : today;
  const days = date.daysInMonth - date.day + 1;
  const stamp = (on, n) => ({ on, op: uid(n) });
  const put = page => { storage[prefix + readingKey(page)] = saved(page); };
  const add = (i, title, totalPages, initialPage = 0) => newReadingBook(uid(i), stamp(start, i + 10), i, {
    title, author: null, publisher: null, isbn13: null, totalPages, pageSource: totalPages ? 'manual' : null, sourceId: null,
  }, { startedOn: initialPage ? start : null, initialPage });
  const goal = editReadingPlan(undefined, date.with({ day: 1 }).toString(), stamp(start, 11),
    { target: mode === 'unknown' ? 1 : 3, minimum: 5 });
  if (mode !== 'new') put(goal);
  if (mode === 'new' || mode === 'empty') return storage;
  if (mode === 'oversized') {
    const large = add(1, '천 개의 산책길', 2000);
    for (let i = 0; i < 1025; i++) {
      const day = date.subtract({ days: 1024 - i }).toString();
      large.marks[day] = { head: { ...stamp(day, 100 + i), value: i }, copies: [] };
    }
    put(large);
    return storage;
  }
  if (mode === 'unknown') {
    put(add(1, '별자리 정원', null));
    return storage;
  }
  const pool = days * (mode === 'behind' ? 86 : 30);
  const firstPages = Math.max(30, Math.ceil(pool * 0.6));
  const first = add(1, '여름의 작은 도서관', 115 + firstPages, 115);
  const second = add(2, '오늘도 맑은 바다', pool - firstPages + 21, 21);
  const logged = editReadingBook(first, stamp(today, 42), { mark: { day: today, through: 127 } });
  if (mode === 'conflict') logged.marks[today].copies.push({ ...stamp(today, 43), value: 123 });
  put(logged);
  put(second);
  put(editReadingBook(add(3, '나무와 산책하는 시간', 216), stamp(start, 18), { finishedOn: start }));
  const practice = { id: uid(40), kind: 'practice', name: '수채화 그리기', createdAt: 1, updatedAt: 1, goal: '동네 풍경을 한 장씩 남기기' };
  const key = 'local/growth-v1/' + USER_ID + '/dayframe-practices-v1';
  storage[key] = mode === 'broken' ? 'bad journal' : saved({ version: 1, items: [practice], deletedIds: [] });
  if (mode === 'protected') storage[prefix + '.protected'] = JSON.stringify([readingKey(logged)]);
  return storage;
}

function shot(name, mode, path, steps) {
  const date = mode === 'new' ? now.with({ day: 25 }) : mode === 'behind' ? now.with({ day: 19 }) : now;
  const shift = date.since(now).days * 86400000;
  const clock = shift ? 'const baseDate = Date.now.bind(Date); Date.now = () => baseDate() + ' + shift + ';' : '';
  return { name: 'reading-' + name, storage: data(mode, date), path, steps, viewport, deviceScaleFactor: 1, initScript: init + '\n' + clock };
}

export default [
  shot('growth', 'active', '/growth', [text('계획'), text('수채화 그리기')]),
  shot('on-track', 'active', '/reading', [text('좋은 흐름이에요')]),
  shot('behind', 'behind', '/reading', [text('계획 조정')]),
  shot('empty', 'empty', '/reading', [text('읽을 책을 골라 보세요')]),
  shot('unknown', 'unknown', '/reading', [text('쪽수 미입력')]),
  shot('today', 'active', '/', [text('12/30쪽'), checkStrip]),
  shot('progress', 'active', '/', [tap('오늘 독서 기록하기'), text('오늘 분량 완료')]),
  shot('logged', 'active', '/', [tap('오늘 독서 기록하기'), tap('오늘 분량 완료'), text('30/30쪽')]),
  shot('today-link', 'active', '/', [tap('오늘 독서 기록하기'), text('독서 계획 열기'), { snap: 'sheet' }, tap('독서 계획 열기'), text('오늘 읽을 분량')]),
  // Leaving would drop a typed page, so the way out waits until it is saved or undone.
  shot('typed-page', 'active', '/', [tap('오늘 독서 기록하기'), text('독서 계획 열기'), fill('읽은 쪽', '130'), { rejectText: '독서 계획 열기' }, { snap: 'typed' },
    fill('읽은 쪽', '127'), text('독서 계획 열기'), fill('읽은 쪽', '130'), tap('저장'), text('15/30쪽')]),
  shot('finish-early', 'active', '/', [tap('오늘 독서 기록하기'), tap('완독으로 기록'), text('아직 마지막 쪽이 아니에요. 완독으로 기록할까요?'),
    { snap: 'ask' }, { click: { text: '취소' } }, text('오늘 분량 완료'), tap('완독으로 기록'),
    tap('완독으로 기록'), text('『여름의 작은 도서관』 마지막 장까지 다 읽었어요.')]),
  shot('keyboard-done', 'active', '/', [tap('오늘 독서 기록하기'), fill('읽은 쪽', '130'), { press: 'Enter' }, text('15/30쪽')]),
  shot('new-goal', 'new', '/reading', [tap('독서 목표 정하기'), fill('한 달에 읽을 책', '4'), text('이번 달 1권 · 다음 달부터 4권')]),
  shot('setup', 'new', '/reading', [tap('독서 목표 정하기'), fill('한 달에 읽을 책', '4'), tap('이번 달 1권 · 다음 달부터 4권'),
    text('0 / 1권'), tap('책 추가'), fill('책 제목', '하늘 정원'), fill('전체 쪽수', '200'),
    { measure: page => page.getByLabel('책 추가', { exact: true }).last().click({ timeout: 3000 }) },
    text('0/200쪽'), tap('읽은 분량 기록'), { click: { text: '퍼센트' } }, fill('읽은 비율', '15'),
    text('책갈피 30쪽'), tap('저장'), text('30/200쪽')]),
  shot('book', 'empty', '/reading', [tap('책 추가'), fill('책 제목', '나무와 산책하는 시간')]),
  shot('editions', 'empty', '/reading', [tap('책 추가'), fill('책 제목', '가을의 우체국'), tap('책 찾기'),
    { click: { text: '테스트 작가' } }, text('가을의 우체국 · 310쪽'), text('가을의 우체국 · 280쪽')]),
  shot('history', 'active', '/reading', [tap('기록 전체 보기'), text(now.toString() + ' · 12쪽 읽음 · 127쪽까지')]),
  shot('corrected', 'active', '/reading', [tap('기록 전체 보기'),
    tap('여름의 작은 도서관 ' + now.month + '월 ' + now.day + '일 기록 수정, ' + now.toString() + ' · 12쪽 읽음 · 127쪽까지'),
    fill('읽은 쪽', '121'), tap('저장'), text('6/30쪽')]),
  shot('reorder', 'active', '/reading', [tap('순서 바꾸기'), tap('오늘도 맑은 바다 위로'), text('순서 저장')]),
  shot('finish', 'unknown', '/reading', [tap('읽은 분량 기록'), tap('완독으로 기록'), text('이번 달 목표를 이뤘어요')]),
  shot('conflict', 'conflict', '/reading', [{ click: { text: '두 기록 확인' } }, text('이 기록 사용')]),
  shot('resolved', 'conflict', '/reading', [{ click: { text: '두 기록 확인' } }, { click: { text: '123쪽' } },
    tap('이 기록 사용'), text('8/30쪽'), { rejectText: '두 기록 확인' }]),
  shot('protected', 'protected', '/reading', [text('독서 기록을 보호하고 있어요')]),
  shot('oversized', 'oversized', '/reading', [tap('다시 시도'), text('이 버전에서 열기에는 기록이 너무 커요. 원본은 그대로 보관하고 있어요.')]),
  shot('journal-error', 'broken', '/growth', [text('연습 기록을 열 수 없어요.'), tap('독서 계획 열기'), text('오늘 읽을 분량')]),
];
