import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { ProgramDraft } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutLivePayload } from '../../../modules/focus-live-notification/index.ts';
import { adjust, current, type Draft, type Entry, mark, openDraft } from './model.ts';
import { type ProgramBook, programDiskPrefix, programLiveKey } from './program/replica.ts';
import { type RunningBooks, unreadable } from './program/runningBooks.ts';
import { programDraft, programRestEnd, saveProgramDraft } from './program/state.ts';
import { finish, liveKey, saveLive, type WorkoutBook, workoutPrefix } from './state.ts';
import { createPill, savedBooks } from './workoutPill.ts';

const start = Date.UTC(2026, 2, 1);
const MIN = 60_000;
const plan: Entry = { id: 'plan', start: 0, end: 0, name: '구름', blocks: [
  [['달 굴리기\n비고\u2063 · 비밀', [['2.5', '10', 90, false], ['3', '9', 60, false]]]],
] };
const begin = () => openDraft(plan, true, [], start);
const check = (d: Draft, at: number) => mark(d, current(d)!.set.id, at);

/** What is on the disk for a book, as `pages.ts` writes it. */
const onDisk = (book: WorkoutBook | ProgramBook) => {
  const row = book.get('.active');
  return row ? JSON.stringify({ ...row, version: 1 }) : null;
};
/** Both rows as they stand on the disk; an error instead of a row is one whose parts are not all there. */
const parts = Object.assign(new Error('parts'), { name: 'IncompleteRecord' });
const savedRows = (workout: string | null | Error, program: string | null | Error = null) => savedBooks(async key => {
  const row = key === workoutPrefix('me') + liveKey ? workout : key === programDiskPrefix('me') + programLiveKey ? program : null;
  if (row instanceof Error) throw row;
  return row;
}, 'me');
const settled = () => new Promise(done => { setImmediate(done); });

/** The records and a phone that keeps the notification when the app is gone. */
function phone() {
  const shown: (WorkoutLivePayload | null)[] = [];
  const app = {
    now: start,
    allowed: true,
    asked: 0,
    signedIn: true,
    workouts: undefined as WorkoutBook | null | undefined,
    programs: undefined as ProgramBook | null | undefined,
    disk: savedRows(null),
    pill: createPill(null),
    change: () => {},
    comeBack: () => {},
    close() {},
    /** A start of the app. */
    async open(disk?: Promise<RunningBooks>) {
      app.close();
      app.workouts = app.programs = undefined;
      if (disk) app.disk = disk;
      app.pill = createPill({
        showWorkout(pill) {
          app.asked++;
          if (app.allowed) shown.push(pill);
          return app.allowed;
        },
        dismissWorkout() { if (shown.at(-1)) shown.push(null); },
      }, () => app.now);
      app.close = app.pill.watch({
        owner: 'me',
        books: () => app.signedIn ? { workouts: app.workouts, programs: app.programs } : undefined,
        saved: () => app.disk,
        onChange(fn) { app.change = fn; return () => { app.change = () => {}; }; },
        onReturn(fn) { app.comeBack = fn; return () => { app.comeBack = () => {}; }; },
      })!;
      await settled();
    },
    async refresh() {
      app.change();
      await settled();
    },
    save(workouts: WorkoutBook, programs: ProgramBook = new Map()) {
      app.workouts = workouts;
      app.programs = programs;
      return app.refresh();
    },
  };
  return { app, shown };
}
const running = (draft = check(begin(), start)) => ({ draft, book: saveLive(new Map(), draft, undefined) });
const programSession = (first = begin()): ProgramDraft => ({ version: 1, draft: { ...first, source: null }, date: '2026-03-01',
  program: { id: 'orb', day: { block: 1, week: 1, day: 1 }, expectedCursorId: 'p' },
  exercises: first.blocks.flat().map(ex => ({ id: ex.id, groups: [{ id: 'g', kind: 'work', reps: 9, targetRpe: null, sets: 2 }],
    sets: ex.sets.map(s => ({ id: s.id, groupId: 'g', actualRpe: null })) })) });

