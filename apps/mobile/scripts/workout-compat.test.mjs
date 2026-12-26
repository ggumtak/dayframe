// Run with node --test scripts/workout-compat.test.mjs in a full checkout.
// The normal mobile CI checkout is shallow and has neither historical tree.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { archive, exerciseInfo, exerciseLabel, mark, openDraft } from '../src/features/workout/model.ts';
import { perform } from '../src/features/workout/alternatives.ts';
import { previousByExercise } from '../src/features/workout/previous.ts';
import { logFromDraft, saveGroups, saveSession, extraFor, groupsFor } from '../src/features/workout/program/state.ts';
import { exportPrograms } from '../src/features/workout/program/backup.ts';
import { indexKey, logKey, maxKey, programLimits, readinessKey, templateKey } from '../../../packages/shared/workoutProgram.ts';
import { OPERATIONS } from '../../../packages/shared/operations.ts';
import { importProgram } from '../../../supabase/functions/api/workoutImport.ts';
import { programInput } from '../../../supabase/functions/api/workoutProgram.ts';
import { archive as workbook, makeParts, options, sheetBuilder } from './preview/workout-synthetic.ts';
import { parseWorkbook as currentWorkbook } from '../src/features/workout/program/import/workbook.ts';
import {
  exportWorkouts, finish, history, importWorkout, liveKey, liveOf, monthKey, routinesKey, saveEntry,
  saveLive, saveTip, tipsOf,
} from '../src/features/workout/state.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const release = '4f46faafcae528b15db4321c27908a52ca2f3084'; // v3.5.0
const beforePrograms = '820fb39eea3d13371888cdd4425c5e199b3e59ee'; // #114
const server = '43dd78c8f29558f2dbb2e089b1680e2d6036f2e8'; // main immediately before exercise writing
const old = 'apps/mobile/src/features/workout/';

// Resolve the original relative imports inside their own historical tree.
// No checkout, network, generated copies or substitutions in the validators.
async function fromGit(revision, path) {
  const base = 'git:' + revision + '/';
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith(base)) return { url: specifier, shortCircuit: true };
      if (!context.parentURL?.startsWith(base)) return next(specifier, context);
      if (!specifier.startsWith('.')) return next(specifier, { ...context, parentURL: import.meta.url });
      const file = new URL(specifier, 'file:///' + context.parentURL.slice(base.length));
      return { url: base + file.pathname.slice(1), shortCircuit: true };
    },
    load(url, context, next) {
      if (!url.startsWith(base)) return next(url, context);
      const source = execFileSync('git', ['show', revision + ':' + url.slice(base.length)], { cwd: root, encoding: 'utf8' });
      return { format: 'module-typescript', source, shortCircuit: true };
    },
  });
  try { return await import(base + path); } finally { hooks.deregister(); }
}

test('one import action preserves the installed workout operations and in-app commands', async () => {
  const before = await fromGit('551c722e', 'packages/shared/operations.ts');
  const workout = op => op.id.startsWith('workout.');
  const current = OPERATIONS.filter(workout);
  const commands = ({ id, ai, mcp }) => ({ id, ai, mcp });
  assert.deepEqual(current.filter(op => op.id !== 'workout.import_program').map(commands), before.OPERATIONS.filter(workout).map(commands));
  assert.ok('none' in current.find(op => op.id === 'workout.import_program').ai);
  const oldApi = await fromGit('551c722e', 'supabase/functions/api/workoutProgram.ts');
  const actions = input => input.options.map(option => option.shape.action.value);
  assert.deepEqual(actions(programInput).sort(), [...actions(oldApi.programInput), 'import'].sort());
});

const phone = path => fromGit('551c722e', old + 'program/' + path + '.ts');
test('workbook groups, continuation rows and unread notes match the installed phone', async () => {
  const { parseWorkbook } = await phone('import/workbook');
  const sheet = sheetBuilder();
  for (let week = 1; week <= 4; week++) {
    const c = 2 + 9 * (week - 1);
    sheet.put(1, c + 1, 'Exercise', 'Sets', 'Reps', 'RPE');
    for (const [i, reps] of ['1분', '8-12회', '8 each', '8/side'].entries()) {
      sheet.put(2 + 2 * i, c, 'W' + week + 'D' + (i + 1), 'Paper moon', 3, reps, '@7');
      sheet.put(3 + 2 * i, c + 2, week % 2 ? undefined : 3, week <= 2 ? '3x8 each' : '3x8/side', 'RIR 2');
    }
  }
  const bytes = workbook({ ...makeParts(), 'xl/worksheets/alpha.xml': sheet.xml() });
  assert.deepEqual(await currentWorkbook(bytes, options), await parseWorkbook(bytes, options));
});

