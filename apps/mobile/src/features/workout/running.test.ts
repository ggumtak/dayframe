import assert from 'node:assert/strict';
import { test } from 'node:test';

import { storedRunning } from './running.ts';

const row = (pending: unknown) => JSON.stringify({ version: 1, revision: 0, pending });

test('a running workout is told from its row on disk, and anything unreadable is not one', () => {
  const live = row({ version: 1, live: { id: 'a', blocks: [] } });
  const program = row(JSON.stringify({ version: 1, program: { id: 'p' }, draft: {} }));
  assert.equal(storedRunning(live, null), true);
  assert.equal(storedRunning(null, program), true);
  assert.equal(storedRunning(row({ version: 1, live: null }), row('null')), false);
  assert.equal(storedRunning(null, row(JSON.stringify({ version: 1, draft: {} }))), false);
  assert.equal(storedRunning(null, null), false);
  assert.equal(storedRunning('{', null), false);
  assert.equal(storedRunning(null, row('{')), false);
});