test('with buttons the workout is named after its account as well, so that a press finds both', async () => {
  const shown: WorkoutLivePayload[] = [], { draft, book } = running();
  const pill = createPill({ workoutPresses: () => [], showWorkout(row: WorkoutLivePayload) { shown.push(row); return true; }, dismissWorkout() {} },
    () => start);
  const close = pill.watch({ owner: 'me', books: () => ({ workouts: book, programs: new Map() }), saved: () => savedRows(null),
    onChange: () => () => {}, onReturn: () => () => {} })!;
  await settled();
  close();
  assert.equal(shown[0]?.session, 'me ' + draft.id);
  assert.ok(shown[0].steps);
});

test('a workout shows from its start, its rest from the checked set, and a skipped rest at once', async () => {
  const { app, shown } = phone();
  await app.open();
  let draft = begin(), book = saveLive(new Map(), draft, undefined);
  await app.save(book);
  assert.deepEqual(shown, [{ session: draft.id, title: '구름', startedAt: start, restStart: 0, restEnd: 0, until: start + 360 * MIN }]);

  app.now = start + MIN;
  draft = check(draft, app.now);
  await app.save(book = saveLive(book, draft, draft.id));
  assert.equal(shown.length, 2);
  assert.equal(shown[1]?.restEnd, start + MIN + 90_000);

  // Typing a weight changes the record, not the status bar.
  await app.save(book = saveLive(book, { ...draft, selected: draft.blocks[0][0].sets[1].id }, draft.id));
  assert.equal(shown.length, 2);

  // Each "+5초" is saved, and followed at once.
  await app.save(book = saveLive(book, { ...draft, rest: adjust(draft.rest!, 5, app.now) }, draft.id));
  assert.equal(shown[2]?.restEnd, start + MIN + 95_000);

  await app.save(saveLive(book, { ...draft, rest: null }, draft.id));
  assert.equal(shown.length, 4);
  assert.equal(shown[3]?.restStart, 0);
  assert.equal(shown[3]?.restEnd, 0);
  assert.equal(shown[3]?.startedAt, start);
});

test('a rest without an end says when it began, not when the workout did', async () => {
  const { app, shown } = phone();
  await app.open();
  const draft = begin();
  draft.blocks[0][0].sets[0].seconds = 0;
  app.now = start + 20 * MIN;
  await app.save(running(check(draft, app.now)).book);
  assert.equal(shown[0]?.restStart, app.now);
  assert.equal(shown[0]?.restEnd, 0);
});

test('it goes away with the finish and with the discard', async () => {
  for (const end of [(b: WorkoutBook, d: Draft) => finish(b, d, false, start + MIN), (b: WorkoutBook, d: Draft) => saveLive(b, null, d.id)]) {
    const { app, shown } = phone();
    await app.open();
    const { draft, book } = running();
    await app.save(book);
    await app.save(end(book, draft));
    assert.equal(shown.length, 2);
    assert.equal(shown[1], null);
  }
});

test('a start reads the disk: ended meanwhile it goes, still running it is shown, with no book opened', async () => {
  const { app, shown } = phone();
  const { draft, book } = running();
  await app.open(savedRows(onDisk(book), null));
  assert.equal(shown.length, 1);
  assert.equal(shown[0]?.restEnd, start + 90_000);

  // The rest was skipped just before the process ended.
  const skipped = saveLive(book, { ...draft, rest: null }, draft.id);
  await app.open(savedRows(onDisk(skipped), null));
  assert.equal(shown[1]?.restEnd, 0);

  // Finished or discarded, its notification not taken away in time.
  await app.open(savedRows(onDisk(saveLive(skipped, null, draft.id)), null));
  assert.deepEqual(shown.slice(2), [null]);
});

