import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  type DayRef, encodeProgramDraft, encodeProgramPage, indexKey, logKey, type ProgramDay, type ProgramDraft, type ProgramTemplate,
  type Readiness, readinessFields, readProgramDraft, type SessionExtra, type SessionLog, templateKey,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { firstDay, jumpTo } from '../../../../../../packages/shared/workoutProgress.ts';
import { perform } from '../alternatives.ts';
import { carry, initialFollowing } from '../carry.ts';
import { nextField } from '../keypad.ts';
import { type Entry, completeRemaining, current, lift, mark, openDraft, setCounts, undoRemaining } from '../model.ts';
import { previousByExercise } from '../previous.ts';
import { finishIssues } from '../review.ts';
import { finish, history, liveOf, routines, saveEntry, saveProgress } from '../state.ts';
import { groupLabel } from './copy.ts';
import {
  backoffHint, dayRef, groupOf, historyEntry, historyIds, initialGroups, materialiseDay, prescribedSwap, reconcile, relevantMax,
  sameGroup, skipWarmup, supportsGroups, timed, updateResult, warmupIds,
} from './live.ts';
import { finishRegular, rateProgram, rateRegular, recoverRegular, regularDraft, saveRegularDraft, saveRegularEntry } from './regular.ts';
import { type ProgramBook, programLiveKey, programPages } from './replica.ts';
import {
  addProgram, createProgramHistorySelector, extraFor, finishProgram, groupsFor, logFromDraft, matchGroups,
  programDraft, programIndex, programRestEnd, readinessOf, saveIndex, saveProgramDraft, saveSession,
} from './state.ts';
import { createProgramSelector, createProgramView, programToday, recentValues } from './view.ts';
import { blockWeeks, calendarWeeks } from './weeks.ts';

const date = '2026-01-07', now = Date.parse(date);
function plan(ref = firstDay()): ProgramDay {
  const name = [ref.block, ref.week, ref.day].join('-');
  return { ...ref, optional: false, items: [
    { type: 'exercise', name: '성운 접기', id: name + '-a', groups: [
      { id: 'a', kind: 'warmup', sets: 1, reps: 8, targetRpe: null },
      { id: 'b', kind: 'top', sets: 1, reps: 5, targetRpe: 8 },
      { id: 'c', kind: 'backoff', sets: 3, reps: { min: 8, max: 12 }, targetRpe: 7.5 },
    ] },
    { type: 'exercise', name: '달빛 모으기', id: name + '-b',
      groups: [{ id: 'b', kind: 'work', sets: 1, reps: { seconds: 30 }, targetRpe: null }] },
  ] };
}
const template: ProgramTemplate = { version: 1, id: 'starlight', name: '하늘 정원', importedAt: now,
  days: Array.from({ length: 48 }, (_, i) => plan({
    block: 1 + Math.floor(i / 16), week: 1 + Math.floor(i / 4) % 4, day: 1 + i % 4,
  } as DayRef)) };
const initial = () => addProgram(new Map(), { template, readiness: [], maxima: [] }, 'go');
function start(logs: SessionLog[] = [], at = now) {
  return materialiseDay(plan(), { id: template.id, expectedCursorId: 'go', day: firstDay() }, date, logs, at);
}
function log(live: ProgramDraft) {
  return logFromDraft(live, live.draft.start + 3600000);
}

