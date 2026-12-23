import assert from 'node:assert/strict';
import { test } from 'node:test';

import { recordKeys } from '../sync/records.ts';
import { mergeBoxDrafts, parseBoxDrafts } from './boxDraftsModel.ts';

test('a box keeps its own text and an empty one drops only its own', () => {
  const both = mergeBoxDrafts({ mistake: '우산을 두고 나왔다' }, { insight: '', resolve: '하루에 한 번은 걷기' });
  assert.deepEqual(both, { mistake: '우산을 두고 나왔다', resolve: '하루에 한 번은 걷기' });
  // The kind chip was changed before leaving: one text, one kind.
  assert.deepEqual(mergeBoxDrafts(both, { insight: '하루에 한 번은 걷기', resolve: '' }),
    { mistake: '우산을 두고 나왔다', insight: '하루에 한 번은 걷기' });
  assert.deepEqual(mergeBoxDrafts(both, { mistake: ' \n' }), { resolve: '하루에 한 번은 걷기' });
});

test('nothing changed means nothing to write', () => {
  const drafts = { mistake: '우산' };
  assert.equal(mergeBoxDrafts(drafts, { mistake: '우산' }), drafts);
  assert.equal(mergeBoxDrafts(drafts, { insight: '', resolve: '' }), drafts);
});

test('only text comes back from the phone, no longer than its box allows', () => {
  assert.deepEqual(parseBoxDrafts('{"mistake":3,"insight":"걷기","other":"x"}'), { insight: '걷기' });
  assert.deepEqual(parseBoxDrafts('null'), {});
  assert.ok((parseBoxDrafts(JSON.stringify({ mistake: 'ㄱ'.repeat(200_000) })).mistake?.length ?? 0) < 200_000);
});

test('a draft stays on this phone', () => {
  assert.ok(!recordKeys.includes('dayframe-box-drafts-v1'));
});
