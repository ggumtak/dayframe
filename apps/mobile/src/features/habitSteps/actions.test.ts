import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';

import { confirmCopy } from '../../components/confirmCopy.ts';
import { parseStepOperation, undoBatch } from './assistant.ts';
import { stepCopy } from './copy.ts';
import { checkboxIntent, editStep, viewSteps } from './state.ts';

const id = () => crypto.randomUUID();
const source = `
  export const state = { logs: [], writes: [] };
  export const getPersonalPrefs = () => ({ dayStartHour: 4, startOfWeek: 1 });
  export const queryClient = { getQueryData: () => state.habits }, keys = {};
  export const claimedAccountId = () => 'owner', uuid = () => crypto.randomUUID();
  export const stepProtection = () => undefined, accessSteps = async (_, change) => {
    if (change) {
      state.book = change(state.book);
      if (state.lost) throw Error('lost');
    }
    return state.book;
  };
  export const checkInFromStep = async (...args) => { state.writes.push(args); return state.confirmed; }, habitHistory = () => state.logs,
    periodProgress = () => 0, checkInMessage = () => '', habitDateLabel = () => '';
`;
const url = 'data:text/javascript,' + encodeURIComponent(source);

async function loadActions() {
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (!ctx.parentURL?.endsWith('/habitSteps/actions.ts')) return next(s, ctx);
    if (s === '@tanstack/react-query') return next(s, ctx);
    if (s === '@/lib/dayMath') return next('../../lib/dayMath.ts', ctx);
    if (s.startsWith('@/')) return { shortCircuit: true, url };
    return next(s + '.ts', ctx);
  } });
  try { return await import('./actions.ts'); }
  finally { hooks.deregister(); }
}

test('only a fresh direct tap logs, retries and assistant changes do not, guards respect draft and confirmation fields', async () => {
  const { state } = await import(url);
  const { commitStep, stepToday, tapStep } = await loadActions();
  const habit = { id: id(), name: 'A', start_date: '2000-01-01', timezone: 'Asia/Seoul', cadence: 'daily', target_count: 1 };
  const owner = 'owner', step = id(), other = id(), date = stepToday(habit);
  state.habits = [habit];
  state.book = new Map();
  for (const key of [step, other]) {
    state.book = editStep(state.book, habit.id, date, { kind: 'add', title: 'X', step: key, name: 'A' }, id()).next;
  }
  const check = { kind: 'set', step, checked: true } as const;
  await commitStep(owner, habit, date, { ...check, step: other });
  await commitStep(owner, habit, date, { kind: 'rename', title: 'Y', step }, { originalTitle: 'X' });
  const rows = viewSteps(state.book, habit.id, date);
  assert.equal(rows[0].title, 'Y');
  await assert.rejects(commitStep(owner, habit, date, { kind: 'rename', title: 'Z', step }, { originalTitle: 'X' }));
  state.habits = [{ ...habit, name: 'changed' }];
  await assert.rejects(commitStep(owner, habit, date, { kind: 'delete', step }, { expected: rows, expectedName: 'A' }));
  state.habits = [habit];
  await commitStep(owner, habit, date, check);
  await assert.rejects(commitStep(owner, habit, date, { kind: 'delete', step }, { expected: rows, expectedName: 'A' }));
  await commitStep(owner, habit, date, { ...check, checked: false });
  state.lost = true;
  const tap = checkboxIntent(undefined, rows[0], date, id);
  await tapStep(owner, habit, tap, false);
  state.lost = false;
  await tapStep(owner, habit, tap, true);
  assert.equal(viewSteps(state.book, habit.id, date)[0].checked, true);
  assert.deepEqual(state.writes, []);
  await commitStep(owner, habit, date, { ...check, checked: false });
  onlineManager.setOnline(false);
  try {
    await tapStep(owner, habit, { ...tap, op: id() }, false);
    assert.equal(viewSteps(state.book, habit.id, date)[0].checked, true);
  } finally { onlineManager.setOnline(true); }
  assert.deepEqual(state.writes, []);
  await commitStep(owner, habit, date, { ...check, checked: false });
  state.confirmed = false;
  const refused = await tapStep(owner, habit, { ...tap, op: id() }, false);
  assert.deepEqual(state.writes, [[owner, habit.id, date, '']]);
  assert.equal(await refused.checkIn, false);
});

