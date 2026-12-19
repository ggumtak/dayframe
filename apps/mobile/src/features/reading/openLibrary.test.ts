import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';

import { validReadingEdition } from '../../../../../packages/shared/reading.ts';

import { type CatalogResult, createOpenLibrary } from './openLibrary.ts';

const data = {
  title: '예시 책', key: '/books/OL11M', isbn_13: ['9791100000007'], number_of_pages: 274,
  publish_date: '2028', languages: [{ key: '/languages/kor' }], publishers: ['예시 출판사'], physical_format: '단행본',
};
const response = (value: unknown, status = 200) => ({ status, json: async () => value });
function ok<T>(result: CatalogResult<T>) {
  assert.equal(result.status, 'ok');
  return result.value;
}

test('title search requests Korean results and returns only work/edition choices, never median pages', async () => {
  let calls = 0;
  const api = createOpenLibrary(async (url, init) => {
    calls++;
    const request = new URL(url);
    assert.equal(request.origin, 'https://openlibrary.org');
    assert.equal(request.pathname, '/search.json');
    assert.equal(request.searchParams.get('title'), '예시 & 1');
    assert.equal(request.searchParams.get('author'), '지은이');
    assert.equal(request.searchParams.get('lang'), 'ko');
    assert.deepEqual(init.headers, { Accept: 'application/json' });
    return response({ docs: [null, { key: 'junk' }, {
      key: '/works/OL15W', title: 'Work', author_name: ['지은이'], number_of_pages_median: 880,
      editions: { docs: [{ key: '/books/OL11M', title: '예시 책', number_of_pages: 450 }] },
    }, { key: 'OL15W', title: '중복' }, { key: 'OL12W', title: '다른 책' }] });
  });
  const result = ok(await api.search(' 예시   & 1 ', '지은이'));
  assert.deepEqual(result, [
    { workId: 'OL15W', title: '예시 책', author: '지은이', editionId: 'OL11M' },
    { workId: 'OL12W', title: '다른 책', author: null, editionId: null },
  ]);
  result[0].title = '직접 수정';
  assert.equal(ok(await api.search('예시 & 1', '지은이'))[0].title, '예시 책');
  assert.equal(calls, 1);
});

test('edition choices prioritize Korean printings and paginate only on demand', async () => {
  let requests = 0;
  const api = createOpenLibrary(async url => {
    requests++;
    assert.equal(url, 'https://openlibrary.org/works/OL15W/editions.json?limit=20&offset=0');
    const other = { ...data, key: '/books/OL42M', languages: [{ key: '/languages/eng' }], number_of_pages: 222 };
    return response({ size: 40, entries: [other, data, data, ...Array(17).fill(null)] });
  });
  const list = ok(await api.editions('/works/OL15W'));
  assert.deepEqual(list.choices.map(e => [e.id, e.book.totalPages]), [['OL11M', 274], ['OL42M', 222]]);
  assert.equal(list.nextOffset, 20);
  assert.equal(requests, 1);
  const choice = list.choices[0];
  assert.equal(choice.published, '2028');
  assert.equal(choice.book.publisher, '예시 출판사');
  assert.equal(choice.language, 'kor');
  assert.equal(choice.format, '단행본');
  assert.ok(validReadingEdition(choice.book));
});

test('edition and ISBN routes require a matching edition with a verified ISBN where requested', async () => {
  const api = createOpenLibrary(async url => {
    assert.equal(url, 'https://openlibrary.org/isbn/9791100000007.json');
    return response(data);
  });
  const choice = ok(await api.isbn('979-11-0000-000-7'));
  assert.equal(choice.book.totalPages, 274);
  assert.equal(choice.book.sourceId, 'OL11M');
  assert.equal(choice.book.pageSource, 'openlibrary');
  const other = createOpenLibrary(async url => {
    assert.equal(url, 'https://openlibrary.org/isbn/9780306406157.json');
    return response({ ...data, isbn_13: [], isbn_10: ['0306406152'] });
  });
  assert.equal(ok(await other.isbn('0306406152')).book.isbn13, '9780306406157');
  assert.equal((await createOpenLibrary(async () => response(data)).isbn('9780306406157')).status, 'notFound');
  assert.equal((await createOpenLibrary(async () => response(data)).edition('OL99M')).status, 'notFound');
});

test('unknown, ambiguous, invalid and oversized counts always leave an editable unknown count', async () => {
  for (const number_of_pages of [undefined, '274', null, 0, -1, 1.2, NaN, Infinity, 100_001]) {
    const api = createOpenLibrary(async url => {
      assert.equal(url, 'https://openlibrary.org/books/OL11M.json');
      return response({ ...data, number_of_pages, number_of_pages_median: 333, pagination: '274 p.' });
    });
    const choice = ok(await api.edition('OL11M'));
    assert.equal(choice.book.totalPages, null);
    assert.equal(choice.book.pageSource, null);
    assert.equal(choice.book.sourceId, null);
    assert.ok(validReadingEdition(choice.book));
  }
});

