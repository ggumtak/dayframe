import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure, isPermanentFailure, isUnreachable, rejectsField, shouldRetryWrite } from './apiErrors.ts';

test('queued writes are dropped only for answers no retry can change', () => {
  assert.equal(shouldRetryWrite(new TypeError('Network request failed')), true);
  assert.equal(shouldRetryWrite(new DOMException('Aborted', 'AbortError')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(500, 'SERVER', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(503, 'HTTP_503', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(429, 'RATE_LIMITED', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(401, 'UNAUTHORIZED', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(400, 'INVALID_INPUT', 'x')), false);
  assert.equal(shouldRetryWrite(new ApiFailure(409, 'CONFLICT', 'x')), false);
  assert.equal(isPermanentFailure(new ApiFailure(401, 'UNAUTHORIZED', 'x')), true);
  assert.equal(isUnreachable(new Error('timeout')), true);
});

test('a rejected field is recognised from the validation message', () => {
  const error = new ApiFailure(400, 'INVALID_INPUT', 'Check the supplied fields', ['Unrecognized key: "completed_at"']);
  assert.equal(rejectsField(error, 'completed_at'), true);
  assert.equal(rejectsField(error, 'title'), false);
  assert.equal(rejectsField(new ApiFailure(409, 'STALE_RESOURCE', 'x'), 'completed_at'), false);
});