test('only the chosen day is materialised and timed reps are separate from rest and the v1 archive', () => {
  const live = start();
  assert.equal(live.draft.source, null);
  assert.equal(live.draft.blocks.length, 2);
  assert.deepEqual(dayRef(plan()), firstDay());
  assert.deepEqual(live.exercises[0].groups.map(groupLabel), ['워밍업 1×8', '최고 무게 세트 1×5 @8', '감량 세트 3×8~12 @7.5']);
  const timed = live.draft.blocks[1][0].sets[0];
  assert.equal(timed.reps, '30');
  live.draft = mark(live.draft, timed.id, now);
  assert.equal(live.draft.rest?.end, now + 90000);
  const book = finishProgram(saveProgramDraft(initial(), live), live.draft.id, now + 1000);
  const [session] = createProgramHistorySelector()(book);
  assert.ok(!('basis' in session));
  const result = session.blocks[1][0].sets[0];
  assert.equal(result.reps, '');
  assert.equal(result.actualSeconds, 30);
  assert.equal(result.actualRpe, null);
  assert.equal(result.restSeconds, 90);
  const reopened = historyIds(openDraft(historyEntry(session), false, []), session);
  assert.equal(reopened.blocks[1][0].id, session.blocks[1][0].id);
  assert.equal(reopened.blocks[1][0].sets[0].id, result.id);
  assert.equal(reopened.blocks[1][0].sets[0].reps, '30');
  const details = initialGroups(reopened, undefined, session);
  assert.equal(details[1].sets[0].actualSeconds, 30);
  assert.equal(details[1].sets[0].id, reopened.blocks[1][0].sets[0].id);
  assert.equal(details[1].plannedExerciseId, live.exercises[1].plannedExerciseId);
});

test('warm-ups are optional, never initiate or replace rest and do not affect bulk, progress or review', () => {
  const { draft, exercises } = start();
  const warm = warmupIds(exercises);
  const ex = draft.blocks[0][0];
  const [first, top] = ex.sets;
  assert.equal(current(draft, warm)?.set.id, top.id);
  assert.deepEqual(setCounts(draft.blocks, warm), { count: 5, done: 0 });
  assert.deepEqual(finishIssues(draft.blocks, warm).map(i => i.unfinished), [4, 1]);
  const checked = mark(draft, first.id, now, warm);
  assert.equal(checked.rest, null);
  assert.deepEqual(setCounts(checked.blocks, warm), { count: 5, done: 0 });
  const rest = mark(draft, top.id, now, warm);
  assert.deepEqual(mark(rest, first.id, now + 1000, warm).rest, rest.rest);
  const { next, before } = completeRemaining(draft, now, warm)!;
  assert.deepEqual(next.blocks[0][0].sets.map(s => s.done), [false, true, true, true, true]);
  assert.deepEqual(undoRemaining(next, before), draft);
  const skipped = skipWarmup(exercises, ex, 'a');
  assert.equal(skipped[0].sets[0].skipped, true);
  assert.deepEqual(skipWarmup(skipped, ex, 'a'), exercises);
  assert.equal(reconcile(checked, skipped)[0].sets[0].skipped, undefined);
  assert.deepEqual(nextField(draft.blocks, { id: top.id, field: 'kg' }, false, warm), { id: top.id, field: 'reps' });
});

test('an uneven warm-up count does not shift superset turn, partner, keypad or timer', () => {
  const { draft, exercises } = start();
  const warm = warmupIds(exercises);
  const [a, b] = draft.blocks.flat();
  draft.blocks = [[a, b]];
  assert.equal(current(draft, warm)?.exercise, a);
  assert.equal(current(draft, warm)?.index, 1);
  const top = a.sets[1].id, partner = b.sets[0].id;
  assert.equal(nextField(draft.blocks, { id: top, field: 'reps' }, false, warm)?.id, partner);
  const first = mark(draft, top, now, warm);
  assert.equal(first.rest, null);
  assert.equal(first.selected, partner);
  const after = mark(first, partner, now + 1000, warm);
  assert.equal(after.rest?.from, partner);
  assert.equal(current(after, warm)?.set.id, a.sets[2].id);
});

