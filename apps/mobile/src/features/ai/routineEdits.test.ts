import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type Entry, exerciseLabel, readWorkout, routinesKey } from '../../../../../packages/shared/workout.ts';
import { DEFAULT_TAB_BAR } from '../settings/tabBar.ts';
import { fileOf, parseRoutine, save, type SkinBook } from '../skin/state.ts';
import { saveGroups } from '../workout/program/state.ts';
import { routines, saveEntry, type WorkoutBook } from '../workout/state.ts';
import { recordCopy } from './recordCopy.ts';
import { applyRoutines, previousRoutines, type RoutineEdit } from './routineEditing.ts';
import { parseCommandReply } from './schemas.ts';
import { applySkin, skinAttachment, type SkinEdit } from './skinEditing.ts';
import { workoutAttachment } from './workoutWriting.ts';
import { attachmentExcerpt, type Workspace } from './workspaceCommands.ts';

/** All undo steps from the last, as the toast runs them. */
const back = <T>(undo: ((now: T) => T)[], now: T) => undo.reduceRight((book, step) => step(book), now);
const day = '2026-12-14', owner = 'paper-owner';
const base: Workspace = {
  origin: { screen: 'inbox' }, guide: [], tabs: DEFAULT_TAB_BAR, tasks: [], lists: [], habits: [], filters: [], diaries: [], mistakes: [], insights: [],
  focus: { paused: false, rest: false, mode: 'timer', minutes: 30, count: 0, totalMinutes: 0 }, shareWriting: false,
};
type Raw = [kind: string, id: string, params?: Record<string, string>];
const ask = (w: Workspace, ...actions: Raw[]) => parseCommandReply({ intent: 'apply', reply: '준비했어요.',
  actions: actions.map(([kind, target_id, params = {}]) => ({ kind, target_id, params: Object.entries(params).map(([key, value]) => ({ key, value })) })) },
{ listNames: [], projectIds: [], taskIds: [], habitIds: [], today: day, workspace: w } as unknown as Parameters<typeof parseCommandReply>[1])!;

let n = 0;
const doc = parseRoutine({
  title: '솜별', subtitle: '둘째 줄', intro: [{ paragraph: '처음 글' }, { table: [['가', ''], ['다', '라']] }],
  week: Array(7).fill(['cloud', 'night']),
  routines: [
    { id: 'cloud', title: '구름섬', blocks: [{ steps: ['별비 폼', '가루별 밤'] }, { paragraph: ' 끝  ' }, { bullets: ['첫째', '둘째'] }] },
    { id: 'night', title: '반달', blocks: [{ steps: ['별비 폼'] }] },
  ],
  exercise: { title: '산책', before: [{ steps: ['비눗별'] }], after: [{ steps: ['바람꽃'] }] },
  alternative: { id: 'alt', title: '대신', blocks: [{ steps: ['달빛'] }] },
  references: [{ id: 'ref', title: '참고', blocks: [{ bullets: ['적어 둔 것'] }] }], closing: '맺음말',
}, () => 'id' + ++n);
const skin: SkinBook = save(new Map(), undefined, doc);
const skinWork = { ...base, attachment: { area: '피부', date: day, ...skinAttachment(doc, owner, {}) } };
const lineOf = (text: string) => [...skinWork.attachment.skin.lines].find(([, { line }]) => line.text === text)![0];
const skinOps = (...actions: Raw[]) => ask(skinWork, ...actions).actions.map(a => a.operation as SkinEdit);

test('피부 · one line is changed and every other text, order and step ID stays', () => {
  const [op] = skinOps(['edit_skin_routine', lineOf('가루별 밤'), { skin_action: 'replace', skin_text: '새 크림' }]);
  assert.equal(op.detail, '가루별 밤 → 새 크림');
  const { book, undo } = applySkin(skin, owner, [op]);
  const want = JSON.parse(JSON.stringify(doc).replace('가루별 밤', '새 크림'));
  assert.deepEqual(fileOf(book)!.document, want);
  assert.deepEqual(fileOf(back(undo, book)), fileOf(skin));
});

