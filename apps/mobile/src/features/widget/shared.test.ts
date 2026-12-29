import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deliver, gaveUp, nextShared, noDelivery, opened } from './shared.ts';

const text = (id: string, length: number) => ({ id, text: id.repeat(length) });

test('hands over what fits together, and leaves the rest waiting', () => {
  assert.equal(nextShared([]), null);
  assert.deepEqual(nextShared([text('a', 2), text('b', 1)]), { ids: ['a', 'b'], text: 'aa\n\nb' });
  assert.deepEqual(nextShared([text('a', 15_000), text('b', 6_000), text('c', 1)])?.ids, ['a']);
});

test('one text too long still goes, long enough for the screen to say that it cuts it', () => {
  const next = nextShared([text('a', 900_000), text('b', 1)]);
  assert.deepEqual(next?.ids, ['a']);
  assert.ok(next.text.length > 20_000 && next.text.length < 50_000);
});

test('from another screen: opened, seen there, and let go of only once it was taken', () => {
  let at = noDelivery();
  assert.equal(deliver(at, false, false), 'open');
  at = opened(at, ['a'], false);
  assert.equal(deliver(at, true, true), 'wait');
  assert.equal(deliver(at, true, false), 'taken');
  assert.deepEqual(at.ids, ['a']);
});

test('with the screen open already, its empty address from before does not count as taken', () => {
  let at = noDelivery();
  assert.equal(deliver(at, true, false), 'open');
  at = opened(at, ['a'], true);
  assert.equal(deliver(at, true, false), 'wait');
  assert.equal(deliver(at, true, true), 'wait');
  assert.equal(deliver(at, true, false), 'taken');
});

test('waits while the screen still holds another text', () => assert.equal(deliver(noDelivery(), true, true), 'wait'));

test('a screen that does not come up is not opened for ever', () => {
  let at = noDelivery();
  for (let i = 0; i < 3; i++) {
    assert.equal(deliver(at, false, false), 'open');
    at = opened(at, ['a'], false);
  }
  assert.equal(deliver(at, false, false), 'wait');
  assert.ok(gaveUp(at));
});
