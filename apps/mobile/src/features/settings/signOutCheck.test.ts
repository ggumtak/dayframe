import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newToastHostId, registerToastHost, showToast } from '../../lib/toast.ts';
import { exceeds, leftAtSignOut, unsentCopy } from './signOutCheck.ts';

const none = { online: true, sendWrites: async () => [], sendAdds: async () => {}, adds: async () => [], lateDone: async () => [], rejected: () => [] };

test('a sign-out sends the widget adds within the wait and counts them only when they are still there', async () => {
  let queue = ['old', 'new'];
  let running = true;
  const sendAdds = async () => {
    // The first call joins a send that had read the queue before the newest add.
    queue = running ? queue.filter(id => id !== 'old') : [];
    running = false;
  };
  assert.equal(await leftAtSignOut(1000, { ...none, sendAdds, adds: async () => queue }), null);

  const failing = { ...none, sendAdds: async () => { throw new Error('offline'); }, adds: async () => ['add'], sendWrites: async () => ['1', '2'] };
  assert.deepEqual(await leftAtSignOut(1000, failing), { waiting: ['1', '2', 'add'], rejected: [], unreadable: false });
  const stuck = { ...none, sendAdds: () => new Promise<void>(() => {}), adds: async () => ['add'] };
  assert.equal((await leftAtSignOut(20, stuck))?.waiting.length, 1);
  const offline = { ...none, online: false, sendAdds: async () => assert.fail(), adds: async () => ['add'] };
  assert.equal((await leftAtSignOut(1000, offline))?.waiting.length, 1);
});

test('a task finished from the timer that still waits for its list is asked about before a sign-out', async () => {
  assert.deepEqual((await leftAtSignOut(1000, { ...none, lateDone: async () => ['task'] }))?.waiting, ['task']);
  assert.equal((await leftAtSignOut(1000, { ...none, lateDone: async () => { throw new Error('unreadable'); } }))?.unreadable, true);
});

test('a delete still behind its undo is sent and counted before a sign-out', async () => {
  const unregister = registerToastHost(newToastHostId());
  const writes: string[] = [];
  const toast = { actionLabel: '실행 취소', onAction: () => assert.fail(), onDismiss: () => { writes.push('delete'); } };
  showToast('삭제했습니다.', toast);
  assert.deepEqual((await leftAtSignOut(1000, { ...none, sendWrites: async () => [...writes] }))?.waiting, ['delete']);
  unregister();
});

test('what was typed while the question was open is asked about again, what was agreed to is not', () => {
  const agreed = { waiting: ['a', 'b'], rejected: ['c'], unreadable: false };
  assert.equal(exceeds(agreed, agreed), false);
  assert.equal(exceeds({ ...agreed, waiting: ['b'] }, agreed), false);
  // One of them was sent meanwhile, so the number alone would look agreed to.
  for (const more of [{ waiting: ['b', 'new'] }, { rejected: ['new'] }, { unreadable: true }]) assert.equal(exceeds({ ...agreed, ...more }, agreed), true);
});

test('refused lines and a queue that cannot be read also ask first, each saying what helps', async () => {
  let refused: string[] = [];
  // A write answered during the wait turns into a refused line.
  const rejected = (await leftAtSignOut(1000, { ...none, sendWrites: async () => { refused = ['line']; return []; }, rejected: () => refused }))!;
  assert.deepEqual(rejected, { waiting: [], rejected: ['line'], unreadable: false });
  assert.doesNotMatch(unsentCopy.message(rejected), /인터넷/);
  const unknown = (await leftAtSignOut(1000, { ...none, adds: async () => { throw new Error('SQLITE_BUSY'); } }))!;
  assert.deepEqual(unknown, { waiting: [], rejected: [], unreadable: true });
  assert.doesNotMatch(unsentCopy.title(unknown), /0/);
  assert.match(unsentCopy.message({ waiting: ['1'], rejected: ['2'], unreadable: false }), /인터넷.*\n.*빠른 추가/);
});
