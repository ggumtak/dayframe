import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure } from './apiErrors.ts';
import { refusedRead, tableRows } from './tableRows.ts';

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
