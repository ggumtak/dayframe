import assert from 'node:assert/strict';
import { test } from 'node:test';

import { startableSessions } from './model.ts';

test('a start waits only while a first read or cache restore could still reveal a running session', () => {
  const list = [{ id: 'a' }];
  assert.equal(startableSessions({ data: list, fetchStatus: 'fetching' }, true), list);
  assert.equal(startableSessions({ fetchStatus: 'fetching' }, false), undefined);
  assert.equal(startableSessions({ fetchStatus: 'idle' }, true), undefined);
  assert.equal(startableSessions(undefined, true), undefined);
  // Offline cold start with nothing saved: main allowed this start, and nothing can be doubled.
  assert.deepEqual(startableSessions({ fetchStatus: 'paused' }, false), []);
  assert.deepEqual(startableSessions({ fetchStatus: 'idle' }, false), []);
  assert.deepEqual(startableSessions(undefined, false), []);
});
