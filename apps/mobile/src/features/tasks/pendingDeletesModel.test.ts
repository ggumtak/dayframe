import assert from 'node:assert/strict';
import { test } from 'node:test';

import { linksAfterCopy, parsePending, withoutPending, withPending } from './pendingDeletesModel.ts';

test('deletes waiting behind an undo are remembered once each and forgotten when undone or done', () => {
  let pending = withPending([], ['a', 'b']);
  pending = withPending(pending, ['b', 'c']);
  assert.deepEqual(pending, ['a', 'b', 'c']);
  assert.deepEqual(withoutPending(pending, ['b']), ['a', 'c']);
  assert.deepEqual(withoutPending(pending, ['x']), pending);
});

test('a stored list reads back strings only', () => {
  assert.deepEqual(parsePending('["a", 3, null, "b"]'), ['a', 'b']);
  assert.deepEqual(parsePending('{}'), []);
});

test('after a copy each link names a task that exists, also when a copy was refused and its original stayed', () => {
  const after = (id: string) => ({ kind: 'task' as const, id });
  const copies = new Map([['x', 'x2'], ['y', 'y2']]);
  // As 묶기 leaves them: x waited for y, y for wake; next waited for x, last for y.
  const links = { x: after('y'), y: { kind: 'habit' as const, id: 'wake' }, x2: after('y2'), y2: { kind: 'habit' as const, id: 'wake' }, next: after('x2'), last: after('y2') };
  assert.deepEqual(linksAfterCopy(links, ['x', 'y'], new Set(), copies), { x2: links.x2, y2: links.y2, next: links.next, last: links.last });
  const kept = linksAfterCopy(links, ['y'], new Set(['x']), copies);
  assert.deepEqual([kept.x, kept.next, kept.last, kept.y], [after('y2'), after('x'), after('y2'), undefined]);
  assert.equal(linksAfterCopy(kept, [], new Set(), copies), kept);
});