test('피부 · every kind of text can be reworded alone, and two edits of one line are refused', () => {
  for (const [id, { line }] of skinWork.attachment.skin.lines) {
    if (!line.text.trim()) continue;
    const [op] = skinOps(['edit_skin_routine', id, { skin_action: 'replace', skin_text: '바꾼 글' }]);
    const after = JSON.stringify(fileOf(applySkin(skin, owner, [op]).book)!.document);
    assert.equal(after.split('"바꾼 글"').length, 2, line.text);
    assert.equal(after.length - '바꾼 글'.length, JSON.stringify(doc).length - line.text.length, line.text);
  }
  const twice = skinOps(...['a', 'b'].map((text): Raw => ['edit_skin_routine', lineOf('첫째'), { skin_action: 'replace', skin_text: text }]));
  assert.throws(() => applySkin(skin, owner, twice));
});

test('피부 · lines are added and removed in lists only, and the week moves one half day', () => {
  const after = fileOf(applySkin(skin, owner, skinOps(
    ['edit_skin_routine', lineOf('가루별 밤'), { skin_action: 'add_after', skin_text: '별 크림' }],
    ['edit_skin_routine', lineOf('첫째'), { skin_action: 'remove' }],
    ['edit_skin_routine', 'skin-week', { skin_action: 'week', skin_day: '3', skin_half: 'morning', skin_routine: 'night' }],
  )).book)!.document;
  const [steps, , bullets] = after.routines[0].blocks as [{ steps: { id: string; text: string }[] }, unknown, { bullets: string[] }];
  assert.deepEqual(steps.steps.map(step => step.text), ['별비 폼', '가루별 밤', '별 크림']);
  assert.equal(new Set(steps.steps.map(step => step.id)).size, 3);
  assert.deepEqual(bullets.bullets, ['둘째']);
  assert.deepEqual(after.week, doc.week.map((row, i) => i === 2 ? ['night', 'night'] : row));
  for (const text of ['처음 글', '솜별', '라', '맺음말']) {
    for (const params of [{ skin_action: 'remove' }, { skin_action: 'add_after', skin_text: 'x' }]) {
      const reply = ask(skinWork, ['edit_skin_routine', lineOf(text), params]);
      assert.deepEqual(reply.actions, []);
      assert.ok(reply.reply.includes(recordCopy.leftOut));
    }
  }
});

test('피부 · a changed document, a later change before undo, and a line that was cut off are all refused', () => {
  const ops = skinOps(['edit_skin_routine', lineOf('첫째'), { skin_action: 'remove' }]);
  const newer = save(skin, doc, { ...doc, closing: '다른 맺음말' });
  assert.throws(() => applySkin(newer, owner, ops));
  assert.throws(() => applySkin(skin, 'other', ops));
  const { book, undo } = applySkin(skin, owner, ops);
  assert.throws(() => back(undo, save(book, fileOf(book)!.document, { ...fileOf(book)!.document, closing: '그 뒤' })));

  const long = parseRoutine({ ...doc, routines: doc.routines.map(row => row.id === 'night'
    ? { ...row, blocks: [{ paragraph: '가'.repeat(15000) }, ...row.blocks] } : row), closing: '긴 끝'.repeat(600) }, () => 'x' + ++n);
  const cut = { ...base, attachment: { area: '피부', date: day, ...skinAttachment(long, owner, {}) } };
  assert.ok(!attachmentExcerpt(cut.attachment).excerpt.includes(long.closing!));
  const last = [...cut.attachment.skin.lines.keys()].at(-1)!;
  assert.deepEqual(ask(cut, ['edit_skin_routine', last, { skin_action: 'replace', skin_text: '짧게' }]).actions, []);
  // A line that was shown can still change, and the unseen text is kept.
  const shown = ask(cut, ['edit_skin_routine', 'skin-week', { skin_action: 'week', skin_day: '1', skin_half: 'evening', skin_routine: 'cloud' }]).actions[0].operation as SkinEdit;
  const saved = fileOf(applySkin(save(new Map(), undefined, long), owner, [shown]).book)!.document;
  assert.deepEqual({ ...saved, week: 0 }, { ...long, week: 0 });
});