test('carry stays within one group, previous values respect the target, back-off suggestion never overwrites a claim', () => {
  const live = start();
  const ex = live.draft.blocks[0][0], info = live.exercises[0];
  const [, top, back] = ex.sets;
  ex.sets = carry(ex.sets, undefined, top.id, { field: 'kg', value: '62.5' }, sameGroup(live.exercises, ex.id, top.id)).sets;
  assert.deepEqual(ex.sets.map(s => s.kg), ['', '62.5', '', '', '']);
  assert.equal(backoffHint(ex, info, 'c'), undefined);
  ex.sets[1].done = true;
  ex.sets[2].kg = '51';
  ex.sets[2].done = true;
  ex.sets[2].reps = '10';
  const hint = backoffHint(ex, info, 'c')!;
  assert.equal(hint.kg, 56.5);
  assert.deepEqual(hint.fill().sets.map(s => s.kg), ['', '62.5', '51', '56.5', '56.5']);
  assert.equal(ex.sets[3].kg, '');
  live.exercises = updateResult(live.exercises, back.id, 7.5);
  assert.equal(live.exercises[0].sets[2].actualRpe, 7.5);
  assert.equal(live.exercises[0].sets[1], info.sets[1]);
  const again = start([log(live)], now + 86400000);
  assert.equal(again.draft.blocks[0][0].sets[2].reps, '10');
  assert.equal(again.draft.blocks[0][0].sets[2].kg, '51');
  assert.ok(again.exercises[0].sets.every(s => s.actualRpe === null));
  const next = again.draft.blocks[0][0], fields = initialFollowing(again.draft, true).get(next.id);
  next.sets[1].done = true;
  const prefilled = backoffHint(next, again.exercises[0], 'c', fields)!.fill();
  assert.equal(prefilled.sets[2].kg, '56.5');
  assert.equal(prefilled.following.get(next.sets[2].id)?.kg, false);
  const entered = carry(next.sets, fields, next.sets[2].id, { field: 'kg', value: '53' });
  assert.equal(backoffHint({ ...next, sets: entered.sets }, again.exercises[0], 'c', entered.following), undefined);
});

test('swapping never silently converts a duration into a rep count or transfers the prior weight', () => {
  const { draft, exercises } = start();
  const timed = draft.blocks[1][0];
  timed.sets[0].kg = '11';
  const next = prescribedSwap(perform(draft, timed, '구름 쌓기', previousByExercise([])), exercises[1]);
  assert.equal(next.blocks[1][0].sets[0].reps, '30');
  assert.equal(next.blocks[1][0].sets[0].kg, '');
  assert.equal(next.blocks[0], draft.blocks[0]);
});

test('per-set results follow IDs on a partial swap, deletion and append, including the planned four-week link', () => {
  const live = start();
  const ex = live.draft.blocks[0][0];
  const [, top, first] = ex.sets;
  top.done = first.done = true;
  top.kg = '40';
  live.exercises = updateResult(live.exercises, top.id, 8.5);
  const swapped = perform(live.draft, ex, '초승달 옮기기', previousByExercise([]));
  const [before, after] = swapped.blocks[0];
  after.sets.shift();
  after.sets.push(lift());
  const meta = reconcile(swapped, live.exercises);
  assert.equal(meta[0].sets[0].actualRpe, 8.5);
  assert.equal(meta[0].id, before.id);
  assert.equal(meta[1].id, after.id);
  assert.equal(meta[1].plannedExerciseId, meta[0].plannedExerciseId);
  assert.equal(meta[1].sets.at(-1)?.actualRpe, null);
  after.sets[0].kg = '22';
  after.sets[0].reps = '10';
  after.sets[0].done = true;
  const record = log({ ...live, draft: swapped, exercises: meta });
  const book = saveSession(initial(), record);
  const rows = blockWeeks(ex.name, template, 1, createProgramHistorySelector()(book));
  assert.equal(rows.length, 4);
  assert.match(rows[0].actual.join(' '), /40×5 @8.5/);
  assert.match(rows[0].actual.join(' '), /초승달 옮기기.*22×10.*—/);
  assert.equal(rows[1].actual.length, 0);
  assert.equal(blockWeeks(ex.name, template, 2, [record])[0].actual.length, 0);
});

test('today is locked after a finish, a new logical day or an explicit jump unlocks it, missing logs never double advance', () => {
  const live = start();
  const book = finishProgram(saveProgramDraft(initial(), live), live.draft.id, now + 1000);
  const index = programIndex(book), sessions = createProgramHistorySelector()(book);
  const current = programToday(template, index, sessions, date)!;
  assert.equal(current.done, true);
  assert.equal(current.day?.day, 2);
  assert.equal(programToday(template, index, [], date)?.missing, true);
  assert.equal(programToday(template, index, sessions, '2026-01-08')?.done, false);
  assert.equal(programToday(template, index, sessions, '2026-01-08', () => '2026-01-08')?.done, true);
  const next = jumpTo(index, template, dayRef(current.day!), current.progress.cursorId, 'jump');
  const moved = saveIndex(book, index, next);
  assert.equal(programToday(template, programIndex(moved), sessions, date)?.done, false);
  assert.throws(() => saveIndex(moved, index, next));
  assert.throws(() => finishProgram(book, live.draft.id, now + 2000));
});

