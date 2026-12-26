import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lift, openDraft } from '../../../../../../packages/shared/workout.ts';
import {
  bytesOf, type DayRef, encodeProgramPage, groupsKey, indexKey, logKey, maxKey, type ProgramDraft, programLimits, type ProgramTemplate,
  readinessKey, type SetGroup, templateKey,
} from '../../../../../../packages/shared/workoutProgram.ts';
import { activateProgram, firstDay, jumpTo } from '../../../../../../packages/shared/workoutProgress.ts';
import { importProgram } from '../../../../../../supabase/functions/api/workoutImport.ts';
import { mergeDevice, sanitizeDevice } from '../../backup/device.ts';
import { buildBackup, isDeviceStoreKey } from '../../backup/format.ts';
import { decodeBackup, encodeBackup } from '../../backup/streamFormat.ts';
import { recordKeys } from '../../sync/records.ts';
import { exportPrograms, importPrograms } from './backup.ts';
import { canSendProgramPage, checkQuota, pageOf, type ProgramBook, programLiveKey, programPages } from './replica.ts';
import { createProgramView } from './view.ts';
import {
  addProgram, createProgramHistorySelector, extraFor, finishProgram, groupsFor, logFromDraft, maximaOf, programDraft,
  programIndex, programTemplate, readinessOf, saveGroups, saveIndex, saveMax, saveProgramDraft, saveReadiness, saveSession,
} from './state.ts';

const date = '2026-01-01', start = Date.parse(date);
const group: SetGroup = { id: 'g', kind: 'warmup', reps: { seconds: 10 }, targetRpe: null, sets: 1 };
function data(id = 'orb') {
  const template: ProgramTemplate = {
    version: 1, id, importedAt: start, name: '달의 궤도',
    days: Array.from({ length: 48 }, (_, i) => ({
      ...{ block: Math.floor(i / 16) + 1, week: Math.floor(i / 4) % 4 + 1, day: i % 4 + 1 } as DayRef, optional: false,
      items: [{ id: 'plan' + i, type: 'exercise', name: '은하 고리', groups: [group] }],
    })),
  };
  return { template, readiness: [{ id: 'r-' + id, date, sleep: 4 as const }], maxima: [{ id: 'm-' + id, date, benchKg: 10 }] };
}
function live(): ProgramDraft {
  const draft = openDraft(null, true, [], start), set = lift();
  set.kg = '2.25';
  set.done = true;
  draft.blocks = [[{ id: 'a', name: '은하 고리', memo: '느리게', sets: [set] }]];
  draft.rest = { start, end: start + 90000, from: set.id };
  return {
    version: 1, draft, date, program: { id: 'orb', day: firstDay(), expectedCursorId: 'p' }, readinessId: 'r-orb',
    exercises: [{ id: 'a', plannedExerciseId: 'plan0', groups: [group],
      sets: [{ id: set.id, groupId: 'g', actualSeconds: 12, actualRpe: 5.5 }] }],
  };
}

test('account import is atomic and bounded, with independent active program and progress', () => {
  let book = addProgram(new Map(), data(), 'p');
  const index = programIndex(book);
  assert.equal(index.activeId, 'orb');
  assert.equal(readinessOf(book, date)[0].sleep, 4);
  assert.equal(maximaOf(book)[0].benchKg, 10);
  assert.throws(() => addProgram(book, data(), 'p'));
  const bad = data('bad');
  bad.maxima[0].benchKg = -10;
  assert.throws(() => addProgram(book, bad, 'b'));
  assert.equal(book.has(templateKey('bad')), false);
  for (let i = 1; i < 8; i++) book = addProgram(book, data('alt' + i), 'cursor' + i, false);
  assert.throws(() => addProgram(book, data('full'), 'f'), /limit/);
  const unlisted = new Map(book);
  unlisted.delete(indexKey);
  assert.throws(() => addProgram(unlisted, data('full'), 'f'), /limit/);
  assert.throws(() => addProgram(new Map([[indexKey, book.get(indexKey)!]]), data('full'), 'f'), /limit/);
  assert.equal(programIndex(book).programs.length, programLimits.added);
  assert.equal(book.has(templateKey('full')), false);
  assert.equal(programIndex(book).activeId, 'orb');
  assert.throws(() => saveIndex(book, index, index), /changed/);
});

