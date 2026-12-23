import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CHECK_ONLY_TAG, inferTaskKind, isHiddenTag, visibleTags } from '../packages/shared/taskKind.ts';

test('time alone and list defaults classify only on creation, explicit choices win', () => {
  const base = { timed: true, durationMinutes: null, listDefault: false };
  assert.equal(inferTaskKind(base), 'check');
  assert.equal(inferTaskKind({ ...base, timed: false }), 'focus');
  assert.equal(inferTaskKind({ ...base, durationMinutes: 10 }), 'focus');
  assert.equal(inferTaskKind({ ...base, durationMinutes: 10, listDefault: true }), 'check');
  assert.equal(inferTaskKind({ ...base, listDefault: true, override: 'focus' }), 'focus');
  assert.equal(inferTaskKind({ ...base, timed: false, override: 'check' }), 'check');
  assert.equal(inferTaskKind({ ...base, listDefault: true, hasPomodoro: true }), 'focus');
});

test('reserve exactly the normalized name', () => {
  assert.ok(isHiddenTag('  __DF_CheckOnly '));
  const visible = [{ name: '__df_checkonly2' }, { name: '_shopping' }];
  assert.deepEqual(visibleTags([...visible, { name: CHECK_ONLY_TAG }]), visible);
});
