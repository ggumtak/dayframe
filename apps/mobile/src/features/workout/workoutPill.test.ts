import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { ProgramDraft } from '../../../../../packages/shared/workoutProgram.ts';
import type { WorkoutLivePayload } from '../../../modules/focus-live-notification/index.ts';
import { adjust, current, type Draft, type Entry, mark, openDraft } from './model.ts';
import { type ProgramBook, programLiveKey } from './program/replica.ts';
import { programDraft, programRestEnd, saveProgramDraft } from './program/state.ts';
import { finish, saveLive, type WorkoutBook } from './state.ts';
import { keepPill, type PillBooks, savedBooks } from './workoutPill.ts';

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
    disk: savedBooks(null, null),
    refresh: () => {},
    comeBack: () => {},
    close() {},
    async open(disk?: PillBooks) {
      app.close();
      app.workouts = app.programs = undefined;
      if (disk) app.disk = disk;
      app.close = keepPill({
        showWorkout(pill) {
          app.asked++;
          if (app.allowed) shown.push(pill);
          return app.allowed;
        },
        dismissWorkout() { if (shown.at(-1)) shown.push(null); },
      }, {
        books: () => app.signedIn ? { workouts: app.workouts, programs: app.programs } : undefined,
        saved: () => Promise.resolve(app.disk),
        onChange(fn) { app.refresh = fn; return () => { app.refresh = () => {}; }; },
        onReturn(fn) { app.comeBack = fn; return () => { app.comeBack = () => {}; }; },
      }, () => app.now)!;
      await settled();
    },
    save(workouts: WorkoutBook, programs: ProgramBook = new Map()) {
      app.workouts = workouts;
      app.programs = programs;
      app.refresh();
    },
  };
  return { app, shown };
}
const running = (draft = check(begin(), start)) => ({ draft, book: saveLive(new Map(), draft, undefined) });
const programSession = (first = begin()): ProgramDraft => ({ version: 1, draft: { ...first, source: null }, date: '2026-03-01',
  program: { id: 'orb', day: { block: 1, week: 1, day: 1 }, expectedCursorId: 'p' },
  exercises: first.blocks.flat().map(ex => ({ id: ex.id, groups: [{ id: 'g', kind: 'work', reps: 9, targetRpe: null, sets: 2 }],
    sets: ex.sets.map(s => ({ id: s.id, groupId: 'g', actualRpe: null })) })) });

test('a workout shows from its start, its rest from the checked set, and a skipped rest at once', async () => {
  const { app, shown } = phone();
  await app.open();
  let draft = begin(), book = saveLive(new Map(), draft, undefined);
  app.save(book);
  assert.deepEqual(shown, [{ session: draft.id, title: '구름', startedAt: start, restStart: 0, restEnd: 0, until: start + 360 * MIN }]);

  app.now = start + MIN;
  draft = check(draft, app.now);
  app.save(book = saveLive(book, draft, draft.id));
  assert.equal(shown.length, 2);
  assert.equal(shown[1]?.restEnd, start + MIN + 90_000);

  // Typing a weight changes the record, not the status bar.
  app.save(book = saveLive(book, { ...draft, selected: draft.blocks[0][0].sets[1].id }, draft.id));
  assert.equal(shown.length, 2);

  // Each "+5초" is saved, and followed at once.
  app.save(book = saveLive(book, { ...draft, rest: adjust(draft.rest!, 5, app.now) }, draft.id));
  assert.equal(shown[2]?.restEnd, start + MIN + 95_000);

  app.save(saveLive(book, { ...draft, rest: null }, draft.id));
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
  app.save(running(check(draft, app.now)).book);
  assert.equal(shown[0]?.restStart, app.now);
  assert.equal(shown[0]?.restEnd, 0);
});

test('it goes away with the finish and with the discard', async () => {
  for (const end of [(b: WorkoutBook, d: Draft) => finish(b, d, false, start + MIN), (b: WorkoutBook, d: Draft) => saveLive(b, null, d.id)]) {
    const { app, shown } = phone();
    await app.open();
    const { draft, book } = running();
    app.save(book);
    app.save(end(book, draft));
    assert.equal(shown.length, 2);
    assert.equal(shown[1], null);
  }
});

test('a start reads the disk: ended meanwhile it goes, still running it is shown, with no book opened', async () => {
  const { app, shown } = phone();
  const { draft, book } = running();
  await app.open(savedBooks(onDisk(book), null));
  assert.equal(shown.length, 1);
  assert.equal(shown[0]?.restEnd, start + 90_000);

  // The rest was skipped just before the process ended.
  const skipped = saveLive(book, { ...draft, rest: null }, draft.id);
  await app.open(savedBooks(onDisk(skipped), null));
  assert.equal(shown[1]?.restEnd, 0);

  // Finished or discarded, its notification not taken away in time.
  await app.open(savedBooks(onDisk(saveLive(skipped, null, draft.id)), null));
  assert.deepEqual(shown.slice(2), [null]);
});