test('confirmed duplicate deletions use the preceding saved rows but reject an external change', async () => {
  const { state } = await import(url);
  const { applyStepProposal, commitStep, stepToday } = await loadActions();
  const habit = { id: id(), name: 'A', start_date: '2000-01-01', timezone: 'Asia/Seoul', cadence: 'daily', target_count: 1 };
  const owner = 'owner', date = stepToday(habit);
  state.habits = [habit];
  state.book = new Map();
  for (const step of [id(), id()]) {
    await commitStep(owner, habit, date, { kind: 'add', step, name: habit.name, title: 'X' });
  }
  const rows = viewSteps(state.book, habit.id, date);
  const [first, second] = rows.map(row => parseStepOperation({
    kind: 'delete_habit_step', target_id: habit.id, params: [{ key: 'step_id', value: row.id }],
  }, () => ({ date, today: date, name: habit.name, rows, archived: false, uuid: id }))!);
  for (const order of [[second, first], [first, second]]) {
    const batch = new Map(), inverses = [];
    for (const proposal of order) inverses.push(await applyStepProposal(owner, habit, proposal, batch));
    assert.deepEqual(viewSteps(state.book, habit.id, date), []);
    assert.ok(await undoBatch(inverses));
    assert.deepEqual(viewSteps(state.book, habit.id, date), rows);
  }
  const batch = new Map();
  await applyStepProposal(owner, habit, second, batch);
  await commitStep(owner, habit, date, { kind: 'set', step: rows[0].id, checked: true });
  await assert.rejects(applyStepProposal(owner, habit, first, batch), { message: stepCopy.stale });
  assert.deepEqual(viewSteps(state.book, habit.id, date), [{ ...rows[0], checked: true }]);
});

test('undoing a deleted step restores its title, place and check once, and never for another account', async () => {
  const { state } = await import(url);
  const { commitStep, stepToday, undoDelete } = await loadActions();
  const habit = { id: id(), name: 'A', start_date: '2000-01-01', timezone: 'Asia/Seoul', cadence: 'daily', target_count: 1 };
  const owner = 'owner', date = stepToday(habit), steps = [id(), id(), id()];
  state.habits = [habit];
  state.book = new Map();
  for (const step of steps) await commitStep(owner, habit, date, { kind: 'add', step, name: habit.name, title: step });
  await commitStep(owner, habit, date, { kind: 'set', step: steps[1], checked: true });
  const rows = viewSteps(state.book, habit.id, date);
  const { op } = await commitStep(owner, habit, date, { kind: 'delete', step: steps[1] }, { expected: rows });
  assert.equal(viewSteps(state.book, habit.id, date).length, 2);
  await assert.rejects(undoDelete('other', habit, op)());
  // An edit made after the deletion stays.
  await commitStep(owner, habit, date, { kind: 'rename', step: steps[0], title: 'later' });
  const undo = undoDelete(owner, habit, op);
  await undo();
  const restored = [{ ...rows[0], title: 'later' }, rows[1], rows[2]];
  assert.deepEqual(viewSteps(state.book, habit.id, date), restored);
  const book = state.book;
  await undo();
  assert.equal(state.book, book);
});

test('foreground wake refreshes a foreign 04:00 day while device day stays fixed', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T18:59:00Z') });
  const react = `
    export const useMemo = f => f(), useCallback = f => f;
    export const store = {};
    export const useSyncExternalStore = (subscribe, read) => {
      store.close = subscribe(() => { store.dates = read(); });
      return read();
    };
    export const AppState = { addEventListener: (_, fn) => { store.resume = fn; return { remove() {} }; } };
  `;
  const mocks = 'data:text/javascript,' + encodeURIComponent(react);
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (!ctx.parentURL?.endsWith('/lib/clock.ts')) return next(s, ctx);
    if (s === './dates') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(
      'export * from "' + new URL('../../lib/dayMath.ts', import.meta.url).href + '"; export const deviceTimeZone = () => "UTC"; ' +
      'export { Temporal } from "' + next('@js-temporal/polyfill', ctx).url + '";') };
    return { shortCircuit: true, url: mocks };
  } });
  const { store } = await import(mocks);
  try {
    const { useHabitDates } = await import('../../lib/clock.ts');
    const zones = [{ timezone: 'UTC' }, { timezone: 'Asia/Seoul' }];
    assert.equal(useHabitDates(zones, 4).get('Asia/Seoul'), '2026-12-20');
    t.mock.timers.tick(60_000);
    store.resume('active');
    assert.equal(store.dates, '2026-12-20,2026-12-21');
    const detail = readFileSync(new URL('../../app/habit/[id].tsx', import.meta.url), 'utf8');
    assert.ok(detail.indexOf('dayTypes.useValue()') < detail.indexOf('if (!habit || !day)'));
  } finally { store.close?.(); hooks.deregister(); }
});

test('batch deletion uses the same retention notice as detail and assistant', () => {
  assert.ok(confirmCopy.habitWarning.includes(stepCopy.detached));
  const batch = readFileSync(new URL('../habits/HabitBatchBar.tsx', import.meta.url), 'utf8');
  assert.match(batch, /message=\{confirmCopy.habitWarning\}/);
});
