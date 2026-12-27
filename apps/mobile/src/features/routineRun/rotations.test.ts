import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  deleteRotationGroup, restoreRotationGroup, undoRotationChange,
  normalizeRotationGroup,
  normalizeRotationGroups,
  type PomodoroRotationGroup,
  rotationCycleMinutes,
  rotationSummaryLabel,
  upsertRotationGroup,
} from './rotationsModel.ts';

test('normalizeRotationGroup validates id, name, items, timing, and repeatMode defensively', () => {
  assert.deepEqual(
    normalizeRotationGroup({
      id: ' g1 ',
      name: '  오전 공부 루틴  ',
      items: [
        { name: ' 일본어 공부 ', habitId: 'h-jp', app: 'com.anki' },
        { name: '독서', habitId: 'h-read', minutes: 30 },
      ],
      focus: 25,
      rest: 5,
      repeatMode: 'loop',
      cycles: 4, // stripped in loop mode
    }),
    {
      id: 'g1',
      name: '오전 공부 루틴',
      items: [
        { name: '일본어 공부', habitId: 'h-jp', app: 'com.anki' },
        { name: '독서', habitId: 'h-read', minutes: 30 },
      ],
      focus: 25,
      rest: 5,
      repeatMode: 'loop',
    },
  );

  assert.deepEqual(
    normalizeRotationGroup({
      id: 'g2',
      name: '저녁 교차',
      items: [{ name: '코딩' }, { name: '영어' }],
      focus: 50,
      rest: 10,
      repeatMode: 'cycles',
      cycles: 3,
    }),
    {
      id: 'g2',
      name: '저녁 교차',
      items: [{ name: '코딩' }, { name: '영어' }],
      focus: 50,
      rest: 10,
      repeatMode: 'cycles',
      cycles: 3,
    },
  );

  // Invalid cases return null.
  assert.equal(normalizeRotationGroup(null), null);
  assert.equal(normalizeRotationGroup({ id: '', name: 'A', items: [{ name: 'a' }, { name: 'b' }], focus: 25, rest: 5, repeatMode: 'loop' }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: '  ', items: [{ name: 'a' }, { name: 'b' }], focus: 25, rest: 5, repeatMode: 'loop' }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: 'A', items: [{ name: 'only-one' }], focus: 25, rest: 5, repeatMode: 'loop' }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: 'A', items: [{ name: 'a' }, { name: 'b' }], focus: 0, rest: 5, repeatMode: 'loop' }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: 'A', items: [{ name: 'a' }, { name: 'b' }], focus: 25, rest: 121, repeatMode: 'loop' }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: 'A', items: [{ name: 'a' }, { name: 'b' }], focus: 25, rest: 5, repeatMode: 'once' }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: 'A', items: [{ name: 'a' }, { name: 'b' }], focus: 25, rest: 5, repeatMode: 'cycles' }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: 'A', items: [{ name: 'a' }, { name: 'b' }], focus: 25, rest: 5, repeatMode: 'cycles', cycles: 0 }), null);
  assert.equal(normalizeRotationGroup({ id: 'g', name: 'A', items: [{ name: 'a' }, { name: 'b' }], focus: 25, rest: 5, repeatMode: 'cycles', cycles: 13 }), null);
});

test('normalizeRotationGroups filters malformed items and deduplicates by id', () => {
  const validA: PomodoroRotationGroup = {
    id: 'a',
    name: '집중 A',
    items: [{ name: '일본어' }, { name: '독서' }],
    focus: 25,
    rest: 5,
    repeatMode: 'loop',
  };
  const validB: PomodoroRotationGroup = {
    id: 'b',
    name: '집중 B',
    items: [{ name: '수학' }, { name: '영어' }, { name: '국어' }],
    focus: 30,
    rest: 5,
    repeatMode: 'cycles',
    cycles: 2,
  };
  assert.deepEqual(
    normalizeRotationGroups([validA, { ...validA, name: '중복' }, { id: 'bad' }, null, validB]),
    [validA, validB],
  );
  assert.deepEqual(normalizeRotationGroups('not-array'), []);
});

test('upsertRotationGroup, deleteRotationGroup, summary label, and cycle minutes work consistently', () => {
  const g1: PomodoroRotationGroup = {
    id: 'g1',
    name: '어학/독서',
    items: [{ name: '일본어 공부', habitId: 'jp' }, { name: '독서', habitId: 'read', minutes: 40 }],
    focus: 25,
    rest: 5,
    repeatMode: 'loop',
  };
  const g2: PomodoroRotationGroup = {
    id: 'g2',
    name: '3과목 순환',
    items: [{ name: '일본어' }, { name: '독서' }, { name: '알고리즘' }],
    focus: 25,
    rest: 5,
    repeatMode: 'cycles',
    cycles: 2,
  };

  let list = upsertRotationGroup([], g1);
  list = upsertRotationGroup(list, g2);
  assert.equal(list.length, 2);

  const updatedG1: PomodoroRotationGroup = { ...g1, focus: 50, rest: 10, repeatMode: 'cycles', cycles: 3 };
  list = upsertRotationGroup(list, updatedG1);
  assert.equal(list.length, 2);
  assert.equal(list[0].focus, 50);
  assert.equal(list[0].cycles, 3);

  assert.equal(rotationSummaryLabel(g1), '일본어 공부 ↔ 독서 · 25분/5분 · 전체 반복');
  assert.equal(rotationCycleMinutes(g1), 75);
  assert.equal(rotationSummaryLabel(g2), '일본어 외 2과목 번갈아 집중 · 25분/5분 · 2바퀴');
  assert.equal(rotationCycleMinutes(g2), 90);

  list = deleteRotationGroup(list, 'g1');
  assert.deepEqual(list.map((g) => g.id), ['g2']);
});

test('undo reinserts the removed rotation and respects a concurrent restore', () => {
  const group: PomodoroRotationGroup = { id: 'a', name: 'A', items: [], focus: 1, rest: 1, repeatMode: 'loop' };
  const newer = { ...group, name: 'B' };
  assert.deepEqual(restoreRotationGroup([newer], group, 0), [newer]);
  const other = { ...group, id: 'b' };
  assert.deepEqual(restoreRotationGroup([other], group, 1), [other, group]);
});

test('undoing one edit of a rotation keeps what was changed since', () => {
  const item = (name: string) => ({ name });
  const before: PomodoroRotationGroup = { id: 'a', name: '아침', items: [item('독서'), item('단어')], focus: 25, rest: 5, repeatMode: 'loop' };
  const after: PomodoroRotationGroup = { ...before, focus: 50, repeatMode: 'cycles', cycles: 2 };
  const other = { ...before, id: 'b' };
  assert.deepEqual(undoRotationChange([other, after], before, after), { groups: [other, before], complete: true });
  // Renamed and given another subject meanwhile: only the length and the rounds go back.
  const renamed = { ...after, name: '새벽', items: [item('독서'), item('듣기')] };
  assert.deepEqual(undoRotationChange([renamed], before, after), {
    groups: [{ ...before, name: '새벽', items: [item('독서'), item('듣기')] }], complete: true });
  // The length was set again meanwhile: it stays, and the undo says it is not whole.
  assert.deepEqual(undoRotationChange([{ ...after, focus: 40 }], before, after), { groups: [{ ...before, focus: 40 }], complete: false });
  assert.deepEqual(undoRotationChange([], before, after), { groups: [], complete: false });
  assert.deepEqual(undoRotationChange([before], before, after), { groups: [before], complete: true });
});