test('a 40-program library merges, streams, restores and opens the final card within both page and account limits', async t => {
  assert.equal(programLimits.templates, 40);
  function library(from: number, to: number): ProgramBook {
    if (to - from > 8) return importPrograms(library(from, from + 8), exportPrograms(library(from + 8, to)));
    let book: ProgramBook = new Map();
    for (let i = from; i < to; i++) {
      const plan = data(String(i).padStart(64, 'p'));
      plan.template.name = '별'.repeat(programLimits.name);
      book = addProgram(book, plan, String(i).padStart(36, 'c'));
    }
    return book;
  }
  const local = library(0, 20), remote = exportPrograms(library(20, 40));
  const merged = programPages.receivePages(local, Object.entries(remote).map(([record_key, payload]) =>
    ({ record_key, revision: 1, payload })), new Map());
  checkQuota(merged);
  const index = programIndex(merged);
  assert.deepEqual(index, programIndex(importPrograms(library(20, 40), exportPrograms(local))));
  assert.equal(index.programs.length, 40);
  assert.equal(index.progress.length, 40);
  const progress = index.progress.map(p => ({ ...p, fromCursorId: p.cursorId, lastSessionId: p.cursorId }));
  const full = encodeProgramPage(indexKey, { ...index, progress, otherActiveIds: [null, ...index.programs.slice(0, 39).map(p => p.id)],
    otherProgress: Array.from({ length: 100 }, (_, i) => ({ ...progress[i % 40], cursorId: String(i).padStart(36, 'a') })) });
  assert.ok(bytesOf(full) <= programLimits.pageBytes);
  const cursor = '별'.repeat(512);
  const longest = encodeProgramPage(indexKey, { ...index,
    programs: index.programs.map(p => ({ ...p, name: '\u0001'.repeat(programLimits.name) })),
    progress: progress.map(p => ({ ...p, cursorId: cursor, fromCursorId: cursor, lastSessionId: cursor })) });
  assert.ok(bytesOf(longest) <= programLimits.pageBytes);
  const file = exportPrograms(merged);
  t.diagnostic('Index with conflict alternatives: ' + bytesOf(full) + ' bytes. Account: ' +
    Object.values(file).reduce((n, s) => n + bytesOf(s), 0) + ' bytes.');
  const backup = buildBackup({
    profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
    habits: [], habit_logs: [], focus_sessions: [],
  }, file, { version: 'synthetic', update: '' }, new Date(start), { owner: 'fiction', bucket: [], deletedIds: [], partial: true });
  const stream = encodeBackup(backup);
  const decoded = await decodeBackup(async () => stream.next().value ?? new Uint8Array());
  const restored = importPrograms(new Map(), decoded.device);
  assert.deepEqual(exportPrograms(restored), file);
  const last = index.programs.at(-1)!.id;
  const selected = saveIndex(restored, index, { ...index, activeId: last, otherActiveIds: [] });
  const view = createProgramView()(selected, undefined, date);
  assert.equal(view.protected, false);
  assert.equal(view.index.programs.length, 40);
  assert.equal(view.active?.template.id, last);
  assert.equal(view.active?.progress.next?.day, 1);
  assert.throws(() => addProgram(restored, data('extra'), 'extra'), /limit/);
  assert.throws(() => importPrograms(restored, exportPrograms(library(40, 41))), /limit/);
  assert.deepEqual(exportPrograms(restored), file);
});

test('recover the exact draft, then save results and clear only the expected draft', () => {
  const select = createProgramHistorySelector(), session = live();
  const initial = addProgram(new Map(), data(), 'p');
  const active = saveProgramDraft(initial, session);
  assert.deepEqual(programDraft(active), session);
  assert.equal(select(initial), select(active));
  assert.throws(() => saveProgramDraft(active, live(), session.draft.id));
  assert.throws(() => finishProgram(active, 'wrong', start + 200));
  const saved = finishProgram(active, session.draft.id, start + 200);
  assert.equal(programDraft(saved), null);
  assert.equal(programIndex(saved).progress[0].next?.day, 2);
  const [log] = select(saved);
  assert.deepEqual(log, logFromDraft(session, start + 200));
  assert.deepEqual(log.blocks[0][0].sets[0], {
    ...session.exercises[0].sets[0], kg: '2.25', reps: '', restSeconds: 90, done: true,
  });
  assert.equal(log.blocks[0][0].memo, '느리게');
  assert.throws(() => saveProgramDraft(saved, session, session.draft.id));
  const jump = jumpTo(programIndex(active), programTemplate(active, 'orb'), { block: 2, week: 4, day: 2 }, 'p', 'new');
  const later = finishProgram(saveIndex(active, programIndex(active), jump), session.draft.id, start + 200);
  assert.deepEqual(programIndex(later), jump);
  assert.deepEqual(select(later), [log]);
});

