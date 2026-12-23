import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exceeds, leftAtSignOut, unsentCopy } from './signOutCheck.ts';

const none = { online: true, sendWrites: async () => 0, sendAdds: async () => {}, adds: async () => 0, rejected: () => 0 };

test('a sign-out sends the widget adds within the wait and counts them only when they are still there', async () => {
  let queue = ['old', 'new'];
  let running = true;
  const sendAdds = async () => {
    // The first call joins a send that had read the queue before the newest add.
    queue = running ? queue.filter(id => id !== 'old') : [];
    running = false;
  };
  assert.equal(await leftAtSignOut(1000, { ...none, sendAdds, adds: async () => queue.length }), null);

  const failing = { ...none, sendAdds: async () => { throw new Error('offline'); }, adds: async () => 1, sendWrites: async () => 2 };
  assert.deepEqual(await leftAtSignOut(1000, failing), { waiting: 3, rejected: 0, unreadable: false });
  const stuck = { ...none, sendAdds: () => new Promise<void>(() => {}), adds: async () => 1 };
  assert.equal((await leftAtSignOut(20, stuck))?.waiting, 1);
  const offline = { ...none, online: false, sendAdds: async () => assert.fail(), adds: async () => 1 };
  assert.equal((await leftAtSignOut(1000, offline))?.waiting, 1);
});

test('what was typed while the question was open is asked about again, what was agreed to is not', () => {
  const agreed = { waiting: 1, rejected: 1, unreadable: false };
  assert.equal(exceeds(agreed, agreed), false);
  assert.equal(exceeds({ ...agreed, waiting: 0 }, agreed), false);
  for (const more of [{ waiting: 2 }, { rejected: 2 }, { unreadable: true }]) assert.equal(exceeds({ ...agreed, ...more }, agreed), true);
});

test('refused lines and a queue that cannot be read also ask first, each saying what helps', async () => {
  let refused = 0;
  // A write answered during the wait turns into a refused line.
  const rejected = (await leftAtSignOut(1000, { ...none, sendWrites: async () => { refused = 1; return 0; }, rejected: () => refused }))!;
  assert.deepEqual(rejected, { waiting: 0, rejected: 1, unreadable: false });
  assert.doesNotMatch(unsentCopy.message(rejected), /인터넷/);
  const unknown = (await leftAtSignOut(1000, { ...none, adds: async () => { throw new Error('SQLITE_BUSY'); } }))!;
  assert.deepEqual(unknown, { waiting: 0, rejected: 0, unreadable: true });
  assert.doesNotMatch(unsentCopy.title(unknown), /0/);
  assert.match(unsentCopy.message({ waiting: 1, rejected: 1, unreadable: false }), /인터넷.*\n.*빠른 추가/);
});