const plan = (id: string, name: string, ...blocks: Entry['blocks']): Entry => ({ id, name, start: 0, end: 0, blocks });
const push = plan('p1', '밀기', [[exerciseLabel('별 밀기', '천천히', '개인 메모'), [['60', '10', 90, false], ['60', '8', 90, false]]]],
  [[exerciseLabel('구름 들기'), [['', '12', 60, false]]], [exerciseLabel('달 들기'), [['10', '12', 60, false]]]]);
const pull = plan('p2', '당기기', [[exerciseLabel('바람 당기기'), [['40', '10', 120, false]]]]);
const gym: WorkoutBook = saveEntry(saveEntry(new Map(), push), pull);
const gymWork = { ...base, attachment: workoutAttachment(gym, owner, day, 'UTC', 0) };
const gymOps = (...actions: Raw[]) => ask(gymWork, ...actions).actions.map(a => a.operation as RoutineEdit);

test('운동 · one exercise changes, and its memo, the other exercises and the other routine stay', () => {
  const ops = gymOps(['edit_workout_routine', 'plan-0-0-0', { exercise_sets: '62.5x10, 62.5x8, 60x8' }],
    ['edit_workout_routine', 'plan-0-1-1', { exercise_remove: 'true' }],
    ['edit_workout_routine', 'plan-0', { title: '미는 날', exercise_lines: '새 운동 | 20x12, 20x12 | 45 | 가볍게' }]);
  assert.equal(ops.length, 3);
  const { book, undo } = applyRoutines(gym, owner, ops);
  assert.deepEqual(routines(book), [plan('p1', '미는 날',
    [[push.blocks[0][0][0], [['62.5', '10', 90, false], ['62.5', '8', 90, false], ['60', '8', 90, false]]]],
    [push.blocks[1][0]], [[exerciseLabel('새 운동', '가볍게'), [['20', '12', 45, false], ['20', '12', 45, false]]]]), pull]);
  assert.deepEqual(routines(back(undo, book)), routines(gym));
});

test('운동 · add, delete and reorder routines, each with an undo that restores exactly', () => {
  for (const [action, names] of [
    [['add_workout_routine', '', { title: '다리', exercise_lines: '별 앉기 | 80x5 | 180' }], ['밀기', '당기기', '다리']],
    [['delete_workout_routine', 'plan-1'], ['밀기']],
    [['reorder_workout_routines', '', { ordered_ids: 'plan-1,plan-0' }], ['당기기', '밀기']],
  ] as [Raw, string[]][]) {
    const { book, undo } = applyRoutines(gym, owner, gymOps(action));
    assert.deepEqual(routines(book).map(row => row.name), names);
    assert.deepEqual(routines(back(undo, book)), routines(gym));
  }
});

test('운동 · a routine that changed since is never overwritten or copied, and invented input gives no card', () => {
  const [edit] = gymOps(['edit_workout_routine', 'plan-0-0-0', { exercise_rest: '100' }]);
  const newer = saveEntry(gym, { ...push, name: '바뀐 밀기' }, push);
  assert.throws(() => applyRoutines(newer, owner, [edit]));
  const { book, undo } = applyRoutines(gym, owner, [edit]);
  const now = routines(book)[0];
  assert.throws(() => back(undo, saveEntry(book, { ...now, name: '그 뒤' }, now)));
  const wrong: Raw[] = [
    ['edit_workout_routine', 'plan-0-0-0', { exercise_sets: '열 번' }], ['edit_workout_routine', 'plan-0-0-0', { exercise_sets: '60x10', exercise_rest: '1,2' }],
    ['edit_workout_routine', 'plan-1-0-0', { exercise_remove: 'true' }], ['edit_workout_routine', 'plan-0-9-0', { exercise_rest: '10' }],
    ['edit_workout_routine', 'plan-0', { title: '당기기' }], ['reorder_workout_routines', '', { ordered_ids: 'plan-0' }],
    ['add_workout_routine', '', { title: '다리', exercise_lines: '별 앉기' }], ['delete_workout_routine', 'plan-0-0-0'],
    ['restore_workout_routines', 'previous'],
  ];
  for (const raw of wrong) assert.deepEqual(ask(gymWork, raw).actions, [], raw.join());
});