test('seeded phone edits and cuts before and after every import step leave all plans, progress and records recoverable', async () => {
  let seed = 76381;
  function pick(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * n);
  }
  const plan = (id: string) => {
    const { template } = structuredClone(data(id));
    for (const day of template.days) {
      const ex = day.items[0];
      if (ex.type === 'exercise') ex.groups[0].kind = 'work';
    }
    return template;
  };
  for (let round = 0; round < 4; round++) {
    const rows = new Map<string, { revision: number; payload: string }>();
    const phone = () => programPages.receivePages(new Map(), [...rows].map(([record_key, row]) => ({ record_key, ...row })), new Map());
    const index = () => programIndex(phone());
    const revision = () => rows.get(indexKey)?.revision ?? 0;
    const publish = (book: ProgramBook) => {
      for (const [key, payload] of Object.entries(exportPrograms(book))) {
        if (payload !== rows.get(key)?.payload) rows.set(key, { revision: (rows.get(key)?.revision ?? 0) + 1, payload });
      }
    };
    publish(addProgram(new Map(), data(), 'p'));
    // Interrupt on either side of read, keys, template insert and index update.
    const cuts = Array.from({ length: 8 }, (_, i) => i);
    let step = 0, cut = -1;
    function interrupt() {
      if (step++ === cut) throw Error('cut');
    }
    const db = {
      read: async (keys: string[]) => {
        interrupt();
        const snapshot = new Map([...rows].filter(([key]) => keys.includes(key)));
        interrupt();
        return snapshot;
      },
      keys: async () => { interrupt(); const keys = new Set(rows.keys()); interrupt(); return keys; },
      save: async (key: string, rev: number, payload: string) => {
        interrupt();
        assert.ok(programPages.matches(key));
        if (rev !== (rows.get(key)?.revision ?? 0)) return false;
        rows.set(key, { revision: rev + 1, payload });
        interrupt();
        return true;
      },
      fail: (message: string): never => assert.fail(message),
    };
    const attempt = async (template: ProgramTemplate, activate: boolean, at = -1) => {
      const before = index(), records = new Map(rows);
      cut = at;
      step = 0;
      const request = importProgram(revision(), { action: 'import', template, activate }, db);
      if (cut < 0) await request;
      else await assert.rejects(request, /cut/);
      const book = phone(), after = programIndex(book);
      checkQuota(book);
      assert.equal(createProgramView()(book, undefined, date).protected, false);
      for (const [key, record] of records) if (key !== indexKey) assert.deepEqual(rows.get(key), record);
      assert.deepEqual(after.progress.slice(0, before.progress.length), before.progress);
      assert.deepEqual(after.programs.slice(0, before.programs.length), before.programs);
      if (cut >= 5 || cut < 0) assert.deepEqual(programTemplate(book, template.id), template);
      const added = after.programs.length > before.programs.length;
      assert.equal(after.activeId, added && activate ? template.id : before.activeId);
      if (cut < 0) assert.equal(after.programs.filter(c => c.id === template.id).length, 1);
    };
    while (cuts.length) {
      const n = cuts.splice(pick(cuts.length), 1)[0];
      const interrupted = plan('cut-' + n), activate = !!pick(2);
      await attempt(interrupted, activate, n);
      const book = phone(), current = programIndex(book);
      const cursor = current.progress[pick(current.progress.length)];
      switch ((n + round) % 4) {
        case 0: {
          const id = 'local-' + n;
          const offline = addProgram(new Map(), data(id), id);
          const merged = importPrograms(book, exportPrograms(offline)), index = programIndex(merged);
          publish(saveIndex(merged, index, activateProgram(index, pick(2) ? id : current.activeId)));
          break;
        }
        case 1: publish(saveIndex(book, current, activateProgram(current, pick(2) ? cursor.id : null))); break;
        case 2: publish(saveIndex(book, current, jumpTo(current, programTemplate(book, cursor.id),
          { ...firstDay(), day: 3 }, cursor.cursorId, 'jump-' + n))); break;
        case 3: {
          const draft = live();
          draft.draft.id = 'log-' + n;
          draft.program = { id: cursor.id, expectedCursorId: cursor.cursorId, day: cursor.next! };
          publish(finishProgram(saveProgramDraft(book, draft), draft.draft.id, start + n + 1));
        }
      }
      await attempt(plan('other-' + n), !!pick(2));
      await attempt(interrupted, activate);
      await attempt(interrupted, activate);
    }
    assert.equal(index().programs.length, 19);
    assert.equal(createProgramHistorySelector()(phone()).length, 2);
    const backup = exportPrograms(phone());
    assert.deepEqual(exportPrograms(importPrograms(new Map(), backup)), backup);
  }
});

