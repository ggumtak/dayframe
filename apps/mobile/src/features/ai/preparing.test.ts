import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createClaims, stillTaken } from './preparing.ts';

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

test('the box is emptied only while it is in the same room with the text that was taken', () => {
  const taken = { room: 'a', text: '일기 읽어 줘' };
  assert.equal(stillTaken(taken, { room: 'a', text: ' 일기 읽어 줘\n' }), true);
  assert.equal(stillTaken(taken, { room: 'a', text: '일기 읽어 줘 그리고' }), false);
  assert.equal(stillTaken(taken, { room: 'b', text: '일기 읽어 줘' }), false);
  assert.equal(stillTaken(taken, { room: 'a' }), false);
});
