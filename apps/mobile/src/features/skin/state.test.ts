import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { productLabel, products } from './products.ts';
import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { buildBackup } from '../backup/format.ts';
import { decodeBackup, encodeBackup } from '../backup/streamFormat.ts';
import { logicalToday } from '../../lib/dayMath.ts';

import {
  checksKey, checksOf, exportSkin, fileOf, mark, parseRoutine, parseTicked, plan, readFile, save, saveTicked, skinDay, skinKey, type SkinBook, type Ticked,
  toggle, toggleAll,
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

test('skin · one box ticks a whole list and takes back only what it ticked', () => {
  const morning = plan(doc, 0, 0, true).steps.map(step => mark(0, step));
  const evening = mark(1, plan(doc, 0, 1, false).steps[0]);
  const start = toggle(toggle(toggle(save(new Map(), undefined, doc), day), day, morning[1]), day, evening);
  const all = toggleAll(start, day, morning);
  assert.deepEqual(new Set(checksOf(all.book, day).checked), new Set([...morning, evening]));
  assert.equal(checksOf(all.book, day).exercise, true);
  assert.deepEqual(all.ticked, morning.filter(id => id !== morning[1]));
  assert.deepEqual(checksOf(start, day).checked, [morning[1], evening]);
  // The same box again: the step ticked by hand, the other half and 운동 stay as they were.
  const undone = toggleAll(all.book, day, morning, all.ticked);
  assert.deepEqual(checksOf(undone.book, day), checksOf(start, day));
  assert.deepEqual(undone.ticked, []);
  // One taken off by hand in between, then the box twice.
  const again = toggleAll(toggle(all.book, day, morning[0]), day, morning, all.ticked);
  assert.deepEqual(checksOf(toggleAll(again.book, day, morning, again.ticked).book, day).checked, [morning[1], evening]);
  // Nothing remembered: a full list is cleared, and only that list.
  assert.deepEqual(checksOf(toggleAll(all.book, day, morning).book, day).checked, [evening]);
  // A remembered step that is no longer in the list is left alone.
  assert.deepEqual(checksOf(toggleAll(all.book, day, morning.slice(1), all.ticked).book, day).checked.includes(morning[0]), true);
});

/** The box as the screen uses it, over a disk that can refuse a save. */
function box(steps: string[]) {
  let book: SkinBook = new Map(), saved: string | null = null, broken = false;
  // Read back from its stored text every time, as after leaving the screen or closing the app.
  const store = { get: () => parseTicked(JSON.parse(saved ?? 'null')), set: (next: Ticked) => { saved = JSON.stringify(next); } };
  const run = (owner: string, date: string, id?: string) => saveTicked(store, owner, date, async edit => {
    const next = edit(book);
    if (broken) throw new Error('disk');
    book = next;
  }, (current, ticked) => {
    if (id) return { book: toggle(current, date, id), ticked: ticked.filter(step => step !== id) };
    const next = toggleAll(current, date, steps, ticked);
    return { book: next.book, ticked: ticked.filter(step => !steps.includes(step)).concat(next.ticked) };
  });
  return { run, store, checked: (date: string) => [...checksOf(book, date).checked].sort(), break: (on: boolean) => { broken = on; } };
}

test('skin · the box still takes back only its own after the screen was left, and forgets older days', async () => {
  const [a, b, c] = ['0:a', '0:b', '0:c'], next = '2026-12-15';
  const one = box([a, b, c]);
  await one.run('A', day, a);
  await one.run('A', day);
  assert.deepEqual(one.checked(day), [a, b, c]);
  await one.run('A', day);
  assert.deepEqual(one.checked(day), [a]);
  await one.run('A', day);
  await one.run('A', next);
  assert.deepEqual(one.store.get(), { owner: 'A', date: next, steps: [a, b, c] });
  // Another account's ticks are never this one's.
  await one.run('B', next, a);
  assert.deepEqual(one.store.get()?.owner, 'A');
  assert.equal(parseTicked({ owner: 'A', date: day, steps: [1] }), null);
  assert.equal(parseTicked(null), null);
});

test('skin · a save that fails leaves the box what it ticked, so trying again keeps a step ticked by hand', async () => {
  const [a, b, c] = ['0:a', '0:b', '0:c'];
  const one = box([a, b, c]);
  await one.run('A', day, a);
  one.break(true);
  await assert.rejects(one.run('A', day));
  one.break(false);
  await one.run('A', day);
  one.break(true);
  await assert.rejects(one.run('A', day));
  await assert.rejects(one.run('A', day, b));
  assert.deepEqual(one.checked(day), [a, b, c]);
  one.break(false);
  await one.run('A', day);
  assert.deepEqual(one.checked(day), [a]);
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

test('product view preserves step IDs, order, daily halves and every byte of the source', () => {
  const original = structuredClone(doc);
  const [am, pm] = original.routines;
  am.blocks.push({ bullets: ['비공개'] }, { table: [['a', 'b'], ['1', '2']] },
    { steps: [{ id: 'last', text: 'B-5 SPF 50+\n가볍게 펴 바르기' }] });
  original.week[6] = [pm.id, am.id];
  const before = JSON.stringify(original);
  const morning = products(original, 0, 0, false)[0].steps;
  assert.deepEqual(morning.map(s => s.text), ['별비 폼', '가루별 밤', 'B-5 SPF 50+']);
  assert.deepEqual(morning.map(s => s.id), plan(original, 0, 0, false).steps.map(s => s.id));
  assert.deepEqual(products(original, 6, 1, true)[0].steps, morning);
  assert.deepEqual(products(original, 0, 0, true).map(g => g.steps[0].text), ['비눗별', '바람꽃', '별비 폼']);
  assert.equal(mark(0, morning[2]), '0:last');
  assert.equal(mark(1, morning[2]), '1:last');
  assert.equal(JSON.stringify(original), before);
  assert.equal(productLabel('밤 2% 사용법: 살짝'), '밤 2%');
  assert.equal(productLabel('A/B: 10-20%'), 'A/B: 10-20%');
  assert.equal(productLabel('사용법: 그대로'), '사용법: 그대로');
});
