import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createClaims } from './preparing.ts';

test('one send at a time is prepared for a room, and only its own end lets the next one in', () => {
  const claim = createClaims();
  const first = claim('a')!;
  assert.ok(first);
  assert.equal(claim('a'), null);
  assert.ok(claim('b'));
  first();
  const second = claim('a');
  assert.ok(second);
  // The first send ends long after its request began.
  first();
  assert.equal(claim('a'), null);
});
