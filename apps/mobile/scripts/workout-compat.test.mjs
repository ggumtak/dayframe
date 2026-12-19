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
import {
  exportWorkouts, finish, history, importWorkout, liveKey, liveOf, monthKey, routinesKey, saveEntry,
  saveLive, saveTip, tipsOf,
} from '../src/features/workout/state.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const release = '4f46faafcae528b15db4321c27908a52ca2f3084'; // v3.5.0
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