test('a finish before the program book is open takes it away too', async () => {
  const { app, shown } = phone();
  const { draft, book } = running();
  await app.open(savedRows(onDisk(book), null));
  app.workouts = book;
  await app.refresh();
  assert.equal(shown.length, 1);
  app.workouts = finish(book, draft, false, start + MIN);
  await app.refresh();
  assert.deepEqual(shown.slice(1), [null]);
});

test('nothing is said of an account no longer open, and the same one shows again once it is back', async () => {
  const { app, shown } = phone();
  const { book } = running();
  await app.open(savedRows(onDisk(book), null));
  await app.save(book);
  assert.equal(shown.length, 1);
  app.signedIn = false;
  app.workouts = app.programs = undefined;
  await app.refresh();
  app.comeBack();
  await settled();
  assert.equal(shown.length, 1);
  app.signedIn = true;
  await app.refresh();
  assert.equal(shown.length, 1, 'what was read before may be outdated');
  await app.save(book);
  assert.equal(shown.length, 2);
});

test('from the first moment of a sign-out nothing brings the title back, not a set still being saved', async () => {
  const { app, shown } = phone();
  const { draft, book } = running();
  await app.open(savedRows(onDisk(book)));
  await app.save(book);
  // The save was already on its way to the notification.
  app.workouts = saveLive(book, { ...draft, rest: null }, draft.id);
  app.change();
  app.pill.drop();
  await settled();
  // The books are still open: the account is let go only after other work.
  await app.save(book);
  app.comeBack();
  await settled();
  assert.deepEqual(shown.slice(1), [null]);

  // Signed in again before the screen noticed, it is read from the disk anew.
  app.workouts = app.programs = undefined;
  app.pill.resume();
  await settled();
  assert.equal(shown.length, 3);
  assert.equal(shown[2]?.session, draft.id);
});