test('set groups stay with their exercise when only the routine was written, and can be saved again', () => {
  const sets = (n: number, rest = 60): Entry['blocks'][number][number][1] => Array.from({ length: n }, () => ['10', '8', rest, false]);
  const plan: Entry = { id: 'sun', name: '해 뜨는 정원', start: 0, end: 0,
    blocks: [[['바람 넘기기', sets(2)]], [['별 줍기', sets(3)]], [['달 밀기', sets(1)]]] };
  const draft = openDraft(plan, false, []);
  let meta = initialGroups(draft);
  meta = updateResult(meta, meta[0].sets[0].id, null, 'warmup');
  meta = updateResult(meta, meta[1].sets[0].id, null, 'top');
  const pair = saveRegularEntry({ workouts: saveEntry(new Map(), plan), programs: initial() }, draft, meta, date);
  const kinds = (entry: Entry) => initialGroups(openDraft(entry, false, []), groupsFor(pair.programs, entry))
    .map(ex => ex.sets.map(set => ex.groups.find(g => g.id === set.groupId)!.kind));
  const [wind, star, moon] = plan.blocks;
  const kept = [['warmup', 'work'], ['top', 'work', 'work'], ['work']];
  assert.deepEqual(kinds(plan), kept);
  assert.deepEqual(kinds({ ...plan, name: '달 뜨는 정원' }), kept);
  assert.deepEqual(kinds({ ...plan, blocks: [[['바람 넘기기', sets(2, 90)]], star, moon] }), kept);
  assert.deepEqual(kinds({ ...plan, blocks: [star, wind, moon] }), [kept[1], kept[0], kept[2]]);
  assert.deepEqual(kinds({ ...plan, blocks: [[star[0], wind[0]]] }), [kept[1], kept[0]]);
  // Another exercise or another number of sets never takes them over.
  assert.deepEqual(kinds({ ...plan, blocks: [[['바람 넘기기', sets(3)]], star, [['구름 밀기', sets(2)]]] }),
    [['work', 'work', 'work'], kept[1], ['work', 'work']]);
  assert.deepEqual(kinds({ ...plan, blocks: [wind, wind, star] }), [['work', 'work'], ['work', 'work'], kept[1]]);

  // The editor opened on a routine written elsewhere saves its groups under the new routine.
  const [source] = routines(pair.workouts);
  const written: Entry = { ...source, blocks: [wind, [['별 줍기', sets(3, 90)]], moon] };
  const workouts = saveEntry(pair.workouts, written, source);
  const info = groupsFor(pair.programs, written)!;
  const again = openDraft(written, false, []);
  let next = initialGroups(again, info);
  next = updateResult(next, next[2].sets[0].id, null, 'top');
  const saved = saveRegularEntry({ workouts, programs: pair.programs }, again, next, date, info);
  const stored = groupsFor(saved.programs, routines(saved.workouts)[0])!;
  assert.deepEqual(stored.basis, written);
  assert.deepEqual(stored.slots.map(s => s.groups[0].kind), ['warmup', 'top', 'top']);
  // A copy opened before another save is still refused.
  assert.throws(() => saveRegularEntry(saved, again, initialGroups(again, info), date, info));
});

