import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Task } from '../../lib/shared.ts';
import { AcceptChanged, acceptPlanningDraft, type ApplyDeps } from './applyDraft.ts';
import { type CalendarState, draftFocusToApply, reconcileDraft } from './draft.ts';
import type { PlanningDraft } from './extras.ts';

// Generic fixtures only.
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const A = id(1), B = id(2), C = id(3);
const date = '2026-12-21';
const due = '2026-12-21T00:00:00.000Z';
const owner = 'owner';
const draft: PlanningDraft = {
  version: 1, date, dayKind: 'rest', mitIds: [A, B], occurrences: [{ id: A, due }, { id: B, due }],
  updatedAt: '2026-12-20T13:00:00.000Z', writeId: id(100),
};
const kinds = [{ id: 'work' }, { id: 'rest' }];
const task = (n: number) => ({ id: id(n), parent_task_id: null, timezone: 'Asia/Seoul', due_at: due, all_day: false,
  completed_at: null, recurrence_rule: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' } as Task);
type Focus = { date: string; mitIds: string[] };

/**
 * One account's stores. `memory` is what the screen reads, `disk` what survives a restart. A failing write here
 * updates memory and never reaches the disk (the worst case), so a retry must write again, not trust memory.
 */
function world(start: { draft?: PlanningDraft; focus?: Focus } = {}) {
  const used = start.draft ?? draft;
  const focus = start.focus ?? { date: '', mitIds: [] };
  const state = {
    owner: owner as string | undefined, today: date, settled: false as boolean | undefined,
    draft: used as PlanningDraft | null, tasks: [task(1), task(2), task(3)],
    memory: { calendar: { kinds: {} } as CalendarState, focus },
    disk: { calendar: { kinds: {} } as CalendarState, focus },
    failKind: false, failFocus: false, finishOk: true, finishes: 0, kindWrites: 0, focusWrites: 0,
    finishedWith: undefined as Focus | undefined,
  };
  const deps: ApplyDeps = {
    owner: () => state.owner,
    today: () => state.today,
    settled: () => state.settled,
    draft: () => state.draft,
    review: () => reconcileDraft(used, state.tasks, kinds, state.memory.focus, state.memory.calendar),
    commitKind: async (day, kind, expected) => {
      const now = state.memory.calendar.kinds[day] ?? null;
      if (now !== expected && now !== kind) throw new AcceptChanged();
      state.memory.calendar = { kinds: { ...state.memory.calendar.kinds, [day]: kind } };
      if (state.failKind) throw new Error('disk');
      state.kindWrites += 1;
      state.disk.calendar = state.memory.calendar;
    },
    commitPriorities: async (day, ids, expected) => {
      const now = state.memory.focus.date === day ? state.memory.focus.mitIds : [];
      if (now.join() !== expected.join() && now.join() !== ids.join()) throw new AcceptChanged();
      state.memory.focus = { date: day, mitIds: [...ids] };
      if (state.failFocus) throw new Error('disk');
      state.focusWrites += 1;
      state.disk.focus = state.memory.focus;
    },
    finish: async () => {
      state.finishes += 1;
      state.finishedWith = state.disk.focus;
      if (state.finishOk) state.settled = true;
      return state.finishOk;
    },
  };
  const seen = () => reconcileDraft(used, state.tasks, kinds, state.memory.focus, state.memory.calendar);
  return { state, deps, seen };
}

test('acceptance writes the day kind and priorities, then finishes the morning; a settled day writes nothing', async () => {
  const { state, deps, seen } = world();
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen(), {}, deps), 'ok');
  assert.deepEqual([state.disk.calendar.kinds[date], state.disk.focus, state.finishes], ['rest', { date, mitIds: [A, B] }, 1]);
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen(), {}, deps), 'settled');
  assert.deepEqual([state.kindWrites, state.focusWrites, state.finishes], [1, 1, 1]);
});

test('stale draft and changed account never write', async () => {
  const { state, deps, seen } = world();
  const before = seen();
  state.draft = { ...draft, writeId: id(101) };
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, {}, deps), 'stale');
  state.draft = draft;
  state.owner = 'other';
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, {}, deps), 'stale');
  state.owner = owner;
  state.today = '2026-12-22';
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, {}, deps), 'stale');
  state.today = date;
  state.settled = undefined;
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, {}, deps), 'stale');
  state.settled = false;
  // A priority completed after the screen rendered: show the new review instead of applying the old one.
  state.tasks = [task(1)];
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, {}, deps), 'changed');
  // Another device set today's priorities after the screen rendered.
  state.tasks = [task(1), task(2)];
  state.memory.focus = { date, mitIds: [B] };
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, {}, deps), 'changed');
  // An account switch during the writes stops before finishing.
  state.memory.focus = { date: '', mitIds: [] };
  const commitKind = deps.commitKind;
  deps.commitKind = async (day, kind, expected) => { await commitKind(day, kind, expected); state.owner = 'other'; };
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, {}, deps), 'stale');
  assert.deepEqual([state.focusWrites, state.finishes], [0, 0]);
});

test('a change while the calendar is being saved stops the old priorities and finish', async t => {
  for (const event of ['draft', 'tasks', 'settled']) await t.test(event, async () => {
    const { state, deps, seen } = world();
    const save = deps.commitKind;
    deps.commitKind = async (...args) => {
      await save(...args);
      if (event === 'draft') state.draft = { ...draft, writeId: id(99), mitIds: [C] };
      if (event === 'tasks') state.tasks = [task(1)];
      if (event === 'settled') state.settled = true;
    };
    const result = await acceptPlanningDraft(owner, date, draft.writeId, seen(), {}, deps);
    assert.deepEqual([state.focusWrites, state.finishes], [0, 0]);
    assert.equal(result, event === 'draft' ? 'stale' : event === 'tasks' ? 'changed' : 'settled');
  });
});