test('운동 · a card says 초 for a timed set, and nothing for a set without a target', () => {
  const core = plan('p3', '코어', [[exerciseLabel('플랭크'), [['', '30', 60, false], ['', '30', 60, false]]]], [[exerciseLabel('빈 운동'), [['', '', 60, false], ['', '', 60, false]]]]);
  const programs = saveGroups(new Map(), { id: core.id, basis: core, slots: [{ block: 0, exercise: 0,
    groups: [{ id: 'g', kind: 'work', sets: 2, reps: { seconds: 30 }, targetRpe: null }] }] });
  const w = { ...base, attachment: workoutAttachment(saveEntry(new Map(), core), owner, day, 'UTC', 0, undefined, programs) };
  const detail = (id: string, params: Record<string, string>) => ask(w, ['edit_workout_routine', id, params]).actions[0].operation!.detail;
  assert.equal(detail('plan-0-0-0', { exercise_sets: 'x45, x45' }), '플랭크 · 30초, 30초 · 세트 사이 휴식 60초 → 플랭크 · 45, 45 · 세트 사이 휴식 60초');
  assert.match(detail('plan-0-0-0', { exercise_sets: 'x45' }), /30초, 30초 .* → 플랭크 · 45 · /);
  assert.equal(detail('plan-0-1-0', { exercise_rest: '90' }), '빈 운동 · 2세트 · 세트 사이 휴식 60초 → 빈 운동 · 2세트 · 세트 사이 휴식 90초');
  // Fewer sets are always seen, also when the first ones say the same.
  const mixed = plan('p4', '섞인 날', [[exerciseLabel('밀기'), [['', '10', 60, false], ['', '', 60, false], ['', '', 60, false]]]]);
  const other = { ...base, attachment: workoutAttachment(saveEntry(new Map(), mixed), owner, day, 'UTC', 0) };
  assert.equal(ask(other, ['edit_workout_routine', 'plan-0-0-0', { exercise_sets: 'x10' }]).actions[0].operation!.detail,
    '밀기 · 10회 · 3세트 · 세트 사이 휴식 60초 → 밀기 · 10회 · 세트 사이 휴식 60초');
  // The same exercise once more may turn the held one into repetitions, so the card promises no unit.
  assert.match(detail('plan-0-0-0', { exercise_note: '배에 힘' }), /30초, 30초 .* → 플랭크 · 30, 30 /);
});

test('운동 · routines cut out of a long request cannot be named', () => {
  let many = gym;
  for (let i = 0; i < 60; i++) many = saveEntry(many, plan('m' + i, '긴 루틴 ' + i, [[exerciseLabel('운동', '메모'.repeat(100)), [['1', '1', 60, false]]]]));
  const w = { ...base, attachment: workoutAttachment(many, owner, day, 'UTC', 0) };
  assert.ok(attachmentExcerpt(w.attachment).truncated);
  assert.deepEqual(ask(w, ['delete_workout_routine', 'plan-61']).actions, []);
  assert.deepEqual(ask(w, ['reorder_workout_routines', '', { ordered_ids: Array.from({ length: 62 }, (_, i) => 'plan-' + (61 - i)).join() }]).actions, []);
  assert.equal(ask(w, ['delete_workout_routine', 'plan-0']).actions.length, 1);
});

