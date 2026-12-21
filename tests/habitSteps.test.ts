import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appendStep, catalogKey, checksKey, emptySteps, projectSteps, readSteps, shouldCheckIn, unionSteps,
  type StepAction, type StepPage,
} from '../packages/shared/habitSteps.ts';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const h = id(1), a = id(2), b = id(3), c = id(4), date = '2026-12-20', tomorrow = '2026-12-21';
const add = (step: string): StepAction => ({ kind: 'add', name: 'routine', step, title: 'same' });
const edit = (page: StepPage, change: StepAction, op: number, day = date, habit = h) =>
  appendStep(page, emptySteps, habit, day, change, id(op)).page;
const one = edit(emptySteps, add(a), 10), two = edit(one, add(b), 11), three = edit(two, add(c), 12);
const check = (step: string, checked: boolean, n: number, day = emptySteps) =>
  appendStep(three, day, h, date, { kind: 'set', step, checked }, id(n));
const project = (catalog: StepPage, day = emptySteps) => projectSteps(catalog, day, h, date);

test('three-way, duplicate and reversed delivery converge across conflicting checks and renames', () => {
  const left = check(a, true, 13).page, right = check(a, true, 14).page;
  const correction = check(a, false, 15, left).page;
  const other = check(b, true, 16).page;
  for (const pages of [[left, right, correction], [correction, left, right], [right, correction, left]]) {
    const day = unionSteps(checksKey(date), other, ...pages, left, other);
    assert.deepEqual(project(three, day).map(s => s.checked), [false, true, false]);
    assert.equal(Object.keys(day.ops).length, 4);
  }
  const l = edit(three, { kind: 'rename', step: a, title: 'left' }, 17);
  const r = edit(three, { kind: 'rename', step: a, title: 'right' }, 18);
  for (const page of [unionSteps(catalogKey, l, r), unionSteps(catalogKey, r, l)]) {
    assert.deepEqual(project(page, left)[0], { id: a, title: 'right', checked: true });
  }
  assert.throws(() => unionSteps(checksKey(date), left, check(a, false, 13).page));
});

test('concurrent additions and moves retain deleted slots, history and exact tombstones', () => {
  const additions = unionSteps(catalogKey, edit(one, add(b), 11), edit(one, add(c), 12));
  const first = edit(additions, { kind: 'move', step: c, after: null }, 20);
  const second = edit(additions, { kind: 'move', step: c, after: a }, 21);
  const gone = edit(additions, { kind: 'delete', step: a }, 22, tomorrow);
  const other = edit(additions, { kind: 'delete', step: a }, 23, tomorrow);
  const racing = edit(additions, { kind: 'rename', step: a, title: 'new' }, 24, tomorrow);
  for (const page of [unionSteps(catalogKey, first, second, gone, racing), unionSteps(catalogKey, racing, gone, second, first)]) {
    assert.deepEqual(project(page).map(s => s.id), [a, c, b]);
    assert.equal(project(page)[0].title, 'same');
    const checks = appendStep(additions, emptySteps, h, tomorrow, { kind: 'set', step: a, checked: true }, id(31)).page;
    const visible = (p: StepPage) => projectSteps(p, checks, h, tomorrow);
    assert.deepEqual(visible(page).map(s => s.id), [c, b]);
    const restored = edit(page, { kind: 'restore', deletion: id(22) }, 25, tomorrow);
    assert.deepEqual(visible(restored)[0], { id: a, title: 'new', checked: true });
    assert.deepEqual(visible(unionSteps(catalogKey, other, restored)), visible(page));
    assert.throws(() => edit(page, add(a), 26, tomorrow));
  }
});

test('only last direct false-to-true transitions on empty single-count days can log', () => {
  const x = check(a, true, 40), y = check(b, true, 41, x.page), z = check(c, true, 42, y.page);
  assert.deepEqual([x.last, y.last, z.last, check(c, true, 43, z.page).last, check(c, false, 44, z.page).last],
    [false, false, true, false, false]);
  const habit = { cadence: 'daily', target_count: 1, archived_at: null };
  for (const status of ['completed', 'skipped', 'frozen']) assert.equal(shouldCheckIn(z.last, habit, { status }), false);
  assert.ok(shouldCheckIn(z.last, habit, undefined));
  assert.ok(!shouldCheckIn(z.last, { ...habit, target_count: 3 }, null));
  assert.ok(shouldCheckIn(z.last, { ...habit, cadence: 'weekly', target_count: 3 }, null));
  assert.ok(!shouldCheckIn(z.last, { ...habit, archived_at: date }, null));
  assert.ok(projectSteps(three, z.page, h, tomorrow).every(s => !s.checked));
  assert.ok(project(three, z.page).every(s => s.checked));
  assert.equal(appendStep(three, z.page, h, date, { kind: 'set', step: c, checked: true }, id(42)).last, false);
});

test('link connects all dates including late offline edits. Foreign steps and invalid records are refused', () => {
  const target = id(60);
  const moved = edit(one, { kind: 'link', to: target }, 61, tomorrow);
  const merged = unionSteps(catalogKey, moved, three);
  assert.deepEqual(projectSteps(merged, check(a, true, 62).page, target, date), project(three, check(a, true, 62).page));
  assert.throws(() => edit(three, { kind: 'move', step: a, after: a }, 63));
  assert.throws(() => edit(three, { kind: 'delete', step: a }, 63, date, target));
  for (const title of [' ', 'a\nb', 'a'.repeat(121), ' a']) assert.throws(() => edit(one, { kind: 'rename', step: a, title }, 64));
  for (const patch of [{ counter: Number.MAX_SAFE_INTEGER + 1 }, { date: '2025-02-29' }, { foo: 1 }, { step: 'INVALID' }]) {
    assert.throws(() => readSteps(catalogKey, { v: 1, ops: { [id(10)]: { ...one.ops[id(10)], ...patch } } }));
  }
  assert.throws(() => readSteps(catalogKey, { v: 2, ops: {} }));
});

test('every free text field is JSONB-safe on input and decode, including hidden parent names', () => {
  for (const invalid of ['x\0', '\ud800x', 'x\udfff']) {
    assert.throws(() => edit(one, { kind: 'rename', step: a, title: invalid }, 90));
    for (const field of ['title', 'name']) {
      const add = { kind: 'add' as const, name: 'A', title: 'B', step: b, [field]: invalid };
      assert.throws(() => edit(one, add, 91));
      assert.throws(() => readSteps(catalogKey, { v: 1, ops: { [id(91)]: { ...add, habit: h, date, counter: 1 } } }));
    }
  }
  assert.doesNotThrow(() => edit(one, { kind: 'add', name: '🌅', title: '✅🍎', step: b }, 91));
});
