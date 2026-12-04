import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ApiFailure, isPermanentFailure, isServerError, isUnreachable, MutationAbortedError, rejectsField, shouldRetryWrite,
  STALLED_WRITE_FAILURES, WRITE_RETRY_CAP_MS, writeRetryDelay, WriteStallTracker,
} from './apiErrors.ts';

test('queued writes are dropped only for answers no retry can change', () => {
  assert.equal(shouldRetryWrite(new TypeError('Network request failed')), true);
  assert.equal(shouldRetryWrite(new DOMException('Aborted', 'AbortError')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(500, 'SERVER', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(503, 'HTTP_503', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(429, 'RATE_LIMITED', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(401, 'UNAUTHORIZED', 'x')), true);
  assert.equal(shouldRetryWrite(new ApiFailure(400, 'INVALID_INPUT', 'x')), false);
  assert.equal(shouldRetryWrite(new ApiFailure(409, 'CONFLICT', 'x')), false);
  assert.equal(shouldRetryWrite(new MutationAbortedError()), false);
  assert.equal(isPermanentFailure(new ApiFailure(401, 'UNAUTHORIZED', 'x')), true);
  assert.equal(isUnreachable(new Error('timeout')), true);
  assert.equal(isUnreachable(new MutationAbortedError()), false);
});

test('a rejected field is recognised from the validation message', () => {
  const error = new ApiFailure(400, 'INVALID_INPUT', 'Check the supplied fields', ['Unrecognized key: "completed_at"']);
  assert.equal(rejectsField(error, 'completed_at'), true);
  assert.equal(rejectsField(error, 'title'), false);
  assert.equal(rejectsField(new ApiFailure(409, 'STALE_RESOURCE', 'x'), 'completed_at'), false);
});

test('a write the server keeps failing is reported once, after the eighth 5xx in a row', () => {
  const tracker = new WriteStallTracker();
  const server = new ApiFailure(500, 'SERVER', 'x');
  for (let i = 1; i < STALLED_WRITE_FAILURES; i += 1) assert.equal(tracker.failed(1, server), false);
  assert.equal(tracker.stalled, false);
  assert.equal(tracker.failed(1, server), true);
  assert.equal(tracker.stalled, true);
  assert.equal(tracker.failed(1, server), false, 'logged only once');
  tracker.settled(1);
  assert.equal(tracker.stalled, false);
  for (let i = 0; i < STALLED_WRITE_FAILURES; i += 1) tracker.failed(2, server);
  assert.equal(tracker.stalled, true);
  tracker.clear();
  assert.equal(tracker.stalled, false);
});

test('an unreachable try breaks the run of 5xx failures', () => {
  const tracker = new WriteStallTracker(3);
  const server = new ApiFailure(503, 'HTTP_503', 'x');
  tracker.failed(7, server);
  tracker.failed(7, server);
  tracker.failed(7, new TypeError('Network request failed'));
  assert.equal(tracker.failed(7, server), false);
  assert.equal(tracker.failed(7, new ApiFailure(429, 'RATE_LIMITED', 'x')), false);
  assert.equal(tracker.stalled, false);
});

test('queued writes back off to 5 minutes on 5xx and 30 seconds otherwise', () => {
  assert.equal(writeRetryDelay(0, new ApiFailure(500, 'SERVER', 'x')), 1000);
  assert.equal(writeRetryDelay(20, new ApiFailure(500, 'SERVER', 'x')), WRITE_RETRY_CAP_MS);
  assert.equal(writeRetryDelay(20, new TypeError('offline')), 30_000);
  assert.equal(isServerError(new ApiFailure(502, 'HTTP_502', 'x')), true);
  assert.equal(isServerError(new ApiFailure(429, 'RATE_LIMITED', 'x')), false);
});
