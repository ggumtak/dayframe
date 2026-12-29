import assert from 'node:assert/strict';
import { test } from 'node:test';

import { claimPlan } from './ownership.ts';

const plan = (marker: string | null, records: string | null = null, preferences: string | null = null) => claimPlan('me', { marker, records, preferences });

test('the same account keeps everything, another one finds nothing of the last', () => {
  assert.deepEqual(plan('me', 'me', 'me'), { clear: false, previous: 'me' });
  assert.deepEqual(plan('other', 'other', 'other'), { clear: true, previous: 'other' });
  // Its records are already put away after a sign-out by the server.
  assert.deepEqual(plan('other', '', 'other'), { clear: true, previous: 'other' });
});

test('a missing marker is not another account', () => {
  assert.deepEqual(plan(null, 'me', 'me'), { clear: false, previous: 'me' });
  assert.deepEqual(plan('', 'me', null), { clear: false, previous: 'me' });
  assert.deepEqual(plan(null, null, 'me'), { clear: false, previous: 'me' });
  assert.deepEqual(plan(null, '', 'me'), { clear: false, previous: 'me' });
  assert.deepEqual(plan(null), { clear: false, previous: null });
});

test('without the marker another account named elsewhere still counts, its records first', () => {
  assert.deepEqual(plan(null, 'other', 'other'), { clear: true, previous: null });
  assert.deepEqual(plan(null, '', 'other'), { clear: true, previous: null });
  assert.deepEqual(plan(null, 'other', 'me'), { clear: true, previous: null });
  // Cut off between the two while signing in, long after the last one was cleared.
  assert.deepEqual(plan(null, 'me', 'other'), { clear: false, previous: 'me' });
});
