import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mergeNotes } from './noteMerge.ts';

const lines = (...text: string[]) => text.join('\n');

test('a retry or a parallel edit cannot collapse intentionally repeated note lines', () => {
  const base = lines('head', 'tail');
  const mine = lines('head', '5', 'tail');
  for (const other of [lines('head', '5', '5', 'tail'), lines('head', '5', 'tail', '5')]) {
    assert.equal(mergeNotes(base, mine, other, true), other);
    assert.equal(mergeNotes(base, other, mine, true), other);
  }
  const withEdit = lines('updated', '5', 'tail');
  const repeated = lines('head', '5', '5', 'tail');
  const once = mergeNotes(base, withEdit, repeated, true);
  assert.equal(once, lines('updated', '5', '5', 'tail'));
  assert.equal(mergeNotes(base, withEdit, once, true), once);
});

test('a note changed on one side only is that side', () => {
  assert.equal(mergeNotes('a', 'b', 'a'), 'b');
  assert.equal(mergeNotes('a', 'a', 'b'), 'b');
  assert.equal(mergeNotes('a', '', 'a'), '');
  assert.equal(mergeNotes('', 'b', 'b'), 'b');
});

test('changes in different lines both land', () => {
  const base = lines('우유', '빵', '달걀');
  assert.equal(mergeNotes(base, lines('우유 2개', '빵', '달걀'), lines('우유', '빵', '달걀', '사과')), lines('우유 2개', '빵', '달걀', '사과'));
  assert.equal(mergeNotes(base, lines('우유', '달걀'), lines('두부', '우유', '빵', '달걀')), lines('두부', '우유', '달걀'));
});

test('what both wrote in one place stays, this device\'s first', () => {
  assert.equal(mergeNotes('', '여기', '저기'), lines('여기', '저기'));
  assert.equal(mergeNotes('약속', '약속 3시', '약속 강남'), lines('약속 3시', '약속 강남'));
  // Cleared on one side, written on at the other.
  assert.equal(mergeNotes('약속', '', '약속 강남'), '약속 강남');
  assert.equal(mergeNotes('약속', '약속 강남', ''), '약속 강남');
});

test('changes to neighbouring lines leave no line of before behind', () => {
  assert.equal(mergeNotes(lines('p', 'q'), lines('p', 'q2'), lines('p1', 'q')), lines('p1', 'q2'));
  assert.equal(mergeNotes(lines('p', 'q'), lines('p', 'q2'), 'q'), 'q2');
  assert.equal(mergeNotes(lines('p', 'q'), lines('p', 'q2'), 'p1\r\nq'), lines('p1', 'q2'));
});

test('a save sent again after its answer was lost adds nothing', () => {
  const base = lines('p', 'q'), mine = lines('a', 'p', 'q');
  const once = mergeNotes(base, mine, 'q');
  assert.equal(once, lines('a', 'q'));
  assert.equal(mergeNotes(base, mine, once), once);
  // The same line written by both in two places is no such save.
  assert.equal(mergeNotes(lines('A', 'B'), lines('A', '우유', 'B', '빵'), lines('A', 'B', '우유')), lines('A', '우유', 'B', '빵', '우유'));
  let seed = 11;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  let next = 0;
  const edited = (text: string[], by: string) => text.flatMap(line => {
    const what = random(6);
    return what === 0 ? [] : what === 1 ? [by + next++] : what === 2 ? [by + next++, line] : [line];
  });
  for (let run = 0; run < 20_000; run++) {
    const from = Array.from({ length: 1 + random(5) }, (_, n) => 'l' + n);
    const here = edited(from, 'm').join('\n'), there = edited(from, 't').join('\n');
    const first = mergeNotes(from.join('\n'), here, there);
    const again = mergeNotes(from.join('\n'), here, first).split('\n').filter(Boolean);
    assert.equal(new Set(again).size, again.length, JSON.stringify({ from, here, there, first, again }));
    assert.deepEqual([...again].sort(), first.split('\n').filter(Boolean).sort());
  }
});

test('saves of a text still being typed, and one sent twice, add nothing double', () => {
  // The queue sends each step on its own, each made from the one before.
  const steps = ['약속', '약속 3', '약속 3시', lines('약속 3시', '우산')];
  let server = '약속 강남';
  for (let i = 1; i < steps.length; i++) {
    server = mergeNotes(steps[i - 1], steps[i], server);
    assert.equal(mergeNotes(steps[i - 1], steps[i], server), server, 'its reply was lost');
  }
  assert.deepEqual(server.split('\n').sort(), ['약속 강남', '약속 3시', '우산'].sort());
});

test('no line written on either side is missing after any mix of edits', () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  let id = 0;
  const edit = (text: string[], added: string[]) => {
    const next = [...text];
    for (let n = 1 + random(3); n > 0; n--) {
      const at = random(next.length + 1), kind = random(3);
      if (kind === 0 && next.length) next.splice(at % next.length, 1);
      else {
        const line = 'n' + id++;
        added.push(line);
        next.splice(at, kind === 1 ? 1 : 0, line);
      }
    }
    return next;
  };
  for (let run = 0; run < 3000; run++) {
    const base = Array.from({ length: random(6) }, (_, i) => 'b' + i), a: string[] = [], b: string[] = [];
    const mine = edit(base, a), theirs = edit(base, b);
    const merged = mergeNotes(lines(...base), lines(...mine), lines(...theirs)).split('\n');
    for (const line of [...mine.filter(item => a.includes(item)), ...theirs.filter(item => b.includes(item))]) {
      assert.equal(merged.filter(item => item === line).length, 1, JSON.stringify({ base, mine, theirs, merged }));
    }
    for (const line of base) assert.ok(merged.filter(item => item === line).length <= 1);
  }
});
