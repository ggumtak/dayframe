import assert from 'node:assert/strict';
import { test } from 'node:test';

import { book, id, mark, plan as goal, stamp } from '../../../../../tests/readingFixtures.ts';
import type { FocusSession } from '../../lib/shared.ts';
import { parseReadingEdit, readingAttachment, readingBatch, returnBooks } from '../reading/assistant.ts';
import { editReadingBook, readingMonth, readingView, type ReadingPage } from '../reading/model.ts';
import { type ReadingReplica, saveReading } from '../reading/state.ts';
import { DEFAULT_TAB_BAR } from '../settings/tabBar.ts';
import { history, routines, saveEntry } from '../workout/state.ts';
import { blocksBatchUndo, buildDeleteConfirmCopy, isIrreversibleDeleteAction, requiresDeleteConfirmation } from './commandMeta.ts';
import { focusRecords, sameFocus } from './recordCommands.ts';
import { recordCopy } from './recordCopy.ts';
import { applyRoutines, type RoutineEdit } from './routineEditing.ts';
import { parseCommandReply } from './schemas.ts';
import { workoutAttachment } from './workoutWriting.ts';
import { type Workspace, workspacePrompt } from './workspaceCommands.ts';

const day = '2028-04-25', owner = 'paper-owner';
const base: Workspace = {
  origin: { screen: 'inbox' }, guide: [], tabs: DEFAULT_TAB_BAR, tasks: [], lists: [], habits: [], filters: [], diaries: [], mistakes: [], insights: [],
  focus: { paused: false, rest: false, mode: 'timer', minutes: 30, count: 0, totalMinutes: 0 }, shareWriting: false,
};
const ask = (w: Workspace, kind: string, target_id: string, params: Record<string, string> = {}) =>
  parseCommandReply({ intent: 'apply', reply: '준비했어요.', actions: [{ kind, target_id, params: Object.entries(params).map(([key, value]) => ({ key, value })) }] },
    { listNames: [], projectIds: [], taskIds: [], habitIds: [], today: day, workspace: w } as unknown as Parameters<typeof parseCommandReply>[1])!;

const session = (n: number, patch: Partial<FocusSession> = {}) => ({ id: id(n), status: 'completed', task_id: null, habit_id: null,
  started_at: day + 'T0' + n + ':00:00Z', ended_at: day + 'T0' + n + ':25:00Z', ...patch }) as FocusSession;

const nothing = { open: [], completed: [], habits: [] };

test('one ended focus record can be named, is confirmed as permanent, and is matched again before it is deleted', () => {
  const sessions = [session(1), session(3, { status: 'running', ended_at: null }), session(2, { task_id: id(31) })];
  const records = focusRecords(sessions, { ...nothing, completed: [{ id: id(31), title: '보고서' }] }, 'UTC', 0);
  assert.deepEqual(records.map(row => row.id), [id(2), id(1)]);
  const w = { ...base, focusRecords: records };
  assert.match(workspacePrompt(w), /"time":"02:00","minutes":25,"name":"보고서"/);
  const [action] = ask(w, 'delete_focus_record', id(2)).actions;
  assert.equal(action.operation?.title, day + ' 02:00 · 25분 · 보고서');
  assert.equal(action.operation?.detail, recordCopy.focusDone);
  assert.match(recordCopy.focusDone, /합계/);
  const stopped = focusRecords([session(4, { status: 'cancelled' })], nothing, 'UTC', 0);
  assert.equal(ask({ ...base, focusRecords: stopped }, 'delete_focus_record', id(4)).actions[0].operation?.detail, recordCopy.focusStopped);
  assert.ok(requiresDeleteConfirmation([action]) && isIrreversibleDeleteAction(action));
  assert.match(buildDeleteConfirmCopy([action], {}).message, /되돌릴 수 없/);
  for (const other of [id(3), id(9), '']) {
    const reply = ask(w, 'delete_focus_record', other);
    assert.deepEqual(reply.actions, []);
    assert.ok(reply.reply.includes(recordCopy.focusMissing));
  }
  assert.deepEqual(ask(w, 'delete_focus_record', id(2), { date: day }).actions, []);
  assert.ok(sameFocus(records[0], sessions));
  assert.ok(!sameFocus(records[0], sessions.filter(row => row.id !== id(2))));
  assert.ok(!sameFocus(records[0], [session(2, { ended_at: day + 'T02:30:00Z' })]));
});

test('deleting one workout record leaves the others and comes back exactly', () => {
  const at = Date.parse(day + 'T01:00:00Z');
  const entry = (name: string, n: number) => ({ id: 'log' + n, name, start: at + n * 3_600_000, end: at + n * 3_600_000 + 60_000,
    blocks: [[['별 접기 · 메모', [['', '7', 60, true]]]]] }) as Parameters<typeof saveEntry>[1] & object;
  const before = saveEntry(saveEntry(new Map(), entry('종이하늘', 0)), entry('구름', 1));
  const w = { ...base, attachment: workoutAttachment(before, owner, day, 'UTC', 0) };
  const [action] = ask(w, 'delete_workout_record', 'log-1').actions;
  assert.match(action.operation!.title, /2028-04-25 01:00 · 종이하늘/);
  assert.ok(requiresDeleteConfirmation([action]) && !isIrreversibleDeleteAction(action));
  const op = action.operation as RoutineEdit;
  const { book: after, undo } = applyRoutines(before, owner, [op]);
  assert.deepEqual(history(after).map(row => row.name), ['구름']);
  assert.deepEqual(history(undo[0](after)), history(before));
  // Edited or already gone: nothing is deleted.
  const edited = saveEntry(before, { ...entry('종이하늘', 0), name: '바뀐 이름' }, entry('종이하늘', 0));
  assert.throws(() => applyRoutines(edited, owner, [op]));
  assert.throws(() => applyRoutines(after, owner, [op]));
  assert.throws(() => applyRoutines(before, 'other', [op]));
  assert.deepEqual(ask(w, 'delete_workout_record', 'log-2').actions, []);
});