test('manual backup streams templates, progress, sets, max, readiness, ordinary annotations and draft', async () => {
  const session = live();
  let book = finishProgram(saveProgramDraft(addProgram(new Map(), data(), 'p'), session), session.draft.id, start + 300);
  const other = live();
  delete other.program;
  const extra = logFromDraft(other, start + 100);
  assert.ok('basis' in extra);
  const basis = { ...extra.basis, start: 0, end: 0, id: 'routine' };
  book = saveGroups(saveSession(book, extra), { id: basis.id, basis, slots: [{ block: 0, exercise: 0, groups: [group] }] });
  const inProgress = live();
  book = saveProgramDraft(book, inProgress);
  const file = exportPrograms(book);
  for (const key of [indexKey, templateKey('orb'), logKey(start), logKey(start, 0, true), groupsKey, readinessKey(date), maxKey]) {
    assert.ok(file[key]);
    assert.ok(!isDeviceStoreKey(key) && !recordKeys.includes(key));
  }
  assert.ok(!file[programLiveKey]);
  assert.deepEqual(sanitizeDevice(file), file);
  const backup = buildBackup({
    profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [],
    habits: [], habit_logs: [], focus_sessions: [],
  }, file, { version: 'synthetic', update: '' }, new Date(start), { owner: 'fiction', bucket: [], deletedIds: [], partial: true });
  const stream = encodeBackup(backup);
  const result = await decodeBackup(async () => stream.next().value ?? new Uint8Array());
  assert.deepEqual(result.device, file);
  const restored = importPrograms(new Map(), result.device);
  assert.deepEqual(exportPrograms(restored), file);
  assert.deepEqual(programDraft(restored), inProgress);
  assert.deepEqual(extraFor(restored, extra.basis), extra);
  assert.ok(groupsFor(restored, basis));
  assert.deepEqual(groupsFor(restored, { ...basis, name: '변경' })?.slots, [{ block: 0, exercise: 0, groups: [group] }]);
  assert.equal(groupsFor(restored, { ...basis, id: 'other' }), undefined);
  assert.equal(importPrograms(restored, file), restored);
  assert.deepEqual(mergeDevice(file, file), {});
  const again = finishProgram(restored, inProgress.draft.id, start + 500);
  assert.equal(programDraft(importPrograms(again, file)), null);
  assert.throws(() => sanitizeDevice({ ...file, [maxKey]: '{"version":2}' }));
  assert.throws(() => sanitizeDevice({ ...file, [indexKey]: 'invalid' }));
});

test('restore fills missing records, preserves tombstones, edited rows and newer drafts, and remains idempotent', () => {
  const original = addProgram(new Map(), data(), 'p');
  const m = maximaOf(original)[0], r = readinessOf(original, date)[0];
  const local = live(), backup = exportPrograms(saveProgramDraft(original, live()));
  const current = saveProgramDraft(saveMax(saveReadiness(original, null, r), { ...m, benchKg: 22 }, m), local);
  const next = importPrograms(current, backup);
  assert.deepEqual(programDraft(next), local);
  assert.equal(maximaOf(next)[0].benchKg, 22);
  assert.deepEqual(readinessOf(next, date), []);
  const weights = pageOf(next, maxKey), readiness = pageOf(next, readinessKey(date));
  assert.ok(weights && 'rows' in weights && readiness && 'rows' in readiness);
  assert.deepEqual(weights.conflicts, [m]);
  assert.deepEqual(readiness.conflicts, [r]);
  assert.deepEqual(mergeDevice(exportPrograms(next), backup), {});
  assert.deepEqual(mergeDevice({}, backup), backup);
  assert.throws(() => saveMax(current, m, m), /changed/);
});

test('opaque remote values stay lazy, protected conflicts keep their exact parent, and future formats cannot be overwritten', () => {
  const bad = '{"version":2,"rows":[]}';
  const key = readinessKey(date);
  const row = { record_key: key, revision: 1, payload: bad };
  const book = programPages.receivePages(new Map(), [row], new Map());
  assert.equal(book.get(key)?.base, bad);
  assert.throws(() => readinessOf(book, date));
  assert.throws(() => saveReadiness(book, data().readiness[0]));
  const changed = saveReadiness(new Map(), data().readiness[0]);
  const blocked = new Set<string>();
  const merged = programPages.receivePages(changed, [row], new Map(), blocked);
  assert.deepEqual(merged.get(key), changed.get(key));
  assert.ok(blocked.has(key));
  const added = addProgram(new Map(), data(), 'p');
  assert.equal(canSendProgramPage(indexKey, added), false);
  assert.equal(canSendProgramPage(templateKey('orb'), added), true);
  assert.equal(canSendProgramPage(programLiveKey, added), false);
});

