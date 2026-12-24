import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure } from './apiErrors.ts';
import { changedRows, refusedRead, tableRows } from './tableRows.ts';

test('a whole table comes in however many rows the server gives at once', async () => {
  for (const cap of [1000, 750, 500, 250, 100]) {
    for (const count of [0, 1, 99, 100, 999, 1000, 1001, 2500, 3000]) {
      const all = Array.from({ length: count }, (_, n) => n);
      let requests = 0;
      const rows = await tableRows(async (offset, limit) => { requests++; return all.slice(offset, offset + Math.min(cap, limit)); });
      assert.deepEqual(rows, all);
      assert.ok(requests <= Math.floor(count / cap) + 2);
    }
  }
  await assert.rejects(tableRows(async () => ({}) as never), ApiFailure);
  await assert.rejects(tableRows(async () => Array(1000).fill(0), 5000), { status: 413 });
});

test('only an answer that asking again cannot change sends the read the other way', () => {
  for (const status of [400, 401, 403, 404, 406]) assert.ok(refusedRead(new ApiFailure(status, '', '')));
  for (const status of [408, 429, 500, 503]) assert.ok(!refusedRead(new ApiFailure(status, '', '')));
  assert.ok(!refusedRead(new Error('offline')));
});

test('what changed comes in pages, also while rows are written between them, and too much of it does not', async () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString();
  let seed = 5;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  for (const cap of [1000, 500, 250, 100]) {
    for (const count of [0, 1, 99, 100, 101, 250, 499, 500]) {
      for (const writes of [0, 3]) {
        const rows = new Map(Array.from({ length: count }, (_, n) => ['t' + n, { id: 't' + n, updated_at: at(n), text: 'old' }]));
        let clock = count, requests = 0;
        const read = async (since: string, limit: number) => {
          requests++;
          const page = [...rows.values()].filter(row => row.updated_at >= since)
            .sort((a, b) => (a.updated_at < b.updated_at ? -1 : 1)).slice(0, Math.min(cap, limit));
          for (let n = 0; n < writes && count; n++) {
            const id = 't' + random(count);
            if (requests < 4) rows.set(id, { id, updated_at: at(clock++), text: 'new' + requests });
          }
          return page;
        };
        const changed = await changedRows(read, at(0));
        assert.ok(changed, cap + ' ' + count);
        assert.equal(changed.length, count);
        assert.ok(requests <= Math.ceil(count / (cap - 1)) + 4);
        // Only what was written during the last page is left to the next look.
        if (!writes) assert.deepEqual(new Set(changed), new Set(rows.values()));
        else if (requests > 4) assert.deepEqual(changed.map(row => row.updated_at).sort(), [...rows.values()].map(row => row.updated_at).sort());
      }
    }
    const many = Array.from({ length: 501 }, (_, n) => ({ id: 't' + n, updated_at: at(n) }));
    assert.equal(await changedRows(async (since, limit) => many.filter(row => row.updated_at >= since).slice(0, Math.min(cap, limit)), at(0)), undefined);
  }
  const together = Array.from({ length: 150 }, (_, n) => ({ id: 't' + n, updated_at: at(7) }));
  assert.equal(await changedRows(async () => together.slice(0, 100), at(0)), undefined);
  await assert.rejects(changedRows(async () => ({}) as never, at(0)), ApiFailure);
});