test('a finish before the program book is open takes it away too', async () => {
  const { app, shown } = phone();
  const { draft, book } = running();
  await app.open(savedBooks(onDisk(book), null));
  app.workouts = book;
  app.refresh();
  assert.equal(shown.length, 1);
  app.workouts = finish(book, draft, false, start + MIN);
  app.refresh();
  assert.deepEqual(shown.slice(1), [null]);
});

test('nothing is said of an account no longer open, and the same one shows again once it is back', async () => {
  const { app, shown } = phone();
  const { book } = running();
  await app.open(savedBooks(onDisk(book), null));
  app.save(book);
  assert.equal(shown.length, 1);
  app.signedIn = false;
  app.workouts = app.programs = undefined;
  app.refresh();
  app.comeBack();
  assert.equal(shown.length, 1);
  app.signedIn = true;
  app.refresh();
  assert.equal(shown.length, 1, 'what was read before may be outdated');
  app.save(book);
  assert.equal(shown.length, 2);
});

test('the account is not left before its workout is out of the status bar', () => {
  const session = readFileSync(new URL('../../data/session.tsx', import.meta.url), 'utf8');
  const detach = session.slice(session.indexOf('async function detachAccount'), session.indexOf('function claimLocalData'));
  const steps = [...detach.matchAll(/dropWorkoutPill\(\)|await \w+/g)].map(m => m[0]);
  assert.equal(steps[0], 'dropWorkoutPill()');
  assert.equal(steps[steps.indexOf('await detachRecords') + 1], 'dropWorkoutPill()');
});

test('refused for lack of permission, it is asked again on the way back, and then no more', async () => {
  const { app, shown } = phone();
  app.allowed = false;
  await app.open(savedBooks(onDisk(running().book), null));
  assert.equal(shown.length, 0);
  app.allowed = true;
  app.comeBack();
  assert.equal(shown.length, 1);
  app.refresh();
  assert.equal(shown.length, 1);
  // Stopped by the owner with everything else of the app, it comes back with the app.
  app.comeBack();
  assert.equal(shown.length, 2);
  // Without a workout there is nothing to ask.
  await app.open(savedBooks(null, null));
  const asked = app.asked;
  app.comeBack();
  assert.equal(app.asked, asked);
});

test('an unreadable workout may still run, an unreadable program may not hide that a workout ended', async () => {
  const { app, shown } = phone();
  const { draft, book } = running();
  await app.open(savedBooks(onDisk(book), null));
  await app.open(savedBooks('{"broken', null));
  await app.open(savedBooks('{"version":1,"revision":0,"pending":{"live":3}}', 'null'));
  await app.open(savedBooks(null, null, false));
  app.save(book);
  app.workouts = null;
  app.refresh();
  assert.ok(shown.every(Boolean));

  const broken: ProgramBook = new Map([[programLiveKey, { revision: 0, pending: 'broken' }]]);
  app.save(saveLive(book, null, draft.id), broken);
  assert.equal(shown.at(-1), null);
  for (const page of ['{"broken', 'null', onDisk(broken)]) {
    await app.open(savedBooks(onDisk(book), page));
    assert.ok(shown.at(-1));
    await app.open(savedBooks(onDisk(saveLive(book, null, draft.id)), page));
    assert.equal(shown.at(-1), null);
  }
});

test('erased records take it away', async () => {
  const { app, shown } = phone();
  await app.open();
  app.save(running().book);
  app.workouts = app.programs = null;
  app.refresh();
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
  app.save(new Map(), cold);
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

test('a forgotten workout is not shown, and comes back with its next set', async () => {
  const { app, shown } = phone();
  await app.open();
  const draft = begin(), book = saveLive(new Map(), draft, undefined);
  app.now = start + 360 * MIN;
  app.save(book);
  assert.deepEqual(shown, []);
  const next = check(draft, app.now);
  app.save(saveLive(book, next, draft.id));
  assert.equal(shown[0]?.restEnd, app.now + 90_000);
});

test('an app from before the workout slot, or no app at all, is left alone', () => {
  const never = () => assert.fail('nothing to read for');
  const records = { books: never, saved: never, onChange: never, onReturn: never };
  assert.equal(keepPill(null, records), undefined);
  // What 3.9.2 has: `show` and `dismiss` are the focus timer's.
  assert.equal(keepPill({ show: never, dismiss: never } as object, records), undefined);
});