test('a cold exchange reads only envelopes, even on an import retry or an immutable ID collision', async () => {
  const prefix = programPages.prefixFor('local');
  const disk = new Map<string, string>();
  const payloads = new Set<string>();
  const put = (key: string, payload: unknown, pending = false) => {
    const raw = JSON.stringify(payload);
    payloads.add(raw);
    disk.set(prefix + key, JSON.stringify({ version: 1, ...(pending ? { revision: 0, pending: raw } : { revision: 1, base: raw }) }));
  };
  let book: ProgramBook = new Map();
  for (const id of ['one', 'two', 'three', 'four']) {
    book = addProgram(book, data(id), id);
    put(templateKey(id), data(id).template, id === 'four');
  }
  put(indexKey, programIndex(book));
  const months = new Map<string, unknown[]>();
  for (let week = 0; week < 12; week++) {
    const draft = live();
    draft.draft.start = start + week * 7 * 86400000;
    const key = logKey(draft.draft.start);
    months.set(key, [...months.get(key) ?? [], logFromDraft(draft, draft.draft.start + 1000)]);
  }
  for (const [key, rows] of months) put(key, { version: 1, rows });
  let reads = 0, parses = 0;
  const parse = JSON.parse;
  JSON.parse = (value, reviver) => {
    if (payloads.has(value)) parses++;
    return parse(value, reviver);
  };
  try {
    const loaded = await programPages.loadBook('local', {
      getAllKeys: async () => [...disk.keys()],
      multiGet: async () => { reads++; return [...disk]; },
    } as unknown as Parameters<typeof programPages.loadBook>[1]);
    assert.equal(loaded.size, 8);
    assert.equal(reads, 1);
    assert.ok(canSendProgramPage(templateKey('four'), loaded));
    const blocked = new Set<string>();
    const after = programPages.receivePages(loaded, ['one', 'four'].map(id => ({
      record_key: templateKey(id), revision: 2, payload: JSON.stringify({ ...data(id).template, name: '달빛' }),
    })), new Map(), blocked);
    assert.equal(blocked.size, 2);
    assert.equal(parses, 0);
    programTemplate(after, 'four');
    programTemplate(after, 'four');
    assert.equal(parses, 1);
  } finally { JSON.parse = parse; }
});

test('account and page caps count UTF-8 bytes and a reused template key cannot replace history', () => {
  const page = { revision: 1, base: '가'.repeat(Math.floor(programLimits.pageBytes / 3)) };
  const big = new Map(Array.from({ length: 64 }, (_, n) => [logKey(start, n), page]));
  checkQuota(big);
  big.set(logKey(start, 64), page);
  assert.throws(() => checkQuota(big), /limit/);
  assert.throws(() => checkQuota(new Map([[maxKey, { revision: 1, base: page.base + '가' }]])), /limit/);
  const key = templateKey('orb');
  const initial = { record_key: key, revision: 1, payload: JSON.stringify(data().template) };
  const book = programPages.receivePages(new Map(), [initial], new Map());
  const changed = { ...initial, revision: 2, payload: JSON.stringify({ ...data().template, name: '종이비행기' }) };
  const blocked = new Set<string>();
  const next = programPages.receivePages(book, [changed], new Map(), blocked);
  assert.ok(blocked.has(key));
  assert.equal(next.get(key), book.get(key));
});

test('same-month logs roll onto a new page with headroom and older entries still update in place', () => {
  const example = logFromDraft(live(), start + 100);
  const ex = example.blocks[0][0];
  const big = { ...example, blocks: [[{ ...ex, sets: Array.from({ length: 90 }, (_, i) =>
    ({ ...ex.sets[0], id: 'set-' + i })) }]] };
  let book: ProgramBook = new Map();
  for (let i = 0; i < 20; i++) book = saveSession(book, { ...big, id: 's' + i });
  const select = createProgramHistorySelector();
  assert.ok(book.has(logKey(start, 1)));
  const list = select(book);
  assert.equal(list.length, 20);
  const edited = { ...list[0], end: start + 200 };
  const next = saveSession(book, edited, list[0]);
  assert.deepEqual(select(next)[0], edited);
  assert.throws(() => saveSession(next, null, list[0]), /changed/);
  assert.equal(select(saveSession(next, null, edited)).length, 19);
});