test('every way out of an account drops the workout before anything is awaited', () => {
  const session = readFileSync(new URL('../../data/session.tsx', import.meta.url), 'utf8');
  for (const way of ['async function detachAccount', 'function claimLocalData', "event === 'SIGNED_OUT'", 'signOut: async () => {']) {
    const from = session.lastIndexOf(way);
    const first = session.slice(from + way.length).search(/dropWorkoutPill\(\)|\bawait\b|\.then\(/);
    assert.ok(from >= 0 && session.slice(from + way.length + first).startsWith('dropWorkoutPill()'), way);
  }
  assert.ok(session.indexOf('resumeWorkoutPill()') > session.indexOf('claimLocalData(next'));
  // An account that could not be opened is not left: its workout may run, and its alert is still to ring.
  assert.ok(session.includes('if (stored === null) dropWorkoutPill();'));
  assert.match(session.slice(session.indexOf('async function storedAccount')), /catch \{\s*return undefined;/);
  assert.equal(session.match(/dropWorkoutPill\(\)/g)!.length, 5);
  assert.doesNotMatch(readFileSync(new URL('./useWorkoutPill.ts', import.meta.url), 'utf8'), /dropWorkoutPill\(|pill\.drop\(/);
});

test('Android is told of the alert first, and its answer is not waited for', async () => {
  const { app, shown } = phone();
  await app.open();
  const { draft, book } = running();
  await app.save(book);
  const told: number[] = [];
  // As `cancelAlert` does it, from the listener before this one. It never gets an answer.
  const alert = () => { void Promise.resolve().then(() => { told.push(shown.length); return new Promise(() => {}); }); };
  for (const end of [saveLive(book, { ...draft, rest: adjust(draft.rest!, -5, start) }, draft.id),
    saveLive(book, { ...draft, rest: adjust(draft.rest!, -10, start) }, draft.id), finish(book, draft, false, start + MIN)]) {
    app.workouts = end;
    app.programs = new Map();
    alert();
    app.change();
    // Nothing but what is already waiting to run: the process may end here.
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.deepEqual(told, [1, 2, 3]);
  assert.deepEqual(shown.slice(1).map(pill => pill && pill.restEnd), [start + 85_000, start + 80_000, null]);

  await app.save(book);
  alert();
  app.pill.drop();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(told.at(-1), 5);
  assert.equal(shown.at(-1), null);
});

test('the session sets the alert before it draws, also as an account is signed out by itself', () => {
  const session = readFileSync(new URL('../../data/session.tsx', import.meta.url), 'utf8');
  assert.ok(session.indexOf('useWorkoutPill(owner') > session.indexOf("scheduleAlert('workout'"));
  const out = session.slice(session.indexOf("event === 'SIGNED_OUT'"));
  assert.ok(out.indexOf("cancelAlert('workout')") < out.indexOf('dropWorkoutPill()'));
});

test('refused for lack of permission, it is asked again on the way back, and then no more', async () => {
  const { app, shown } = phone();
  app.allowed = false;
  await app.open(savedRows(onDisk(running().book), null));
  assert.equal(shown.length, 0);
  app.allowed = true;
  app.comeBack();
  await settled();
  assert.equal(shown.length, 1);
  await app.refresh();
  assert.equal(shown.length, 1);
  // Stopped by the owner with everything else of the app, it comes back with the app.
  app.comeBack();
  await settled();
  assert.equal(shown.length, 2);
  // Without a workout there is nothing to ask.
  await app.open(savedRows(null));
  const asked = app.asked;
  app.comeBack();
  await settled();
  assert.equal(app.asked, asked);
});

test('an unreadable workout may still run, an unreadable program may not hide that a workout ended', async () => {
  const { app, shown } = phone();
  const { draft, book } = running();
  await app.open(savedRows(onDisk(book), null));
  await app.open(savedRows('{"broken', null));
  await app.open(savedRows('{"version":1,"revision":0,"pending":{"live":3}}', 'null'));
  await app.open(savedRows(parts, null));
  // A newer version's envelope is not guessed at, neither to show it nor to take one down.
  await app.open(savedRows(onDisk(book)!.replace('"version":1}', '"version":2}')));
  await app.open(savedRows(onDisk(book)!.replace('{"rev', '{"later":1,"rev')));
  assert.equal(shown.length, 1);
  await app.save(book);
  app.workouts = null;
  await app.refresh();
  assert.ok(shown.every(Boolean));

  const broken: ProgramBook = new Map([[programLiveKey, { revision: 0, pending: 'broken' }]]);
  await app.save(saveLive(book, null, draft.id), broken);
  assert.equal(shown.at(-1), null);
  for (const page of ['{"broken', 'null', onDisk(broken), parts]) {
    await app.open(savedRows(onDisk(book), page));
    assert.ok(shown.at(-1));
    await app.open(savedRows(onDisk(saveLive(book, null, draft.id)), page));
    assert.equal(shown.at(-1), null);
  }
});

test('a program goes on where its book is damaged in another place, and does not come back once it is over', async () => {
  const { app, shown } = phone();
  const session = programSession(check(begin(), start)), book = saveProgramDraft(new Map(), session);
  await app.open(savedRows(null, onDisk(book)));
  assert.equal(shown.at(-1)?.restEnd, start + 90_000);
  // The whole of it cannot be opened: a log in it is of no use.
  await app.save(new Map(), unreadable);
  app.workouts = undefined;
  await app.refresh();
  assert.deepEqual([shown.length, shown[0]?.restEnd], [1, start + 90_000]);
  // With the buttons as well, but none are shown: what they do could not be written.
  const drawn: (WorkoutLivePayload | null)[] = [];
  const pill = createPill({ workoutPresses: () => [], showWorkout(row: WorkoutLivePayload) { drawn.push(row); return true; }, dismissWorkout() { drawn.push(null); } }, () => start);
  let change = () => {}, programs: ProgramBook = unreadable;
  const close = pill.watch({ owner: 'me', books: () => ({ workouts: new Map(), programs }), saved: () => savedRows(null, onDisk(book)),
    onChange: fn => { change = fn; return () => {}; }, onReturn: () => () => {} })!;
  await settled();
  assert.deepEqual([drawn.length, drawn[0]?.restEnd, !!drawn[0]?.alertTitle, 'steps' in drawn[0]!], [1, start + 90_000, true, false]);
  for (const next of [book, saveProgramDraft(book, null, session.draft.id), unreadable]) {
    programs = next;
    change();
    await settled();
  }
  assert.deepEqual([drawn.length, !!drawn[1]?.steps, drawn[2]], [3, true, null]);
  close();
});

test('a disk that fails at the start costs nothing that is there, and is asked again on the way back', async () => {
  const { app, shown } = phone();
  const program = saveProgramDraft(new Map(), programSession(check(begin(), start)));
  await app.open(savedRows(null, onDisk(program)));
  assert.equal(shown.length, 1);
  // A rest of a program is on, and its alarm set: the app starts anew and cannot read that row.
  await app.open(savedRows(null, new Error('disk')));
  await app.open(savedRows(new Error('disk'), null));
  assert.equal(shown.length, 1);
  app.now += 100_000;
  app.disk = savedRows(null, onDisk(program));
  app.comeBack();
  await settled();
  assert.deepEqual(shown.slice(1), [shown[0]]);
  // With nothing running any more it goes as before.
  await app.open(savedRows(null, null));
  assert.equal(shown.at(-1), null);
});

test('erased records take it away', async () => {
  const { app, shown } = phone();
  await app.open();
  await app.save(running().book);
  app.workouts = app.programs = null;
  await app.refresh();
  assert.deepEqual(shown.slice(1), [null]);
});

test('reading a program for the status bar leaves its alarm unsettled, its own screen settles it', async () => {
  const { app, shown } = phone();
  const session = programSession(check(begin(), start));
  const row = saveProgramDraft(new Map(), session).get(programLiveKey)!;
  // As a cold start reads it: a row no one has decoded.
  const cold: ProgramBook = new Map([[programLiveKey, { ...row }]]);
  const before = JSON.stringify([...cold]);
  await app.open();
  await app.save(new Map(), cold);
  assert.equal(shown[0]?.restEnd, start + 90_000);
  assert.equal(programRestEnd(cold), undefined);
  assert.equal(JSON.stringify([...cold]), before);
  programDraft(cold);
  assert.equal(programRestEnd(cold), start + 90_000);
});

test('a program shows like a routine, and notes about a plain workout are not one', async () => {
  const { app, shown } = phone();
  await app.open();
  const first = begin(), session = programSession(first);
  let programs = saveProgramDraft(new Map(), session);
  await app.save(new Map(), programs);
  assert.equal(shown[0]?.title, '구름');
  programs = saveProgramDraft(programs, { ...session, draft: check(session.draft, start) }, first.id);
  await app.save(new Map(), programs);
  assert.equal(shown[1]?.restEnd, start + 90_000);
  await app.save(new Map(), saveProgramDraft(programs, null, first.id));
  assert.equal(shown[2], null);

  const { program: _, ...plain } = session;
  await app.save(new Map(), saveProgramDraft(new Map(), plain));
  assert.equal(shown.length, 3);
});

test('a forgotten workout is not shown, and comes back with its next set', async () => {
  const { app, shown } = phone();
  await app.open();
  const draft = begin(), book = saveLive(new Map(), draft, undefined);
  app.now = start + 360 * MIN;
  await app.save(book);
  assert.equal(shown.length, 0);
  const next = check(draft, app.now);
  await app.save(saveLive(book, next, draft.id));
  assert.equal(shown[0]?.restEnd, app.now + 90_000);
});

test('an app from before the workout slot, or no app at all, is left alone', () => {
  const never = () => assert.fail('nothing to read for');
  const records = { owner: 'me', books: never, saved: never, onChange: never, onReturn: never };
  assert.equal(createPill(null).watch(records), undefined);
  // What 3.9.2 has: `show` and `dismiss` are the focus timer's.
  const pill = createPill({ show: never, dismiss: never } as object);
  assert.equal(pill.watch(records), undefined);
  pill.drop();
  pill.resume();
});