const shelf = (...pages: ReadingPage[]) => pages.reduce<ReadingReplica>((r, page) => saveReading(r, undefined, page), new Map());
const write = (replica: ReadingReplica, writes: { before?: ReadingPage; after: ReadingPage }[]) =>
  writes.reduce((r, { before, after }) => saveReading(r, before, after), replica);

test('a book taken out of 독서 comes back with every mark, and the month counts the same as before', () => {
  const paused = editReadingBook(mark(book(2), day, 40, 101), stamp(day, 102), { shelf: 'paused' });
  const before = shelf(goal(2), mark(book(1), day, 90), paused);
  const { reading } = readingAttachment(before, owner, day, '');
  for (const target of ['reading-0', 'reading-1']) {
    const op = parseReadingEdit('remove_reading_book', target, new Map(), reading, day)!;
    const { writes } = readingBatch(owner, [op], stamp(day, 200), () => id(201), 1000);
    const removed = write(before, writes);
    assert.equal([...readingView(removed, day).active, ...readingView(removed, day).paused].length, 1);
    const back = write(removed, returnBooks(writes, stamp(day, 202)));
    assert.deepEqual(readingMonth(readingView(back, day).pages, day), readingMonth(readingView(before, day).pages, day));
    const shown = (r: ReadingReplica) => { const { active, paused } = readingView(r, day); return [active.length, paused.length, ...active, ...paused].map(p => typeof p === 'number' ? p : [p.id, p.marks]); };
    assert.deepEqual(shown(back), shown(before));
    // The book changed after it was removed: the undo is refused.
    const page = writes[0].after as ReturnType<typeof book>;
    const later = saveReading(removed, page, editReadingBook(page, stamp(day, 203), { shelf: 'active' }));
    assert.throws(() => write(later, returnBooks(writes, stamp(day, 204))));
  }
  assert.equal(parseReadingEdit('remove_reading_book', 'reading-0', new Map([['title', 'x']]), reading, day), null);
  assert.equal(parseReadingEdit('remove_reading_book', 'reading-9', new Map(), reading, day), null);
});

test('a finished book is only reopened, and keeps its reading', () => {
  const done = editReadingBook(mark(book(1), day, 300), stamp(day, 110), { finishedOn: day });
  const source = readingAttachment(shelf(goal(2), done), owner, day, '');
  assert.equal(source.record.finished[0].target_id, 'finished-0');
  const parse = (fields: Record<string, string>) => parseReadingEdit('update_reading_book', 'finished-0', new Map(Object.entries(fields)), source.reading, day);
  assert.equal(parse({ reading_shelf: 'paused' }), null);
  assert.equal(parse({ reading_shelf: 'active', title: '다른 제목' }), null);
  assert.equal(parseReadingEdit('log_reading', 'finished-0', new Map([['date', day], ['reading_mode', 'through'], ['reading_value', '5']]), source.reading, day), null);
  const { writes } = readingBatch(owner, [parse({ reading_shelf: 'active' })!], stamp(day, 120), () => id(121), 1000);
  const view = readingView(write(shelf(goal(2), done), writes), day);
  assert.equal(view.finished.length, 0);
  assert.deepEqual(view.active[0].marks, done.marks);
});

test('a batch that would lose the promised undo is recognised, planning included', () => {
  const planning = { ...base, planning: { date: day, hour: 4, enabled: true, status: 'pending' as const } };
  const blocks = (w: Workspace, kind: string, target: string, params?: Record<string, string>) => blocksBatchUndo(ask(w, kind, target, params).actions[0]);
  assert.ok(blocks(planning, 'complete_planning', day));
  assert.ok(blocks(planning, 'update_setting', '', { setting_key: 'planning_enabled', setting_value: 'false' }));
  assert.ok(!blocks(planning, 'update_setting', '', { setting_key: 'haptics_enabled', setting_value: 'false' }));
});

test('one part of a workout batch that changed since does not hold back the undo of the others', () => {
  const at = Date.parse(day + 'T01:00:00Z');
  const sets = [[['별 접기', [['', '7', 60, false]]]]];
  const log = { id: 'log', name: '종이하늘', start: at, end: at + 60_000, blocks: sets } as Parameters<typeof saveEntry>[1] & object;
  const plan = { id: 'plan', name: '하루', start: 0, end: 0, blocks: sets } as typeof log;
  const before = saveEntry(saveEntry(new Map(), plan), log);
  const w = { ...base, attachment: workoutAttachment(before, owner, day, 'UTC', 0) };
  const ops = [ask(w, 'delete_workout_record', 'log-0'), ask(w, 'edit_workout_routine', 'plan-0', { title: '이틀' })].map(r => r.actions[0].operation as RoutineEdit);
  const { book: after, undo } = applyRoutines(before, owner, ops);
  const changed = saveEntry(after, { ...plan, name: '다른 기기' }, routines(after)[0]);
  let now = changed, failed = 0;
  for (const step of [...undo].reverse()) try { now = step(now); } catch { failed++; }
  assert.equal(failed, 1);
  assert.deepEqual(history(now), history(before));
  assert.deepEqual(routines(now).map(row => row.name), ['다른 기기']);
});