test('invalid input makes no network calls and cannot redirect an edition request', async () => {
  let requests = 0;
  const api = createOpenLibrary(async () => { requests++; return response(null); });
  for (const result of [await api.search(' '), await api.search('x', '\ud800'), await api.search('a'.repeat(201)),
    await api.isbn('9791100000001'), await api.edition('../other'), await api.editions('OL11M'),
    await api.editions('OL15W', -1), await api.edition('https://invalid.test/OL11M')]) {
    assert.equal(result.status, 'invalid');
  }
  assert.equal(requests, 0);
});

test('empty results, rate limits, errors, malformed bodies and offline requests never require a page estimate', async () => {
  for (const [status, expected] of [[404, 'notFound'], [429, 'limited'], [500, 'unavailable']] as const) {
    const api = createOpenLibrary(async () => response({}, status));
    assert.equal((await api.search('책')).status, expected);
  }
  const malformed = createOpenLibrary(async () => ({ status: 200, json: async () => { throw Error('bad json'); } }));
  assert.equal((await malformed.search('책')).status, 'unavailable');
  const offline = createOpenLibrary(async () => { throw Error('offline'); });
  assert.equal((await offline.isbn('9791100000007')).status, 'unavailable');
  assert.equal((await createOpenLibrary(async () => response({ docs: [] })).search('책')).status, 'notFound');
  assert.equal((await createOpenLibrary(async () => response({ title: 'a', key: 'OL11W' })).edition('OL11M')).status, 'notFound');
});

test('a single throttle covers all endpoints, cancels queued requests and does not retry by itself', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  const times: number[] = [];
  const api = createOpenLibrary(async () => { times.push(Date.now()); return response(data); });
  await api.edition('OL11M');
  const signal = new AbortController();
  const cancelled = api.search('책', '', signal.signal);
  const actual = api.isbn('9791100000007');
  assert.equal((await cancelled).status, 'cancelled');
  assert.equal(getEventListeners(signal.signal, 'abort').length, 0);
  t.mock.timers.tick(999);
  assert.deepEqual(times, [10_000]);
  t.mock.timers.tick(1);
  assert.equal((await actual).status, 'ok');
  const queued = api.search('책');
  api.cancel();
  assert.equal((await queued).status, 'cancelled');
  t.mock.timers.tick(120_000);
  assert.deepEqual(times, [10_000, 11_000]);
});

test('reopening the editor shares the catalog rate limit but never another session’s cached response', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  const starts: number[] = [];
  const fetcher = async () => { starts.push(Date.now()); return response(data); };
  const a = createOpenLibrary(fetcher), b = createOpenLibrary(fetcher);
  await a.edition('OL11M');
  const second = b.edition('OL11M');
  const third = a.isbn('9791100000007');
  assert.deepEqual(starts, [10_000]);
  t.mock.timers.tick(1_000);
  assert.deepEqual(starts, [10_000, 11_000]);
  t.mock.timers.tick(1_000);
  assert.deepEqual(starts, [10_000, 11_000, 12_000]);
  assert.equal((await second).status, 'ok');
  assert.equal((await third).status, 'ok');
});

test('explicit cancellation, timeout and late replies detach listeners and never populate the cache', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  const calls: AbortSignal[] = [];
  const pending = Promise.withResolvers<ReturnType<typeof response>>();
  const api = createOpenLibrary(async (_, init) => { calls.push(init.signal); return pending.promise; });
  const owner = new AbortController();
  const request = api.edition('OL11M', owner.signal);
  owner.abort();
  assert.equal((await request).status, 'cancelled');
  assert.ok(calls[0].aborted);
  assert.equal(getEventListeners(owner.signal, 'abort').length, 0);
  assert.equal((await api.edition('OL11M', owner.signal)).status, 'cancelled');
  const late = new AbortController();
  const waiting = api.edition('OL11M', late.signal);
  t.mock.timers.tick(1000);
  t.mock.timers.tick(8000);
  assert.equal((await waiting).status, 'timeout');
  assert.ok(calls[1].aborted);
  assert.equal(getEventListeners(late.signal, 'abort').length, 0);
  pending.resolve(response(data));
  const fresh = new AbortController();
  assert.equal((await api.edition('OL11M', fresh.signal)).status, 'ok');
  assert.equal(calls.length, 3);
  assert.equal(getEventListeners(fresh.signal, 'abort').length, 0);
  t.mock.timers.tick(8000);
  assert.ok(!calls[2].aborted);
});

test('cache is bounded, expires, and can be cleared at the account or editor boundary', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  let requests = 0;
  const api = createOpenLibrary(async url => {
    requests++;
    return response({ ...data, key: new URL(url).pathname.replace('.json', '') });
  });
  for (let i = 1; i <= 25; i++) {
    t.mock.timers.tick(1000);
    await api.edition('OL' + i + 'M');
  }
  assert.equal(requests, 25);
  await api.edition('OL25M');
  assert.equal(requests, 25);
  t.mock.timers.tick(1000);
  await api.edition('OL1M');
  assert.equal(requests, 26);
  t.mock.timers.tick(15 * 60_000);
  await api.edition('OL1M');
  assert.equal(requests, 27);
  api.clear();
  t.mock.timers.tick(1000);
  await api.edition('OL1M');
  assert.equal(requests, 28);
});
