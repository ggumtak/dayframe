// Growth uses owner-scoped pages on device, keyed just like the account RPC.
// All writing and links here belong to the synthetic account, never to an app default.
import { Temporal } from '@js-temporal/polyfill';
import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';

const now = Temporal.Now.zonedDateTimeISO(TIME_ZONE);
const today = now.toPlainDate();
const week = today.subtract({ days: today.dayOfWeek - 1 });
const tap = label => ({ click: { label } });
const fill = (label, value) => ({ fill: { label, value } });
const phone = { width: 360, height: 760 };
const prefix = 'local/growth-v1/' + USER_ID + '/';
const stamp = date => date.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: '09:00' }).epochMilliseconds;
const saved = items => JSON.stringify({ version: 1, revision: 1, base: { version: 1, items, deletedIds: [] } });
const p = '00000000-0000-4000-8010-000000000001';
const w = '00000000-0000-4000-8010-000000000002';
const keys = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
function data(n, options = {}) {
  const { pause, broken, year, weekly, linked, gap = 1 } = options;
  const since = today.subtract({ days: n + gap });
  const practice = { kind: 'practice', id: p, name: linked ? '살림 익히기' : '영어 말하기', createdAt: stamp(since), updatedAt: stamp(since), unit: '초',
    ...(year ? { goal: '영어로 10분 발표하기', target: since.add({ years: 1 }).toString(), wishId: 'talk' } : {}),
    ...(pause ? { state: 'paused' } : {}), ...(broken ? { wishId: 'missing' } : {}),
    ...(linked ? { link: { kind: 'habit', id: ids.weeklyHabit, since: Date.now() - 1000 } } : {}) };
  const store = { ...keys, [prefix + 'dayframe-practices-v1']: saved([practice]) };
  for (let i = 1; i <= n; i++) {
    const date = since.add({ days: i });
    store[prefix + 'dayframe-practice-days-v1/' + date.toString()] = saved([{
      kind: 'entry', day: date.toString(), id: 'entry-' + i, practiceId: p, createdAt: stamp(date), updatedAt: stamp(date),
      did: i === 1 ? '첫 문단 녹음' : '원고 없이 도입부 말하기', next: i === 1 ? '두 번째 문단' : '두 번째 예시부터 녹음하기',
      seconds: 60 * (10 + i % 3 * 5),
      ...(linked ? { did: '침구 정리', next: '이불 커버 씌우기' } : { value: i === 1 ? '45' : '130', unit: '초' }),
    }]);
  }
  if (year) store['local/bucket-v2/' + USER_ID] = JSON.stringify({
    revision: 1, base: { wishes: [{ id: 'talk', title: '해외 학회에서 발표하기', done: false }], deletedIds: [] },
    blocked: [], imported: [],
  });
  if (weekly) {
    const start = weekly === 'old' ? week.subtract({ weeks: 3 }) : week;
    store[prefix + 'dayframe-practice-weeks-v1/' + start.toString()] = saved([{
      kind: 'week', week: start.toString(), id: w, text: '발표 첫 2분 녹음하기', practiceId: p, createdAt: stamp(start), updatedAt: stamp(start),
    }]);
  }
  return store;
}