function exchange(rows) {
  return {
    read: async keys => new Map([...rows].filter(([key]) => keys.includes(key))),
    keys: async () => new Set(rows.keys()),
    save: async (key, revision, payload) => {
      if ((rows.get(key)?.revision ?? 0) !== revision) return false;
      rows.set(key, { revision: revision + 1, payload });
      return true;
    },
    fail: message => assert.fail(message),
  };
}

test('the installed phone reads an unlisted MCP template, then syncs the switch, two offline additions and a finish', async () => {
  const { parseWorkbook } = await phone('import/workbook');
  const { checkQuota, programPages } = await phone('replica');
  const { materialiseDay } = await phone('live');
  const state = await phone('state');
  const { createProgramView } = await phone('view');
  const { checkedProgramBackup } = await phone('backup');
  const { template } = await parseWorkbook(workbook(makeParts()), options);
  const add = (book, id) => state.addProgram(book, { template: { ...template, id }, readiness: [], maxima: [] }, id, false);
  const base = ['p1', 'p2', 'p3', 'p4', 'p5'].reduce(add, new Map());
  const rows = new Map([...base].map(([key, page]) => [key, { revision: 1, payload: page.pending }]));
  const sync = book => programPages.receivePages(book, [...rows]
    .filter(([k, row]) => programPages.matches(k) && row.revision > (book.get(k)?.revision ?? 0))
    .map(([record_key, row]) => ({ record_key, ...row })), new Map());
  const offline = add(add(sync(new Map()), 'local1'), 'local2');
  const db = exchange(rows);
  const input = structuredClone(template), stored = structuredClone(template);
  Object.assign(input.days[0].items[0].groups[0], { rawReps: '8-12', restSeconds: 60, rawRest: '1분' });
  Object.assign(stored.days[0].items[0].groups[0], { rawReps: '8-12', restSeconds: 60 });
  const save = db.save;
  db.save = async (...args) => {
    await save(...args);
    throw Error('cut');
  };
  await assert.rejects(importProgram(1, { action: 'import', template: input, activate: true }, db), /cut/);
  const unlisted = sync(offline);
  checkQuota(unlisted);
  assert.deepEqual(state.programTemplate(unlisted, template.id), stored);
  assert.deepEqual(state.programIndex(unlisted), state.programIndex(offline));
  assert.equal(createProgramView()(unlisted, undefined, options.date).protected, false);
  assert.deepEqual(checkedProgramBackup(exportPrograms(unlisted)), exportPrograms(unlisted));
  db.save = save;
  const saved = await importProgram(1, { action: 'import', template: input, activate: true }, db);
  assert.equal(saved.previousActiveId, null);
  const merged = sync(unlisted);
  checkQuota(merged);
  const index = state.programIndex(merged);
  assert.equal(index.programs.length, 8);
  assert.equal(index.activeId, template.id);
  for (const { id } of index.programs) assert.deepEqual(state.programTemplate(merged, id), id === stored.id ? stored : { ...template, id });
  const cursor = index.progress.find(p => p.id === template.id);
  const origin = { id: template.id, day: cursor.next, expectedCursorId: cursor.cursorId };
  const live = materialiseDay(stored.days[0], origin, options.date, [], options.importedAt);
  live.draft.blocks[0][0].sets[0].done = true;
  const running = state.saveProgramDraft(merged, live);
  const finished = state.finishProgram(running, live.draft.id, options.importedAt + 100);
  assert.equal(state.programIndex(finished).progress.find(p => p.id === template.id).next.day, 2);
  checkQuota(finished);
});

