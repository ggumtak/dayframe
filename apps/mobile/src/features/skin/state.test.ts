import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { buildBackup } from '../backup/format.ts';
import { decodeBackup, encodeBackup } from '../backup/streamFormat.ts';
import { logicalToday } from '../../lib/dayMath.ts';

import {
  checksKey, checksOf, exportSkin, fileOf, mark, parseRoutine, plan, readFile, save, skinDay, skinKey, toggle,
} from './state.ts';

const input = {
  title: '솜별 ☁️',
  week: Array(7).fill(['구름섬', 'night']),
  routines: [
    { title: '구름섬', blocks: [{ steps: ['별비 폼', '가루별 밤'] }, { paragraph: ' 끝  ' }] },
    { id: 'night', title: '반달', blocks: [{ steps: ['별비 폼'] }] },
  ],
  exercise: { title: '산책', before: [{ steps: ['비눗별'] }], after: [{ steps: ['바람꽃'] }] },
};
let n = 0;
const generate = () => 'id' + ++n;
const doc = parseRoutine(input, generate);
const day = '2026-12-14';

test('skin · logical day follows the same wall clock as tasks, including before start, evening and DST', () => {
  for (const [zone, iso, start, when, half] of [
    ['Asia/Seoul', '2026-12-14T03:59+09:00', 4, '2026-12-13', 1],
    ['Asia/Seoul', '2026-12-14T04:00+09:00', 4, day, 0],
    ['Asia/Seoul', '2026-12-14T17:59+09:00', 0, day, 0],
    ['Asia/Seoul', '2026-12-14T18:00+09:00', 0, day, 1],
    ['America/New_York', '2026-03-08T07:30:00Z', 4, '2026-03-07', 1],
  ] as const) {
    const now = Temporal.Instant.from(iso);
    const value = skinDay(now.toZonedDateTimeISO(zone), start);
    assert.equal(value.date, logicalToday(zone, start, now).toString());
    assert.equal(value.date, when);
    assert.equal(value.half, half);
    assert.equal(value.index, Temporal.PlainDate.from(when).dayOfWeek - 1);
  }
});

test('skin · stable IDs preserve checks over edits, exercise precedes morning only, undo and rollover are independent', () => {
  const morning = plan(doc, 0, 0, true);
  assert.deepEqual(morning.groups.map(v => v.label), ['운동 전', '운동 후', '아침 루틴']);
  assert.deepEqual(morning.steps.map(v => v.text), ['비눗별', '바람꽃', '별비 폼', '가루별 밤']);
  assert.equal(plan(doc, 0, 1, true).steps.length, 1);
  const id = mark(0, morning.steps[2]);
  let book = toggle(toggle(save(new Map(), undefined, doc), day), day, id);
  const edited = parseRoutine({ ...input, routines: [input.routines[1],
    { title: '구름섬', blocks: [{ steps: ['가루별 밤', '별비 폼', '솔별'] }] }] }, generate, doc);
  book = save(book, doc, edited);
  assert.equal(edited.week[0][0], doc.week[0][0]);
  assert.equal(mark(0, plan(edited, 0, 0, false).steps[1]), id);
  assert.deepEqual(checksOf(book, day), { version: 1, exercise: true, checked: [id] });
  assert.deepEqual(checksOf(book, '2026-12-15'), { version: 1, exercise: false, checked: [] });
  assert.deepEqual(checksOf(toggle(book, day, id), day).checked, []);
  assert.throws(() => parseRoutine(input));
  assert.throws(() => parseRoutine({ ...doc, week: input.week }));
  assert.throws(() => readFile({ ...fileOf(book), previous: { ...doc, future: true } }));
});

test('skin · rectangular tables accept two through six columns including a ten-row, five-column table', () => {
  function withTable(width: number) {
    const table = Array.from({ length: 10 }, (_, i) => Array.from({ length: width }, (_, j) => '솜별 ' + i + ' · ' + j));
    const value = { ...doc, intro: [{ table }] };
    assert.deepEqual(parseRoutine(value), value);
  }
  for (const width of [2, 3, 4, 5, 6]) withTable(width);
  for (const width of [1, 7]) assert.throws(() => withTable(width), /2–6/);
});

test('skin · an open editor and an additive backup both preserve a different document', async () => {
  const first = save(new Map(), undefined, doc);
  const remote = { ...doc, title: '다른 기기' };
  const draft = { ...doc, title: '아직 쓰는 중' };
  const book = toggle(save(save(first, doc, remote), doc, draft), day);
  assert.deepEqual(fileOf(book), { version: 1, document: remote, previous: doc, copies: [draft] });
  const pages = exportSkin(book);
  const empty = { profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
    habits: [], habit_logs: [], focus_sessions: [] };
  const backup = buildBackup(empty, pages, { version: '1', update: '' }, new Date(),
    { owner: 'A', partial: true, bucket: [], deletedIds: [] });
  const bytes = [...encodeBackup(backup)];
  const restored = await decodeBackup(async () => bytes.shift() ?? new Uint8Array());
  assert.deepEqual(restored.device, pages);
  assert.deepEqual(mergeDevice(pages, restored.device), {});
  const writes = mergeDevice(exportSkin(first), pages);
  assert.deepEqual(readFile(JSON.parse(writes[skinKey])).copies, [remote, draft]);
  assert.equal(writes[checksKey(day)], pages[checksKey(day)]);
  assert.throws(() => sanitizeDevice({ [skinKey]: '{"version":2}' }));
});
