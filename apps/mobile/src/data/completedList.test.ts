import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure } from '../lib/apiErrors.ts';
import type { Task } from '../lib/shared.ts';
import { createCompletedList } from './completedList.ts';

const START = Date.parse('2026-12-01T00:00:00Z');
const order = (a: Task, b: Task) => a.position - b.position || (a.id < b.id ? -1 : 1);

/** A server with its own clock, and the app's list of it. */
function setup() {
  let clock = START;
  const rows = new Map<string, Task>();
  const asked: string[] = [];
  const stamp = () => new Date((clock += 1000)).toISOString();
  const put = (id: string, change: Partial<Task> = {}) =>
    rows.set(id, { position: 0, completed_at: stamp(), kind: 'focus', ...rows.get(id), ...change, id, updated_at: stamp() } as Task);
  const finished = () => [...rows.values()].filter(row => row.completed_at).sort(order);
  const list = createCompletedList({
    all: async () => { asked.push('all'); return finished(); },
    changed: async since => { asked.push('changed'); return [...rows.values()].filter(row => Date.parse(row.updated_at) >= Date.parse(since)); },
    from: async offset => { asked.push('from'); return finished().slice(offset, offset + 2); },
  }, () => clock);
  return { rows, asked, put, finished, list, pass: (ms: number) => { clock += ms; } };
}

test('after the first read only what changed is asked for', async () => {
  const { asked, put, finished, list, pass } = setup();
  for (let n = 0; n < 50; n++) put('t' + n, { position: n % 7 });
  assert.deepEqual(await list.read('A'), finished());
  pass(3_600_000);
  put('new');
  put('t4', { title: 'renamed', position: 30 });
  put('t5', { completed_at: null }); // reopened
  put('open', { completed_at: null });
  assert.deepEqual(await list.read('A'), finished());
  assert.deepEqual(await list.read('A'), finished());
  assert.deepEqual(asked, ['all', 'changed', 'from', 'changed', 'from']);
});

test('a deleted row, another account, a sign-out and a long time read everything', async () => {
  const { rows, asked, put, finished, list, pass } = setup();
  for (let n = 0; n < 5; n++) put('t' + n);
  const whole = async (owner: string, fresh = false) => {
    asked.length = 0;
    assert.deepEqual(await list.read(owner, fresh), finished());
    return asked.includes('all');
  };
  assert.ok(await whole('A'));
  for (const id of ['t2', 't4', 't0']) {
    rows.delete(id);
    if (id === 't0') put('instead');
    assert.ok(await whole('A'), id);
    assert.ok(!await whole('A'));
  }
  assert.ok(await whole('B'));
  assert.ok(await whole('B', true));
  pass(7 * 3_600_000);
  assert.ok(await whole('B'));
  list.forget();
  assert.ok(await whole('B'));
  rows.clear();
  assert.ok(await whole('B'));
  assert.ok(!await whole('B'));
});

test('a confirmed kind stays, and a list read before the last one is not built on', async () => {
  const { rows, put, list, finished } = setup();
  put('a');
  await list.read('A');
  rows.set('a', { ...rows.get('a')!, kind: 'check' });
  list.setKind('a', 'check');
  for (let n = 0; n < 400; n++) put('b' + n, { completed_at: null }); // the change is now long ago
  assert.equal((await list.read('A'))[0].kind, 'check');
  const slow = list.read('A');
  list.forget();
  await slow;
  put('c');
  assert.deepEqual(await list.read('A'), finished());
});

test('a kind changed elsewhere has everything read again, the kinds of other tasks do not', async () => {
  const { rows, asked, put, list, finished } = setup();
  put('a');
  put('b', { kind: 'check' });
  put('open', { completed_at: null });
  list.matchKinds(new Set(['b'])); // nothing is known yet
  await list.read('A');
  for (const checks of [['b'], ['b', 'open'], ['b', 'open', 'unknown']]) list.matchKinds(new Set(checks));
  await list.read('A');
  assert.deepEqual(asked, ['all', 'changed', 'from']);
  for (const [id, kind, checks] of [['a', 'check', ['a', 'b']], ['b', 'focus', ['a']]] as const) {
    rows.set(id, { ...rows.get(id)!, kind }); // which leaves no stamp
    asked.length = 0;
    list.matchKinds(new Set(checks));
    assert.deepEqual(await list.read('A'), finished());
    assert.deepEqual(asked, ['all']);
  }
});

test('a refused look for changes reads everything, a lost connection does not', async () => {
  const { put, finished, asked } = setup();
  put('a');
  let error: Error = new ApiFailure(403, 'FORBIDDEN', '');
  const list = createCompletedList({ all: async () => { asked.push('all'); return finished(); }, changed: async () => { throw error; }, from: async () => [] });
  await list.read('A');
  put('b');
  assert.deepEqual(await list.read('A'), finished());
  error = new TypeError('offline');
  await assert.rejects(list.read('A'), TypeError);
  assert.deepEqual(asked, ['all', 'all']);
});

test('a kind written while a read is under way is not replaced by the older one', async () => {
  const { put, finished } = setup();
  put('a');
  let during = () => {};
  const list = createCompletedList({
    all: async () => finished(), changed: async () => { during(); return []; }, from: async () => finished().slice(-1),
  });
  await list.read('A');
  during = () => list.setKind('a', 'check');
  await list.read('A');
  during = () => {};
  assert.equal((await list.read('A'))[0].kind, 'check');
});

test('any mix of changes gives the server\'s list', async () => {
  let seed = 3;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  for (let run = 0; run < 300; run++) {
    const { rows, put, finished, list, pass } = setup();
    for (let step = 0; step < 25; step++) {
      for (let n = random(4); n > 0; n--) {
        const id = 't' + random(12);
        if (random(4) === 0) rows.delete(id);
        else put(id, { completed_at: random(3) ? 'x' : null, position: random(5) });
      }
      pass(random(2) * 900_000);
      assert.deepEqual(await list.read('A'), finished());
    }
  }
});