for (const racing of [2, 5]) test('two offline phones with eight plans each fit after ' + racing + ' racing imports', async t => {
  const { programLimits: installed } = await fromGit('551c722e', 'packages/shared/workoutProgram.ts');
  const { parseWorkbook } = await phone('import/workbook');
  const { addProgram, programIndex, programTemplate } = await phone('state');
  const { checkQuota, programPages } = await phone('replica');
  const { importPrograms } = await phone('backup');
  const { createProgramView } = await phone('view');
  const { template } = await parseWorkbook(workbook(makeParts()), options);
  const previous = installed.templates;
  t.after(() => { installed.templates = previous; });
  const local = (book, i) => addProgram(book, { template: { ...template, id: 'local-' + i }, readiness: [], maxima: [] }, 'c' + i);
  let left = new Map(), right = new Map();
  for (let i = 0; i < 8; i++) {
    left = local(left, i);
    right = local(right, i + 8);
  }
  installed.templates = programLimits.templates;
  const offline = importPrograms(right, exportPrograms(left));
  const rows = new Map();
  const db = exchange(rows);
  const add = (revision, i) => importProgram(revision, { action: 'import', template: { ...template, id: 'server-' + i } }, db);
  for (let i = 0; i < 19; i++) await add(i, i);
  const ids = Array.from({ length: racing }, (_, i) => 19 + i);
  const replies = await Promise.allSettled(ids.map(i => add(19, i)));
  assert.equal(replies.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(rows.size, 19 + racing + 1);
  await assert.rejects(add(20, 'extra'), /below 20/);
  for (const i of ids) await add(rows.get(indexKey).revision, i);
  const merged = programPages.receivePages(offline, [...rows].map(([record_key, row]) => ({ record_key, ...row })), new Map());
  checkQuota(merged);
  const restored = importPrograms(new Map(), exportPrograms(merged));
  assert.equal(programIndex(restored).progress.length, 16 + 19 + racing);
  assert.ok(programIndex(restored).programs.length <= 40);
  assert.equal(programTemplate(restored, 'server-' + ids.at(-1)).name, template.name);
  assert.equal(createProgramView()(restored, undefined, options.date).active.template.id, 'local-15');
  if (racing === 5) assert.throws(() => local(restored, 16), /limit/);
});

test('v3.5.0 and #114 read all v1 pages alongside groups and RPE, without seeing the new namespace', async () => {
  const start = Date.UTC(2026, 2, 5), end = start + 45000;
  const plan = { id: 'p', name: '종이별', start: 0, end: 0, blocks: [[['별 접기', [['1', '5', 30, false]]]]] };
  const draft = openDraft(plan, true, [], start);
  const ex = draft.blocks[0][0];
  ex.sets[0].done = true;
  ex.memo = '가볍게';
  const groups = [{ id: 't', kind: 'top', sets: 1, reps: 5, targetRpe: 6.5 }];
  const extra = logFromDraft({ version: 1, draft, date: '2026-03-05', exercises: [
    { id: ex.id, groups, sets: [{ id: ex.sets[0].id, groupId: 't', actualRpe: 7.5 }] },
  ] }, end);
  const programs = saveSession(saveGroups(new Map(), { id: plan.id, basis: plan, slots: [{ block: 0, exercise: 0, groups }] }), extra);
  const active = saveLive(saveEntry(new Map(), plan), draft);
  const saved = finish(active, draft, false, end);
  const keys = [...Object.keys(exportPrograms(programs)), indexKey, templateKey('example'), maxKey,
    readinessKey('2026-03-05'), logKey(start)];
  for (const rev of [release, beforePrograms]) {
    const legacy = await fromGit(rev, old + 'state.ts');
    for (const key of keys) assert.equal(legacy.workoutPages.matches(key), false);
    for (const book of [active, saved]) for (const [key, row] of book) {
      const page = JSON.parse(JSON.stringify(row.pending));
      assert.deepEqual(legacy.workoutPages.readPage(key, page), page);
    }
    let rolledBack = new Map();
    for (const [key, raw] of Object.entries(exportWorkouts(saved))) rolledBack = legacy.importWorkout(rolledBack, key, raw);
    const [original] = legacy.history(rolledBack);
    assert.deepEqual(original, extra.basis);
    assert.deepEqual(extraFor(programs, original), extra);
    assert.ok(groupsFor(programs, legacy.routines(rolledBack)[0]));
    const changed = structuredClone(original);
    changed.blocks[0][0][1][0][0] = '3';
    const edited = legacy.saveEntry(rolledBack, changed, original);
    assert.equal(extraFor(programs, legacy.history(edited)[0]), undefined);
    assert.equal(extraFor(programs, original).blocks[0][0].sets[0].actualRpe, 7.5);
  }
});

test('split names and checked sets are ordinary v1 exercises even to a rolled-back client', async () => {
  const validator = await fromGit(server, 'packages/shared/workout.ts');
  const legacy = await fromGit(release, old + 'state.ts');
  const start = Date.UTC(2026, 2, 9);
  const plan = { id: 'sky', name: '새벽빛', start: 0, end: 0, blocks: [
    [[exerciseLabel('별 접기', '대체: 빛 모으기'), [['3', '4', 45, false], ['5', '8', 60, false]]]],
  ] };
  const d = openDraft(plan, true, [], start);
  const [a, b] = d.blocks[0][0].sets;
  d.blocks[0][0].memo = '두 번째 별은 붉었다.';
  const checked = mark(d, b.id, start + 1);
  const split = perform(checked, checked.blocks[0][0], '빛 모으기', previousByExercise([]));
  const book = saveLive(saveEntry(new Map(), plan), split);
  const active = JSON.parse(JSON.stringify(book.get(liveKey).pending));
  assert.deepEqual(validator.readWorkoutPage(liveKey, active), active);
  assert.deepEqual(legacy.workoutPages.readPage(liveKey, active), active);
  const rolledBack = legacy.saveLive(book, legacy.liveOf(book), d.id);
  const resumed = liveOf(rolledBack);
  assert.deepEqual(resumed, split);
  assert.equal(resumed.blocks[0][1].sets[0].id, a.id);
  const saved = finish(rolledBack, resumed, true, start + 1000);
  const exported = exportWorkouts(saved);
  const key = monthKey(start);
  const row = validator.readWorkout(key, JSON.parse(exported[key])).rows[0];
  assert.equal(exerciseInfo(row.blocks[0][0][0]).name, '별 접기');
  assert.deepEqual(row.blocks[0][0][1], [['5', '8', 60, true]]);
  assert.equal(exerciseInfo(row.blocks[1][0][0]).name, '빛 모으기');
  assert.deepEqual(row.blocks[1][0][1], [['', '', 45, false]]);
  assert.deepEqual(legacy.history(legacy.importWorkout(new Map(), key, exported[key])), [row]);
  assert.deepEqual(legacy.routines(saved), [plan]);
});

test('current server and v3.5.0 read, edit, re-save and transfer all workout writing', async () => {
  const validator = await fromGit(server, 'packages/shared/workout.ts');
  const legacy = await fromGit(release, old + 'state.ts');
  const model = await fromGit(release, old + 'model.ts');
  const name = '무지갯빛 세기', note = '세 번째 색\n대체: 은별 세기';
  const memo = '남색에서 반짝였어요'.padEnd(198, '빛') + '🌙';
  const tip = '하늘빛'.repeat(166) + '🌙';
  assert.equal(memo.length, 200);
  assert.equal(tip.length, 500);
  const start = Date.UTC(2026, 0, 12);
  const plan = { id: 'a', name: '색종이', start: 0, end: 0, blocks: [[[exerciseLabel(name, note), [['5', '4', 45, false]]]]] };
  const second = { ...plan, id: 'b', name: '연필' };
  let book = saveTip(saveEntry(saveEntry(new Map(), plan), second), name, tip);
  const d = openDraft(plan, true, [], start);
  d.blocks[0][0].memo = memo;
  book = saveLive(book, d);
  const wire = value => JSON.parse(JSON.stringify(value));
  const active = wire(book.get(liveKey).pending);
  assert.deepEqual(validator.readWorkoutPage(liveKey, active), active);
  assert.deepEqual(legacy.workoutPages.readPage(liveKey, active), active);
  const oldLive = legacy.liveOf(book);
  assert.equal(oldLive.blocks[0][0].name, exerciseLabel(name, note, memo));
  assert.deepEqual(liveOf(legacy.saveLive(book, wire(oldLive), d.id)), d);
  const legacyFinish = legacy.finish(book, oldLive, false, start + 60000);
  assert.deepEqual(exerciseInfo(history(legacyFinish)[0].blocks[0][0][0]), { name, note, memo });
  assert.equal(tipsOf(legacyFinish).get('무지갯빛세기')[0].text, tip);
  const ended = finish(book, d, true, start + 60000);
  const exported = exportWorkouts(ended);
  let oldBook = new Map();
  for (const [key, raw] of Object.entries(exported)) {
    assert.deepEqual(validator.readWorkout(key, JSON.parse(raw)), JSON.parse(raw));
    oldBook = legacy.importWorkout(oldBook, key, raw);
  }
  assert.deepEqual(legacy.exportWorkouts(oldBook), exported);
  assert.deepEqual(legacy.routines(oldBook), [plan, second]);
  assert.deepEqual(legacy.otherOrders(oldBook), []);
  const [log] = legacy.history(oldBook);
  const edited = model.openDraft(log, false, []);
  edited.blocks[0][0].sets[0].kg = '7';
  oldBook = legacy.saveEntry(oldBook, model.archive(edited, false, log.end), log);
  oldBook = legacy.orderRoutines(oldBook, [second, plan]);
  let restored = new Map();
  for (const [key, raw] of Object.entries(legacy.exportWorkouts(oldBook))) restored = importWorkout(restored, key, raw);
  assert.equal(tipsOf(restored).get('무지갯빛세기')[0].text, tip);
  assert.deepEqual(exerciseInfo(history(restored)[0].blocks[0][0][0]), { name, note, memo });
  assert.equal(history(restored)[0].blocks[0][0][1][0][0], '7');
  assert.equal(archive(openDraft(plan, true, [], start), true, 0).blocks[0][0][0], plan.blocks[0][0][0]);
  for (const key of [routinesKey, monthKey(start)]) {
    const extra = { ...JSON.parse(exported[key]), tips: [] };
    assert.throws(() => legacy.readWorkout(key, extra));
    assert.throws(() => validator.readWorkout(key, extra));
  }
  const extraSlot = wire(history(ended)[0]);
  extraSlot.blocks[0][0].push(memo);
  const month = monthKey(start);
  const extra = { version: 1, rows: [extraSlot] };
  assert.throws(() => legacy.readWorkout(month, extra));
  assert.throws(() => validator.readWorkout(month, extra));
});
