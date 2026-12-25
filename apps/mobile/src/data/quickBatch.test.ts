import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure, MutationAbortedError } from '../lib/apiErrors.ts';
import { rejectedLine, rejectedNote, splitQuickBatch, withRejectedNote } from './quickBatch.ts';

test('a batch keeps only rejected lines for editing, measured by parsed title, preserving order and duplicates', () => {
  const long = { title: 'ㄱ'.repeat(501) };
  const good = { title: '글'.repeat(500), rawLine: '내일 ' + '글'.repeat(500) };
  const blank = { title: '  ' };
  assert.deepEqual(splitQuickBatch([long, good, blank, good], false), {
    accepted: [good, good], rejected: [long, blank],
  });
});

test('a checklist with an invalid parent or child stays editable as a single draft', () => {
  const good = { title: '정리' }, long = { title: 'ㄱ'.repeat(501) };
  for (const lines of [[good, long], [long, good]]) {
    assert.deepEqual(splitQuickBatch(lines, true), { accepted: [], rejected: lines });
  }
  assert.deepEqual(splitQuickBatch([good, good], true), { accepted: [good, good], rejected: [] });
});

test('only a terminal create rejection needs an editable copy after reconnect', () => {
  const vars = {
    id: 'one', batchLine: { text: '금요일 모임', plainText: true },
    input: { notes: '공통', parent_task_id: 'parent', project_id: null, section_id: null },
  };
  const error = (status: number) => new ApiFailure(status, 'TEST', '');
  for (const reason of [error(429), error(401), error(503), new Error('offline'), new MutationAbortedError()]) {
    assert.equal(rejectedLine(reason, vars), undefined);
  }
  assert.equal(rejectedLine(error(400), { ...vars, batchLine: undefined }), undefined);
  assert.deepEqual(rejectedLine(error(400), JSON.parse(JSON.stringify(vars))), {
    id: 'one', text: '금요일 모임', plainText: true, notes: '공통', parentTaskId: 'parent', projectId: null, sectionId: null,
  });
});

test('a note is set aside only when no retry can save it', () => {
  const note = { id: 'one', title: ' 여행 ', notes: '표', projectId: null };
  for (const reason of [new ApiFailure(503, 'BUSY', ''), new ApiFailure(401, 'TEST', ''), new Error('offline'), new MutationAbortedError()]) {
    assert.equal(rejectedNote(reason, note), undefined);
  }
  assert.deepEqual(rejectedNote(new ApiFailure(404, 'NOT_FOUND', ''), note), {
    id: 'one', text: '여행', plainText: true, notes: '표', projectId: null,
  });
  assert.equal(rejectedNote(new ApiFailure(404, 'NOT_FOUND', ''), { id: 'one', notes: '\n표\n숙소' })?.text, '표');
});

test('a refused note takes the place of the one it was typed on from, and of no other', () => {
  const row = (id: string, notes: string) => ({ id, text: '여행', plainText: true, notes });
  const first = withRejectedNote([row('t', '다른 줄')], 't', '', row('1', '표'));
  assert.deepEqual(first, [row('t', '다른 줄'), row('note:t:1', '표')]);
  // Typed on. A draft opened from the old row must not show in place of the new text, hence the new id.
  const typed = withRejectedNote(first, 't', '표', row('2', '표 예매'));
  assert.deepEqual(typed.map(item => item.id), ['t', 'note:t:2']);
  // Written anew after the box was filled with the server's text: both stay.
  const again = withRejectedNote(typed, 't', '서버 글', row('3', '서버 글\n숙소'));
  assert.deepEqual(again.map(item => item.notes), ['다른 줄', '표 예매', '서버 글\n숙소']);
  assert.deepEqual(withRejectedNote(again, 't', '', row('4', '표 예매')), again);
  // Another to-do with the same text.
  assert.equal(withRejectedNote(again, 'u', '표 예매', row('5', '표 예매!')).length, 4);
});