test('a draft replaced while saving priorities cannot finish planning for its replacement', async () => {
  const { state, deps, seen } = world();
  const save = deps.commitPriorities;
  deps.commitPriorities = async (...args) => { await save(...args); state.draft = null; };
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen(), {}, deps), 'stale');
  assert.equal(state.finishes, 0);
});

test('a peer clearing the new priorities back to the original list stops completion', async () => {
  const { state, deps, seen } = world();
  const save = deps.commitPriorities;
  deps.commitPriorities = async (...args) => {
    await save(...args);
    state.memory.focus = { date, mitIds: [] };
  };
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen(), {}, deps), 'changed');
  assert.equal(state.finishes, 0);
});

test('a write that reached only memory is written again on retry, and the morning finishes only once it is on disk', async () => {
  const { state, deps, seen } = world();
  state.failFocus = true;
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen(), {}, deps), 'failed');
  assert.deepEqual([state.focusWrites, state.finishes, state.settled], [0, 0, false]);
  // Memory already shows the new priorities; the disk does not.
  assert.deepEqual([state.memory.focus.mitIds, state.disk.focus.mitIds], [[A, B], []]);
  state.failFocus = false;
  state.finishOk = false;
  // Retry from the screen as it now renders (memory says "already in place").
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen(), {}, deps), 'finishFailed');
  assert.deepEqual([state.disk.focus.mitIds, state.finishedWith?.mitIds], [[A, B], [A, B]]);
  // A retry with the review from before the first attempt still matches what she saw.
  const old = reconcileDraft(draft, state.tasks, kinds, { date: '', mitIds: [] }, { kinds: {} });
  state.finishOk = true;
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, old, {}, deps), 'ok');
  assert.deepEqual([state.disk.calendar.kinds[date], state.disk.focus.mitIds, state.finishes, state.settled], ['rest', [A, B], 2, true]);
});

test('a deleted day kind needs a choice; edit applies without finishing; a kind write failure stops everything', async () => {
  const gone = { ...draft, dayKind: 'c_deleted' };
  const { state, deps, seen } = world({ draft: gone });
  assert.equal(await acceptPlanningDraft(owner, date, gone.writeId, seen(), {}, deps), 'needsKind');
  state.failKind = true;
  assert.equal(await acceptPlanningDraft(owner, date, gone.writeId, seen(), { kind: 'rest' }, deps), 'failed');
  assert.deepEqual([state.focusWrites, state.finishes, state.disk.calendar.kinds[date]], [0, 0, undefined]);
  state.failKind = false;
  state.memory.calendar = state.disk.calendar;
  // Keep the calendar (null): no calendar write. Edit: priorities applied, morning left open.
  assert.equal(await acceptPlanningDraft(owner, date, gone.writeId, seen(), { kind: null }, deps, false), 'ok');
  assert.deepEqual([state.kindWrites, state.disk.focus.mitIds, state.finishes, state.settled], [0, [A, B], 0, false]);
});

test('priorities she chose this morning are never cleared or replaced without her pick', async () => {
  // Nothing survived overnight: her list stays, and the morning still finishes.
  const empty = { ...draft, mitIds: [], occurrences: [] };
  const mine = { date, mitIds: [C] };
  let w = world({ draft: empty, focus: mine });
  assert.equal(draftFocusToApply(w.seen()), 'keep');
  assert.equal(w.seen().focus.conflict, false);
  assert.equal(await acceptPlanningDraft(owner, date, empty.writeId, w.seen(), {}, w.deps), 'ok');
  assert.deepEqual([w.state.disk.focus, w.state.focusWrites, w.state.finishes], [mine, 0, 1]);
  // Everything last night chose was finished or deleted: same.
  w = world({ focus: mine });
  w.state.tasks = [task(3)];
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, w.seen(), {}, w.deps), 'ok');
  assert.deepEqual([w.state.disk.focus, w.state.focusWrites], [mine, 0]);
  // Two different lists: nothing happens until she picks.
  w = world({ focus: mine });
  const seen = w.seen();
  assert.equal(seen.focus.conflict, true);
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen, {}, w.deps), 'needsFocus');
  assert.deepEqual([w.state.kindWrites, w.state.focusWrites, w.state.finishes], [0, 0, 0]);
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, seen, { focus: 'today' }, w.deps), 'ok');
  assert.deepEqual([w.state.disk.focus, w.state.focusWrites], [mine, 0]);
  w = world({ focus: mine });
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, w.seen(), { focus: 'draft' }, w.deps), 'ok');
  assert.deepEqual(w.state.disk.focus, { date, mitIds: [A, B] });
  // Another device changed her list between the check and the write: the guarded write refuses.
  w = world({ focus: mine });
  const before = w.seen();
  const commit = w.deps.commitPriorities;
  w.deps.commitPriorities = async (day, ids, expected) => { w.state.memory.focus = { date, mitIds: [B] }; await commit(day, ids, expected); };
  assert.equal(await acceptPlanningDraft(owner, date, draft.writeId, before, { focus: 'draft' }, w.deps), 'changed');
  assert.deepEqual([w.state.focusWrites, w.state.finishes], [0, 0]);
});
