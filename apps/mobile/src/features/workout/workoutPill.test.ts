import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ProgramDraft } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutLivePayload } from '../../../modules/focus-live-notification/index.ts';
import { current, type Draft, type Entry, mark, openDraft, stepRest } from './model.ts';
import type { ProgramBook } from './program/replica.ts';
import { saveProgramDraft } from './program/state.ts';
import { finish, saveLive, type WorkoutBook } from './state.ts';
import { restBurst } from './restSteps.ts';
import { followPill, workoutPill } from './workoutPill.ts';

const start = Date.UTC(2026, 2, 1);
const MIN = 60_000;
const plan: Entry = { id: 'plan', start: 0, end: 0, name: '구름', blocks: [
  [['달 굴리기\n비고\u2063 · 비밀', [['2.5', '10', 90, false], ['3', '9', 60, false]]]],
] };
const begin = () => openDraft(plan, true, [], start);
const check = (d: Draft, at: number) => mark(d, current(d)!.set.id, at);

/** The records and a phone that keeps the notification when the app is gone. */
function phone() {
  const shown: (WorkoutLivePayload | null)[] = [];
  const native = { showWorkout: (pill: WorkoutLivePayload) => { shown.push(pill); }, dismissWorkout: () => { shown.push(null); } };
  const app = {
    now: start,
    workouts: undefined as WorkoutBook | null | undefined,
    programs: undefined as ProgramBook | null | undefined,
    refresh: () => {},
    open() {
      app.workouts = app.programs = undefined;
      app.refresh = followPill(native, () => workoutPill(app.workouts, app.programs, app.now))!;
      app.refresh();
    },
    save(workouts: WorkoutBook, programs: ProgramBook = new Map()) {
      app.workouts = workouts;
      app.programs = programs;
      app.refresh();
    },
  };
  app.open();
  return { app, shown };
}

test('a workout shows from its start, its rest from the checked set, and a skipped rest at once', () => {
  const { app, shown } = phone();
  let draft = begin(), book = saveLive(new Map(), draft, undefined);
  app.save(book);
  assert.deepEqual(shown, [{ session: draft.id, title: '구름', startedAt: start, restEnd: 0, until: start + 360 * MIN }]);

  app.now = start + MIN;
  draft = check(draft, app.now);
  app.save(book = saveLive(book, draft, draft.id));
  assert.equal(shown.length, 2);
  assert.equal(shown[1]?.restEnd, start + MIN + 90_000);

  // Typing a weight changes the record, not the status bar.
  app.save(book = saveLive(book, { ...draft, selected: draft.blocks[0][0].sets[1].id }, draft.id));
  assert.equal(shown.length, 2);

  app.save(saveLive(book, { ...draft, rest: null }, draft.id));
  assert.equal(shown.length, 3);
  assert.equal(shown[2]?.restEnd, 0);
  assert.equal(shown[2]?.startedAt, start);
});

test('a burst of rest steps reaches the notification once, with the end it settled on', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, shown } = phone();
  let draft = check(begin(), start), book = saveLive(new Map(), draft, undefined);
  app.save(book);
  const rest = draft.rest!;
  const burst = restBurst(() => {
    app.save(book = saveLive(book, draft, draft.id));
    burst.saved(draft.rest, Promise.resolve());
  });
  for (let i = 0; i < 12; i++) {
    draft = stepRest(draft, rest, 5, start);
    burst.stepped();
    t.mock.timers.tick(200);
  }
  assert.equal(shown.length, 1);
  t.mock.timers.tick(400);
  assert.equal(shown.length, 2);
  assert.equal(shown[1]?.restEnd, start + 90_000 + 60_000);
});

test('it goes away with the finish and with the discard', () => {
  for (const end of [(b: WorkoutBook, d: Draft) => finish(b, d, false, start + MIN), (b: WorkoutBook, d: Draft) => saveLive(b, null, d.id)]) {
    const { app, shown } = phone();
    const draft = check(begin(), start), book = saveLive(new Map(), draft, undefined);
    app.save(book);
    app.save(end(book, draft));
    assert.equal(shown.length, 2);
    assert.equal(shown[1], null);
  }
});

test('after a restart nothing changes until the records are read, then what they say', () => {
  const { app, shown } = phone();
  const draft = check(begin(), start), book = saveLive(new Map(), draft, undefined);
  app.save(book);

  app.open();
  assert.equal(shown.length, 1);
  app.workouts = book;
  app.refresh();
  assert.deepEqual(shown[1], shown[0]);

  // Ended while this app did not run: a write whose app was stopped, or a copy of the records from elsewhere.
  app.open();
  app.workouts = saveLive(book, null, draft.id);
  app.refresh();
  assert.equal(shown.length, 2, 'a program not read yet may still run');
  app.programs = new Map();
  app.refresh();
  assert.equal(shown.length, 3);
  assert.equal(shown[2], null);
});

test('a page that cannot be read leaves the notification, erased records take it away', () => {
  const { app, shown } = phone();
  app.save(saveLive(new Map(), begin(), undefined));
  app.workouts = null;
  app.refresh();
  assert.equal(shown.length, 1);
  app.programs = new Map([['.active', { revision: 0, pending: 'broken' }]]);
  app.refresh();
  assert.equal(shown.length, 1);
  app.programs = null;
  app.refresh();
  assert.deepEqual(shown.slice(1), [null]);
});

test('a program shows like a routine, and notes about a plain workout are not one', () => {
  const { app, shown } = phone();
  const first = begin();
  const session: ProgramDraft = { version: 1, draft: { ...first, source: null }, date: '2026-03-01',
    program: { id: 'orb', day: { block: 1, week: 1, day: 1 }, expectedCursorId: 'p' },
    exercises: first.blocks.flat().map(ex => ({ id: ex.id, groups: [{ id: 'g', kind: 'work', reps: 9, targetRpe: null, sets: 2 }],
      sets: ex.sets.map(s => ({ id: s.id, groupId: 'g', actualRpe: null })) })) };
  let programs = saveProgramDraft(new Map(), session);
  app.save(new Map(), programs);
  assert.equal(shown[0]?.title, '구름');
  programs = saveProgramDraft(programs, { ...session, draft: check(session.draft, start) }, first.id);
  app.save(new Map(), programs);
  assert.equal(shown[1]?.restEnd, start + 90_000);
  app.save(new Map(), saveProgramDraft(programs, null, first.id));
  assert.equal(shown[2], null);

  const { program: _, ...plain } = session;
  app.save(new Map(), saveProgramDraft(new Map(), plain));
  assert.equal(shown.length, 3);
});

test('a forgotten workout is not shown, and comes back with its next set', () => {
  const { app, shown } = phone();
  const draft = begin(), book = saveLive(new Map(), draft, undefined);
  app.now = start + 360 * MIN;
  app.save(book);
  assert.deepEqual(shown, [null]);
  const next = check(draft, app.now);
  app.save(saveLive(book, next, draft.id));
  assert.equal(shown[1]?.restEnd, app.now + 90_000);
});

test('an app from before the workout slot, or no app at all, is left alone', () => {
  const read = () => assert.fail('nothing to read for');
  assert.equal(followPill(null, read), undefined);
  // What 3.9.2 has: `show` and `dismiss` are the focus timer's.
  const old = { show: read, dismiss: read };
  assert.equal(followPill(old as object, read), undefined);
});
