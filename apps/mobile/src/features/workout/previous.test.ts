import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Entry, exerciseLabel, openDraft } from './model.ts';
import { previousByExercise, previousSet, recentSessions } from './previous.ts';
import { createHistorySelector, saveEntry, saveLive } from './state.ts';

function session(start: number, routine: string, kg: string, name = 'Bench Press'): Entry {
  return { id: start + '/routine/' + routine, start, end: start + 1, name: '같은 이름',
    blocks: [[[exerciseLabel(name, 'previous note'), [[kg, '10', 60, true]]]]] };
}

test('most recent finish in the same routine wins, otherwise fall back per exercise by normalized name', () => {
  const other = session(80, 'ba', '80');
  other.blocks[0].push(['푸시업', [['', '12', 45, true]]]);
  const latest = { ...session(40, 'a', '40'), end: 70 };
  const logs = [other, session(60, 'a', '60'), latest, session(20, 'a', '20')];
  const sessions = recentSessions(logs, 100, 'a');
  const previous = previousByExercise(sessions);
  assert.equal(previousSet(previous(' BENCHpress '), 0)?.[0], '40');
  assert.deepEqual(previousSet(previous('푸시업'), 0), ['', '12', 45, true]);
  assert.equal(previousSet(previousByExercise(recentSessions(logs, 100))('bench press'), 0)?.[0], '80');
  const plan = { ...session(0, 'a', '15'), id: 'a', end: 0 };
  plan.blocks[0][0][0] = exerciseLabel('BenchPress', 'new note');
  assert.equal(openDraft(plan, true, sessions, 100).blocks[0][0].sets[0].kg, '40');
  assert.equal(logs[0], other);
});

test('only completed sets at their original round count, with no backfill from an older session', () => {
  const skipped = session(90, 'a', '90');
  skipped.blocks[0][0][1][0][3] = false;
  const latest = session(80, 'b', '80');
  latest.blocks[0][0][1].push(['70', '8', 60, false], ['', '7', 0, true]);
  const older = session(70, 'b', '70');
  older.blocks[0][0][1].push(['65', '10', 60, true]);
  const previous = previousByExercise(recentSessions([skipped, latest, older], 100, 'a'));
  const sets = previous('benchpress');
  assert.equal(previousSet(sets, 0)?.[0], '80');
  assert.equal(previousSet(sets, 1), undefined);
  assert.deepEqual(previousSet(sets, 2), ['', '7', 0, true]);
  assert.equal(previousSet(sets, 3), undefined);
  assert.equal(previousSet(previous('런지'), 0), undefined);
  assert.equal(previousSet(previousByExercise([])('benchpress'), 0), undefined);
});

test('lookback seeks before the session, excludes overlaps and stops at 100 recent starts', () => {
  const newer = Array.from({ length: 150 }, (_, i) => session(350 - i, 'a', '99'));
  const recent = Array.from({ length: 100 }, (_, i) => session(199 - i, 'b', '20'));
  recent[0].end = 220;
  recent[1].end = 0;
  const logs = [...newer, session(200, 'a', '90'), ...recent, session(99, 'a', '50')];
  const sessions = recentSessions(logs, 200, 'a');
  assert.equal(sessions.length, 98);
  assert.equal(sessions[0], recent[2]);
  assert.equal(sessions.at(-1), recent[99]);
  assert.equal(previousSet(previousByExercise(sessions)('benchpress'), 0)?.[0], '20');
});

test('monthly history stays memoized through draft writes and refreshes on history edits', () => {
  const select = createHistorySelector();
  const prior = session(50, 'a', '50');
  const book = saveEntry(new Map(), prior);
  const logs = select(book);
  const draft = openDraft(null, true, [], 100);
  const live = saveLive(book, draft, undefined);
  assert.equal(select(live), logs);
  assert.equal(select(saveLive(live, { ...draft, name: '운동' }, draft.id)), logs);
  const updated = select(saveEntry(live, session(50, 'a', '60'), prior));
  assert.notEqual(updated, logs);
  assert.equal(previousSet(previousByExercise(updated)('benchpress'), 0)?.[0], '60');
  assert.deepEqual(select(new Map()), []);
});

test('three comparable sessions share the bounded hint index, prefer this routine and keep same-day sessions distinct', () => {
  const name = '종이별 모으기';
  const other = session(90, 'back', '30', name), first = session(70, 'sky', '10', name);
  first.blocks[0][0][0] = exerciseLabel(name, '대체: 이슬 접기', '가운데부터');
  first.blocks[0][0][1].push(['50', '5', 60, false], ['', '0', 0, true]);
  first.blocks.push([['종이별모으기', [['7', '', 60, true]]]]);
  const skipped = session(80, 'sky', '50', name);
  skipped.blocks[0][0][1][0][3] = false;
  const sessions = recentSessions([other, skipped, first, session(60, 'sky', '12', name),
    session(50, 'back', '45', name), session(40, 'sky', '20', '이슬 접기')], 100, 'sky');
  const previous = previousByExercise(sessions, 'sky');
  const rows = previous.recent(' 종이 별 모 으기')!;
  assert.equal(rows, previous.recent(name));
  assert.deepEqual(rows.map(s => [s.start, s.fallback]), [[70, false], [60, false], [90, true]]);
  assert.equal(rows[0].parts[0].sets, previous(name));
  assert.equal(rows[0].parts[0].memo, '가운데부터');
  assert.equal(rows[0].parts.length, 2);
  assert.equal(previous.recent('이슬 접기')?.length, 1);
  assert.equal(previous.recent('별빛 접기'), undefined);
});

test('looking up a card never touches the logs again or reads blocks beyond the 100-session window', () => {
  let reads = 0;
  const logs = Array.from({ length: 10000 }, (_, i) => {
    const row = session(20000 - i, 'sky', '12', '보름별');
    return { ...row, get blocks() {
      assert.ok(i < 100);
      reads++;
      return row.blocks;
    } };
  });
  const lookup = previousByExercise(recentSessions(logs, 30000, 'sky'), 'sky');
  for (let i = 0; i < 1000; i++) {
    assert.equal(lookup.recent('보름별')?.length, 3);
    assert.equal(lookup('보름별')?.[0][0], '12');
  }
  assert.equal(reads, 100);
});