test('a timed exercise stays timed when only the routine was written: another name, more or fewer sets, or a second time', () => {
  const sets = (n: number, reps = '30'): Entry['blocks'][number][number][1] => Array.from({ length: n }, () => ['', reps, 60, false]);
  const basis: Entry = { id: 'sun', name: '해 뜨는 정원', start: 0, end: 0,
    blocks: [[['바람 넘기기', sets(3)]], [['별 줍기', sets(3, '8')]], [['달 밀기', sets(2)]]] };
  const hold = { id: 'hold', kind: 'top' as const, sets: 3, reps: { seconds: 30 }, targetRpe: 8 as const };
  const row = { id: 'sun', basis, slots: [{ block: 0, exercise: 0, groups: [hold] },
    // Its first set counts repetitions, so that of another number of sets is not known.
    { block: 2, exercise: 0, groups: [{ ...hold, id: 'up', sets: 1, reps: 10 }, { ...hold, id: 'rest', sets: 1 }] }] };
  const [wind, star, moon] = basis.blocks;
  const units = (blocks: Entry['blocks']) => {
    const now = { ...basis, blocks }, view = matchGroups(row, now)!;
    assert.deepEqual(matchGroups(row, now), view);
    return initialGroups(openDraft(now, false, []), view).map(ex => ex.sets.map(set => {
      const group = groupOf(ex, set.id)!;
      return group.kind + ' ' + (timed(group) ?? group.reps ?? '');
    }));
  };
  const same = units(basis.blocks), work = (n: number, seconds: number | string = 30) => Array<string>(n).fill('work ' + seconds);
  assert.deepEqual(units([[['바람 넘기기', sets(4, '40')]], star, moon]), [work(4), same[1], same[2]]);
  assert.deepEqual(units([[['바람 넘기기', sets(1)]], star, moon]), [work(1), same[1], same[2]]);
  assert.deepEqual(units([wind, star, moon, wind]), [work(3), same[1], same[2], work(3)]);
  assert.deepEqual(units([[['바람 버티기', sets(3)]], star, moon]), [work(3), same[1], same[2]]);
  // Another exercise with numbers of its own, or not only the name changed.
  assert.deepEqual(units([[['구름 밀기', sets(3, '12')]], star, moon])[0], work(3, ''));
  assert.deepEqual(units([[['구름 밀기', sets(3)]], star])[0], work(3, ''));
  assert.deepEqual(units([[['구름 밀기', sets(3)]], wind, moon]), [work(3, ''), same[0], same[2]]);
  assert.deepEqual(units([wind, star, [['달 밀기', sets(3)]]])[2], work(3, ''));
});

test('an older record shows its seconds, but not again where an edit that is resumed has emptied the field', () => {
  const source: Entry = { id: 'old', name: '해 뜨는 정원', start: now, end: now + 1000, blocks: [[['바람 넘기기', [['', '', 60, true], ['', '', 60, false]]]]] };
  const extra: SessionExtra = { id: 'old', name: source.name, date, start: source.start, end: source.end, basis: source, blocks: [[{
    id: 'e', name: '바람 넘기기', groups: [{ id: 'g', kind: 'work', sets: 2, reps: { seconds: 30 }, targetRpe: null }],
    sets: [true, false].map((done, i) => ({ id: 's' + i, groupId: 'g', actualRpe: null, kg: '', reps: '', restSeconds: 60, done, actualSeconds: 40 + i })),
  }]] };
  const opened = historyIds(openDraft(source, false, []), extra);
  assert.deepEqual(opened.blocks[0][0].sets.map(s => [s.id, s.reps]), [['s0', '40'], ['s1', '41']]);
  const seconds = (draft: typeof opened) => {
    const log = logFromDraft({ version: 1, date, draft, exercises: initialGroups(draft, undefined, extra) }, source.end);
    encodeProgramPage(logKey(now, 0, true), { version: 1, rows: [log] });
    return log.blocks[0][0].sets.map(s => s.actualSeconds);
  };
  assert.deepEqual(seconds(opened), [40, 41]);
  const other = openDraft(source, false, []);
  other.blocks[0][0].memo = '느리게';
  const resumed = historyIds(other, extra);
  assert.deepEqual(resumed.blocks[0][0].sets.map(s => s.reps), ['', '']);
  // Emptied, or never seen by an older app: that of a finished set is not thrown away.
  assert.deepEqual(seconds(resumed), [40, undefined]);
});

