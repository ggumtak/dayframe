import assert from 'node:assert/strict';
import { test } from 'node:test';

import { forAuthClient, sessionOwner } from './storedSession.ts';

const whole = { access_token: 'a', refresh_token: 'r', expires_at: 1, user: { id: 'me', email: 'me@example.test' } };
const raw = (change: object = {}) => JSON.stringify({ ...whole, ...change });

test('only a row that is gone means that nobody is signed in', () => {
  assert.equal(sessionOwner(null), null);
  assert.deepEqual(sessionOwner(raw()), { id: 'me', email: 'me@example.test' });
  assert.deepEqual(sessionOwner(raw({ expires_at: undefined, user: { id: 'me' } })), { id: 'me', email: null });
  for (const unknown of ['', '{"acc', 'null', '1', raw({ user: undefined }), raw({ user: { id: '' } }), raw({ user: { id: ' ' } }), raw({ user: { id: 1 } }), raw({ refresh_token: '' })]) {
    assert.equal(sessionOwner(unknown), undefined, unknown);
  }
});

test('the auth client sees a whole session as it is, and one with a gap as run out', () => {
  assert.equal(forAuthClient(raw()), raw());
  assert.equal(forAuthClient(null), null);
  assert.deepEqual(JSON.parse(forAuthClient(raw({ access_token: undefined }))!), { ...whole, access_token: '', expires_at: 1 });
  // An end of 0 would be no end to the client.
  for (const expires_at of ['9999999999', null, 0]) assert.equal(JSON.parse(forAuthClient(raw({ expires_at }))!).expires_at, 1);
  assert.equal(forAuthClient(raw({ refresh_token: ' ' })), null);
});