// Local fake of just the compare-and-set record RPC. The harness blocks external requests.
const rpc = `(() => {
  const fetch = window.fetch.bind(window), rows = new Map();
  window.fetch = async (url, args) => {
    if (!String(url).endsWith('/rpc/dayframe_exchange_records')) return fetch(url, args);
    const {known, changes} = JSON.parse(args.body);
    if (changes.length > 24) throw Error('batch');
    for (const {key, revision, value} of changes) {
      if ((rows.get(key)?.revision ?? known[key] ?? 0) !== revision) continue;
      rows.set(key, {record_key:key, revision:revision+1, payload:value});
    }
    return Response.json([...rows.values()].filter(row => known[row.record_key] !== row.revision).slice(0,48));
  };
})();`;
const offline = `Object.defineProperty(navigator, 'onLine', { get: () => false });`;
const largeText = `document.addEventListener('DOMContentLoaded', () => {
  const scale = () => document.querySelectorAll('[dir], input, textarea').forEach(el => {
    if (el.dataset.scaled || (!el.matches('input, textarea') && (!el.childNodes.length || el.childElementCount))) return;
    const s = getComputedStyle(el);
    if (/Feather/i.test(s.fontFamily)) return;
    const px = parseFloat(s.fontSize), h = parseFloat(s.lineHeight);
    el.dataset.scaled = '1';
    el.style.fontSize = 2 * px + 'px';
    if (h) el.style.lineHeight = 2 * h + 'px';
  });
  new MutationObserver(scale).observe(document.body, { childList:true, subtree:true });
  scale();
});`;
function shot(name, storage, steps, extras = {}) {
  return { name, path: '/growth', viewport: phone, deviceScaleFactor: 1, storage, steps, initScript: rpc, ...extras };
}
const create = [fill('연습 이름', '수필 읽기'), tap('연습 만들기'), { expectText: '첫 기록 남기기' }];
const first = [tap('첫 기록 남기기'), fill('오늘 한 일', '한 챕터 읽기'), tap('저장'), { expectText: '연습 1회' }];
export default [
  shot('empty', keys),
  shot('first', keys, [...create, { snap: 'saved' }, ...first, { wait: 3800 }]),
  shot('chips', keys, [tap('독서'), tap('연습 만들기'), { expectText: '첫 기록 남기기' }]),
  ...[1, 5, 20, 100, 300, 1000].map(n => shot('branch-' + n, data(n))),
  shot('return', data(20, { gap: 21, weekly: 'old' }), [{ snap: 'home' }, tap('이어서 연습하기'), { snap: 'resume' }, tap('시간 없이 기록하기')]),
  shot('year', data(100, { year: true, weekly: true }), [{ snap: 'home' }, { scroll: 800 }]),
  shot('paused', data(20, { pause: true })),
  shot('broken', data(5, { broken: true }), [{ scroll: 700 }]),
  shot('offline', keys, [...create, ...first], { initScript: offline }),
  shot('small', data(5), [{ snap: 'bar' }, tap('더')], { viewport: { width: 320, height: 640 } }),
  shot('small-large', keys, [{ snap: 'empty' }, ...create, { snap: 'practice' }, ...first, { wait: 4600 }],
    { viewport: { width: 320, height: 640 }, initScript: rpc + largeText }),
  shot('regular', data(20, { year: true, weekly: true }), undefined, { viewport: { width: 390, height: 844 } }),
  shot('large', data(20, { year: true, weekly: true }), [{ snap: 'top' }, { scroll: 660 }], { initScript: rpc + largeText }),
  shot('tablet', data(300, { year: true, weekly: true }), undefined, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }),
  shot('commit', data(5), [tap('정하기'), fill('이번 주에 하나만 해 본다면?', '도입부 녹음하기'), tap('시간도 고르기'),
    { snap: 'regular' }, tap('5분만'), { snap: 'short' }, tap('일정 추가'), { expectText: '이번 주 연습' }], { atTask: ids.detailTask }),
  shot('history', data(300), [tap('기록 모아보기')]),
  shot('timer', data(1), [tap('이어서 연습하기'), tap('5분'), tap('집중 시작')]),
  shot('linked', data(5, { linked: true }), undefined, { path: '/habit/' + ids.weeklyHabit }),
  shot('linked-undo', data(5, { linked: true }), [tap('이불 빨래 기록'), { expectText: '연습 기록 보기' },
    { snap: 'checked' }, { click: { text: '실행 취소' } }, { expectText: '이불 커버 씌우기' }], { path: '/habit/' + ids.weeklyHabit }),
  shot('unlinked', data(5), [tap('이불 빨래 기록')], { path: '/habit/' + ids.weeklyHabit }),
  shot('wish', data(5, { year: true }), [tap('해외 학회에서 발표하기 성장으로 이어가기')], { path: '/diary?section=bucket&at=1' }),
  shot('protected', { ...keys, [prefix + 'dayframe-practices-v1']: '{"version":2}' }),
];