test('regular routine groups and annotations survive edits, work with v1 and never touch program progress', () => {
  const plan: Entry = { id: 'sun', name: '해 뜨는 정원', start: 0, end: 0,
    blocks: [[['바람 넘기기', [['10', '8', 60, false], ['8', '10', 60, false]]]]] };
  const draft = openDraft(plan, false, []);
  let meta = initialGroups(draft);
  meta = updateResult(meta, meta[0].sets[0].id, null, 'top');
  meta = updateResult(meta, meta[0].sets[1].id, null, 'backoff');
  const pair = saveRegularEntry({ workouts: saveEntry(new Map(), plan), programs: initial() }, draft, meta, date);
  const [source] = routines(pair.workouts);
  assert.deepEqual(source, plan);
  const info = groupsFor(pair.programs, source)!;
  assert.deepEqual(info.slots[0].groups.map(g => g.kind), ['top', 'backoff']);
  const active = openDraft(source, true, [], now);
  const first = active.blocks[0][0].sets[0].id;
  const live: ProgramDraft = { version: 1, draft: mark(active, first, now), date,
    exercises: updateResult(initialGroups(active, info), first, 8.5) };
  const saved = saveRegularDraft(pair, live);
  assert.deepEqual(regularDraft(saved), live);
  assert.doesNotMatch(JSON.stringify(liveOf(saved.workouts)), /actualRpe|groupId|warmup/);
  const completed = finishRegular(saved, active.id, true, now + 10000);
  assert.equal(completed.programs.get(indexKey), saved.programs.get(indexKey));
  const [entry] = history(completed.workouts);
  const extra = extraFor(completed.programs, entry)!;
  assert.equal(extra.blocks[0][0].sets[0].actualRpe, 8.5);
  assert.equal(extraFor(completed.programs, { ...entry, name: '남빛' }), undefined);
  const edit = historyIds(openDraft(entry, false, []), extra);
  const changed = updateResult(initialGroups(edit, undefined, extra), edit.blocks[0][0].sets[0].id, 9);
  const edited = saveRegularEntry(completed, edit, changed, date, extra);
  assert.equal(extraFor(edited.programs, entry)?.blocks[0][0].sets[0].id, first);
  const weeks = calendarWeeks('바람 넘기기', date, 'monday', [entry], edited.programs, () => date);
  assert.equal(weeks.length, 4);
  assert.match(weeks[3].actual[0], /10×8 @9.*—/);
  assert.equal(weeks[0].actual.length, 0);
  const other = calendarWeeks('바람 넘기기', date, 'sunday', [entry], edited.programs, () => '2026-01-04');
  assert.equal(other[3].actual.length, 1);
  assert.equal(calendarWeeks('바람 넘기기', date, 'monday', [entry], edited.programs, () => '2026-01-04')[2].actual.length, 1);
});

test('readiness hints fill each missing field independently, future values are ignored and 1RM requires a specific lift', () => {
  const rows: Readiness[] = [
    { date: '2026-02-01', id: 'f', sleep: 1 },
    { date, id: 'n', overall: 8, fatigue: 6 },
    { date: '2026-01-04', id: 'o', bodyweightKg: 60, sleep: 5, fatigue: 3 },
  ];
  const hints = recentValues(rows, ['bodyweightKg', ...readinessFields], date);
  assert.deepEqual(hints, { overall: 8, bodyweightKg: 60, sleep: 5, fatigue: 6 });
  const lifts = { benchKg: 20, squatKg: 25, deadliftKg: 30 };
  assert.equal(relevantMax('Bench press', lifts), 20);
  assert.equal(relevantMax('바벨 스쿼트', lifts), 25);
  assert.equal(relevantMax('데드리프트', lifts), 30);
  assert.equal(relevantMax('새벽 구름', lifts), undefined);
});