test('운동 · the previous routines are offered only while nothing was changed after them', () => {
  const page = (book: WorkoutBook) => readWorkout(routinesKey, book.get(routinesKey)!.pending ?? book.get(routinesKey)!.base);
  const row = { revision: 4, base: page(gym) }, old = page(saveEntry(new Map(), push));
  const backup = { payload: { version: 1, revision: 3, previous: old } };
  const previous = previousRoutines(row, backup)!;
  assert.equal(previousRoutines({ ...row, pending: {} }, backup), undefined);
  assert.equal(previousRoutines({ ...row, revision: 5 }, backup), undefined);
  assert.equal(previousRoutines(row, undefined), undefined);
  const w = { ...base, attachment: workoutAttachment(gym, owner, day, 'UTC', 0, previous) };
  const [action] = ask(w, ['restore_workout_routines', 'previous']).actions;
  assert.equal(action.operation?.title, '밀기');
  const empty = { ...base, attachment: workoutAttachment(gym, owner, day, 'UTC', 0, { ...previous, page: { ...previous.page, rows: [] } }) };
  assert.equal(ask(empty, ['restore_workout_routines', 'previous']).actions[0].operation?.title, '빈 루틴 목록');
  // Only the screen restores, on the server. It is never part of a local change.
  assert.throws(() => applyRoutines(gym, owner, [action.operation as RoutineEdit]));
});

test('피부 · a step before and after exercise, twin lines and sections with one title can be told apart on the card', () => {
  const twin = parseRoutine({ title: '솜별', week: Array(7).fill(['a', 'b']), routines: [
    { id: 'a', title: '구름', blocks: [{ steps: ['폼'] }] }, { id: 'b', title: '구름', blocks: [{ steps: ['폼'] }, { steps: ['폼'] }] }],
  exercise: { title: '운동하는 날', before: [{ steps: ['폼'] }], after: [{ steps: ['폼'] }] } }, () => 't' + ++n);
  const w = { ...base, attachment: { area: '피부', date: day, ...skinAttachment(twin, owner, {}) } };
  const cards = [...w.attachment.skin.lines].filter(([, { line }]) => line.kind === 'step')
    .map(([id]) => ask(w, ['edit_skin_routine', id, { skin_action: 'add_after', skin_text: '새 폼' }]).actions[0].operation!).map(op => op.title.replace(' · 새 폼', '') + ' | ' + op.detail);
  assert.deepEqual(cards, ['구름 · 1번째 | "폼" 아래에 새 항목을 추가해요.', '구름 · 2번째 | "폼 · 1번째" 아래에 새 항목을 추가해요.', '구름 · 2번째 | "폼 · 2번째" 아래에 새 항목을 추가해요.',
    '운동하는 날 · 운동 전 | "폼" 아래에 새 항목을 추가해요.', '운동하는 날 · 운동 후 | "폼" 아래에 새 항목을 추가해요.']);
  assert.deepEqual(w.attachment.record.sections.map(section => section.in).filter(title => title.startsWith('운동')),
    ['운동하는 날', '운동하는 날 · 운동 전', '운동하는 날 · 운동 후']);
  const [week] = ask(w, ['edit_skin_routine', 'skin-week', { skin_action: 'week', skin_day: '1', skin_half: 'morning', skin_routine: 'b' }]).actions;
  assert.equal(week.operation!.title, '구름 · 1번째 → 구름 · 2번째');
});

test('피부 · one attachment lets a step be checked and reworded', () => {
  const checks = { version: 1 as const, exercise: false, checked: [] };
  const link = { area: '피부', date: day, ...skinAttachment(doc, owner, checks), writing: { skin: { document: doc, checks } } };
  const w = { ...base, newId: () => 'new', attachment: link };
  const id = lineOf('가루별 밤');
  assert.deepEqual(ask(w, ['check_skin', id, { half: 'morning', checked: 'true' }],
    ['edit_skin_routine', id, { skin_action: 'replace', skin_text: '새 크림' }]).actions.map(a => a.kind), ['check_skin', 'edit_skin_routine']);
});