test('draft-only edits do not refresh the list, interrupted text recovers without touching v1 or clearing a new draft', async () => {
  const selector = createProgramSelector();
  const draft = start();
  const active = saveProgramDraft(initial(), draft);
  assert.equal(selector(active), active);
  const first = draft.draft.blocks[0][0].sets[1];
  const checked = { ...draft, draft: mark(draft.draft, first.id, now) };
  const next = saveProgramDraft(active, checked, draft.draft.id);
  assert.equal(selector(next), active);
  assert.equal(programRestEnd(next), now + 90000);
  const finished = finishProgram(next, draft.draft.id, now + 10000);
  assert.equal(selector(finished), finished);
  assert.equal(programRestEnd(finished), 0);
  const journal = { session: draft.draft.id, lines: [[draft.draft.blocks[0][0].id, '구름 한 조각']] };
  const writes = new Map(programPages.writes('user', new Map(), next));
  const disk = {
    getAllKeys: async () => [...writes.keys()], multiGet: async () => [...writes],
    getStrict: async () => JSON.stringify(journal),
    multiSet: async (pairs: [string, string][]) => { for (const [k, v] of pairs) writes.set(k, v); },
    removeItem: async () => {},
  } as unknown as Parameters<typeof programPages.loadBook>[1];
  const restored = await programPages.loadBook('user', disk);
  assert.equal(programDraft(restored)?.draft.blocks[0][0].memo, '구름 한 조각');
  assert.equal(programDraft(restored)?.draft.rest?.end, now + 90000);
  assert.throws(() => saveProgramDraft(restored, null, 'another'));
});

test('오늘 컨디션 joins a running workout: the set done meanwhile stays, and nothing but the reading changes', () => {
  const draft = openDraft(null, true, [], now);
  draft.blocks = [[{ id: 'new', name: '별빛', sets: [{ ...lift(), kg: '40', reps: '8' }, lift()] }]];
  const begun = saveRegularDraft({ workouts: new Map(), programs: initial() }, { version: 1, date, draft, exercises: initialGroups(draft) });
  const later = mark(draft, draft.blocks[0][0].sets[0].id, now);
  const pair = saveRegularDraft(begun, { version: 1, date, draft: later, exercises: initialGroups(draft) }, draft.id);
  const value = { id: 'r', date, sleep: 4 as const };
  const with4 = rateRegular(pair, draft.id, value);
  assert.deepEqual(regularDraft(with4), { ...regularDraft(pair), readinessId: 'r' });
  assert.deepEqual(liveOf(with4.workouts), later);
  assert.deepEqual(readinessOf(with4.programs, date).find(row => row.id === 'r'), value);
  const with5 = rateRegular(with4, draft.id, { ...value, sleep: 5 }, value);
  assert.equal(readinessOf(with5.programs, date).filter(row => row.id === 'r')[0].sleep, 5);
  // A sheet from before that, with another name for its first score or the older one in it.
  assert.throws(() => rateRegular(with4, draft.id, { ...value, id: 'late' }));
  assert.throws(() => rateRegular(with5, draft.id, { ...value, sleep: 2 }, value));
  assert.throws(() => rateRegular(pair, 'another', value));
  assert.throws(() => rateRegular({ workouts: new Map(), programs: initial() }, draft.id, value));
  assert.throws(() => rateProgram(pair.programs, draft.id, value));
  const done = finishRegular(with5, draft.id, false, now + 60000);
  const [entry] = history(done.workouts);
  assert.equal(extraFor(done.programs, entry)?.readinessId, 'r');
});

test('the v1 memo journal can be newer than a matched regular draft, a different set cannot be rebound', () => {
  const draft = openDraft(null, true, [], now);
  draft.blocks = [[{ id: 'new', name: '별빛', sets: [lift()] }]];
  const pair = saveRegularDraft({ workouts: new Map(), programs: new Map() },
    { version: 1, date, draft, exercises: initialGroups(draft) });
  const newer = structuredClone(draft);
  newer.blocks[0][0].memo = '달빛';
  const changed = () => regularDraft({ ...pair, workouts: saveProgress(pair.workouts, newer) });
  assert.equal(changed()?.draft.blocks[0][0].memo, '달빛');
  newer.blocks[0][0].sets[0].kg = '44';
  assert.throws(changed);
  newer.blocks[0][0].sets = Array.from({ length: 101 }, () => lift());
  assert.equal(supportsGroups(newer), false);
});

test('a workout that takes ratings can always be finished with the names it has', () => {
  const long = '달'.repeat(161);
  for (const [name, exercise] of [['별빛', '구름'], [long, '구름'], ['별빛', long], ['별\n빛', '구름'], ['별빛', '구\n름']]) {
    const draft = { ...openDraft(null, true, [], now), name };
    draft.blocks = [[{ id: 'new', name: exercise, sets: [{ ...lift(), done: true, reps: '8' }] }]];
    const meta = initialGroups(draft);
    const finishes = () => finishRegular(saveRegularDraft({ workouts: new Map(), programs: new Map() },
      { version: 1, date, draft, exercises: updateResult(meta, meta[0].sets[0].id, 8) }), draft.id, false, now + 60000);
    if (supportsGroups(draft)) assert.equal(history(finishes().workouts).length, 1);
    else assert.throws(finishes);
    assert.equal(supportsGroups(draft), draft.name === '별빛' && exercise === '구름');
  }
  // Clearing the name to type another is not refused.
  assert.equal(supportsGroups({ ...openDraft(null, true, [], now), name: '' }), true);
});

test('explicit downgrade recovery matches an exact legacy archive or resumes separately without replacing it', () => {
  const draft = openDraft(null, true, [], now);
  draft.blocks = [[{ id: 'q', name: '종이달', sets: [{ ...lift(), done: true, reps: '8' }] }]];
  const meta = initialGroups(draft);
  const live: ProgramDraft = { version: 1, draft, date, exercises: updateResult(meta, meta[0].sets[0].id, 8.5) };
  const pair = saveRegularDraft({ workouts: new Map(), programs: initial() }, live);
  assert.throws(() => recoverRegular(pair, live));
  const old = finish(pair.workouts, draft, false, now + 60000);
  const exact = recoverRegular({ ...pair, workouts: old }, live);
  const [entry] = history(old);
  assert.equal(programDraft(exact.programs), null);
  assert.equal(extraFor(exact.programs, entry)?.blocks[0][0].sets[0].actualRpe, 8.5);
  const changed = saveEntry(old, { ...entry, name: '파란 종이달' }, entry);
  const separate = recoverRegular({ ...pair, workouts: changed }, live);
  assert.deepEqual(history(separate.workouts), history(changed));
  assert.notEqual(regularDraft(separate)?.draft.id, draft.id);
  assert.equal(regularDraft(separate)?.exercises[0].sets[0].actualRpe, 8.5);
  const plain = saveRegularDraft({ workouts: new Map(), programs: new Map() }, { ...live, exercises: meta });
  const basic = finishRegular(plain, draft.id, false, now + 60000);
  assert.deepEqual(history(basic.workouts), [entry]);
  assert.equal(extraFor(basic.programs, entry), undefined);
});

test('a recovered session can be archived while its template is unavailable without writing the progress page', () => {
  const live = start();
  const book = new Map(saveProgramDraft(initial(), live));
  book.delete(templateKey(template.id));
  const saved = finishProgram(book, live.draft.id, now + 1000, undefined, true);
  assert.equal(saved.get(indexKey), book.get(indexKey));
  assert.equal(programDraft(saved), null);
  assert.equal(createProgramHistorySelector()(saved)[0].id, live.draft.id);
});

test('a protected, malformed or future page cannot blank the tab or discard healthy history', () => {
  const valid = saveSession(initial(), log(start()));
  const inspect = createProgramView();
  const withBad = (key: string): ProgramBook => new Map(valid).set(key, { revision: 1, base: '{"version":2}' });
  for (const key of [indexKey, templateKey(template.id), programLiveKey, logKey(now, 2)]) {
    const view = inspect(withBad(key), undefined, date);
    assert.equal(view.protected, true);
    assert.equal(view.logs.length, 1);
    assert.equal(view.readable.has(key), false);
  }
  assert.equal(inspect(valid, new Set([indexKey]), date).active, undefined);
  assert.equal(inspect(valid, undefined, date).protected, false);
});

test('invalid group targets and non-warm-up skip flags are rejected by the durable format', () => {
  const live = start();
  const raw = encodeProgramDraft(live);
  for (const changes of [{ targetRpe: 1.25 }, { targetRir: 80 }, { amrap: true }, { rawLabel: 'q'.repeat(4097) }]) {
    const next = readProgramDraft(raw);
    Object.assign(next.exercises[0].groups[1], changes);
    assert.throws(() => encodeProgramDraft(next));
  }
  live.exercises[0].sets[1].skipped = true;
  assert.throws(() => encodeProgramDraft(live));
});
