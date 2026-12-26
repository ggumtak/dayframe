import assert from 'node:assert/strict';
import test from 'node:test';
import { archive, isWorkoutKey, lift, openDraft, readWorkoutPage, liveKey } from '../packages/shared/workout.ts';
import { editExercise } from '../packages/shared/workoutActions.ts';
import {
  bytesOf, type DayRef, dayKey, encodeProgramDraft, encodeProgramPage, groupsKey, indexKey, isProgramKey, logKey, maxKey,
  type ProgramDay, type ProgramDraft, ProgramError, type ProgramIndex, programLimits, type ProgramPage, type ProgramRows, type ProgramTemplate,
  type Readiness, readinessKey, readProgramDraft, readProgramPage, type SessionLog, type SetGroup, templateKey, validRpe,
} from '../packages/shared/workoutProgram.ts';
import { mergeProgramPages, resolveRow } from '../packages/shared/workoutProgramMerge.ts';
import { activateProgram, afterFinish, emptyIndex, firstDay, jumpTo, nextDay, registerProgram } from '../packages/shared/workoutProgress.ts';
import { importProgram } from '../supabase/functions/api/workoutImport.ts';
import type { ImportInput } from '../supabase/functions/api/workoutProgram.ts';

const start = Date.UTC(2026, 3, 2), date = '2026-04-02';
const group: SetGroup = { id: 'g', kind: 'top', sets: 1, reps: { min: 3, max: 6 }, targetRpe: 7.5 };
function makeTemplate(id = 'x'): ProgramTemplate {
  const days: ProgramDay[] = [];
  for (let block = 1; block <= 3; ++block) for (let week = 1; week <= 4; ++week) for (let day = 1; day <= 6; ++day) {
    const ref = { block, week, day } as DayRef;
    days.push({ ...ref, optional: day > 4, items: [
      { type: 'exercise', id: dayKey(ref), name: 'Moon spool', groups: [group] },
    ] });
  }
  return { version: 1, id, name: 'Orbit', importedAt: start, days: days.reverse() };
}
const template = makeTemplate(), initial = registerProgram(emptyIndex(), template, 'initial');
const log: SessionLog = {
  id: 's', start, end: start + 123, name: 'Orbit', date,
  program: { id: template.id, day: firstDay(), expectedCursorId: 'initial' },
  blocks: [[{ name: 'Moon spool', id: 'm', groups: [group], sets: [
    { id: 'set', groupId: 'g', kg: '1.25', reps: '4', actualRpe: 8.5, restSeconds: 80, done: true },
  ] }]],
};
const rows = <T extends SessionLog|Readiness>(...values: T[]): ProgramRows<T> => ({ version: 1, rows: values });

// Each request sees a snapshot, the exchange compares revisions per key.
function transfers() {
  const records = new Map<string, { revision: number; payload: string }>();
  const db = {
    read: async (keys: string[]) => new Map([...records].filter(([key]) => keys.includes(key))),
    keys: async () => new Set([...records.keys()].filter(isProgramKey)),
    save: async (key: string, revision: number, payload: string) => {
      if ((records.get(key)?.revision ?? 0) !== revision) return false;
      records.set(key, { revision: revision + 1, payload });
      return true;
    },
    fail: (message: string): never => { throw new Error(message); },
  };
  const put = (revision: number, input: ImportInput) => importProgram(revision, input, db);
  const index = () => readProgramPage(indexKey, records.get(indexKey)!.payload!) as ProgramIndex;
  return { records, db, put, index };
}

test('a phone edit during publication wins, and a retry can reuse only the identical unlisted template', async () => {
  const { put, records, db, index } = transfers();
  const add = { action: 'import', template, activate: true } as const;
  await put(0, add);
  const other = { ...add, template: makeTemplate('other') };
  const save = db.save;
  db.save = async (key, revision, payload) => {
    const saved = await save(key, revision, payload);
    if (key === templateKey('other')) {
      const edit = jumpTo(index(), template, { block: 3, week: 2, day: 1 }, index().progress[0].cursorId, 'phone');
      assert.ok(await save(indexKey, 1, encodeProgramPage(indexKey, edit)));
    }
    return saved;
  };
  await assert.rejects(put(1, other), /revision/);
  assert.equal(index().programs.length, 1);
  const prior = structuredClone(records);
  await assert.rejects(put(2, { ...other, template: { ...other.template, name: 'Different' } }),
    /use a new ID/i);
  assert.deepEqual(records, prior);
  assert.deepEqual(await put(2, other), { revision: 3, program_id: 'other', activeId: 'other', previousActiveId: 'x' });
  assert.deepEqual(await put(2, other), { revision: 3, program_id: 'other', activeId: 'other' });
  assert.equal(records.get(templateKey('other'))?.revision, 1);
  assert.equal(index().activeId, 'other');
  assert.equal(index().progress[0].cursorId, 'phone');
  assert.deepEqual(activateProgram(index(), 'x').progress[0].next, { block: 3, week: 2, day: 1 });
  const corrected = { ...other, template: { ...makeTemplate('corrected'), name: 'Different' } };
  await put(3, corrected);
  assert.equal(index().activeId, 'corrected');
  assert.equal(records.get(templateKey('other'))?.revision, 1);
});

test('cutting the first write leaves only a readable plan and never holds up a different ID', async () => {
  const { db, records, put, index } = transfers();
  const input = { action: 'import', template } as const;
  const save = db.save;
  db.save = async (key, revision, raw) => {
    await save(key, revision, raw);
    throw new Error('lost reply');
  };
  await assert.rejects(put(0, input), /lost reply/);
  db.save = save;
  assert.deepEqual([...records.keys()], [templateKey('x')]);
  assert.deepEqual(readProgramPage(templateKey('x'), records.get(templateKey('x'))!.payload), template);
  await assert.rejects(put(0, { ...input, template: { ...template, name: 'Another' } }), /use a new ID/i);
  await put(0, { ...input, template: makeTemplate('other') });
  await put(1, input);
  assert.deepEqual(index().programs.map(p => p.id), ['other', 'x']);
  assert.equal(records.size, 3);
  assert.equal(records.get(templateKey('x'))?.revision, 1);
});

test('one simultaneous import per connection can take 19 stored plans to 24 without losing a listing', async () => {
  const { records, put, index } = transfers();
  for (let i = 0; i < 19; i++) await put(i, { action: 'import', template: makeTemplate('p' + i) });
  const before = index();
  const plans = Array.from({ length: 5 }, (_, i) => ({ action: 'import', template: makeTemplate('r' + i) } as const));
  const results = await Promise.allSettled(plans.map(input => put(19, input)));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(index().programs.length, 20);
  assert.equal(records.size, 24 + 1);
  for (const input of plans) await put(records.get(indexKey)!.revision, input);
  assert.deepEqual(index().programs.slice(0, 19), before.programs);
  assert.deepEqual(index().progress.slice(0, 19), before.progress);
  assert.deepEqual(index().programs.slice(19).map(p => p.id).sort(), plans.map(p => p.template.id));
  assert.equal(records.get(indexKey)!.revision, 24);
  for (const [key, row] of records) if (key !== indexKey) assert.equal(row.revision, 1);
});

test('the reserve is for new templates only. A retry can list at the hard page and byte limits', async () => {
  const { records, db, put, index } = transfers();
  const input = { action: 'import', template } as const;
  const raw = encodeProgramPage(templateKey('x'), template);
  const listing = encodeProgramPage(indexKey, registerProgram(emptyIndex(), template, 'x'.repeat(36), false));
  const payload = '{"version":1,"rows":[]}';
  let bytes = programLimits.accountBytes - bytesOf(raw) - bytesOf(listing);
  for (let i = 0; i < programLimits.pages - 2; i++) {
    const length = Math.min(programLimits.pageBytes, bytes - (programLimits.pages - 3 - i) * payload.length);
    records.set(logKey(start, i), { revision: 1, payload: payload.padEnd(length) });
    bytes -= length;
  }
  await assert.rejects(put(0, input), /page limit/);
  records.set(templateKey('x'), { revision: 1, payload: raw });
  const last = records.get(logKey(start, programLimits.pages - 3))!;
  last.payload += ' ';
  await assert.rejects(put(0, input), /account.*16 MiB/i);
  last.payload = payload;
  const reads = db.read;
  let writes = 0;
  db.read = keys => {
    assert.equal(writes, 0);
    assert.ok(keys.length <= 32);
    return reads(keys);
  };
  const save = db.save;
  db.save = (key, rev, value) => {
    assert.equal(key, indexKey);
    writes++;
    return save(key, rev, value);
  };
  const preview = await put(0, { ...input, preview_only: true });
  assert.ok('valid' in preview && preview.valid);
  await put(0, input);
  assert.equal(writes, 1);
  assert.equal(records.size, programLimits.pages);
  assert.equal(index().programs[0].id, 'x');
});

test('an interrupted switch cannot override a subsequent phone selection with a stale revision', async () => {
  const { put, db, records, index } = transfers();
  await put(0, { action: 'import', template, activate: true });
  const add = { action: 'import', template: makeTemplate('other'), activate: true } as const;
  const save = db.save;
  db.save = async (key, revision, raw) => {
    const ok = await save(key, revision, raw);
    if (key === templateKey('other')) throw new Error('lost reply');
    return ok;
  };
  await assert.rejects(put(1, add), /lost reply/);
  db.save = save;
  assert.ok(await save(indexKey, 1, encodeProgramPage(indexKey, activateProgram(index(), null))));
  const before = structuredClone(records);
  await assert.rejects(put(1, add), (error: Error) => {
    const failure = JSON.parse(error.message);
    assert.equal(failure.revision, 2);
    assert.equal(failure.activeId, null);
    assert.ok(!('previousActiveId' in failure));
    return true;
  });
  assert.deepEqual(records, before);
  assert.deepEqual(await put(2, add), { revision: 3, program_id: 'other', activeId: 'other', previousActiveId: null });
});

test('a lost final reply followed by progress reports only the current selection and preserves finished history', async () => {
  const { records, put, db, index } = transfers();
  const advanced = afterFinish(initial, template, log);
  const seed: [string, ProgramPage][] = [
    [indexKey, advanced], [templateKey('x'), template], [logKey(start), rows(log)],
    [readinessKey(date), rows<Readiness>({ id: 'ready', date, sleep: 7 })],
    [maxKey, { version: 1, rows: [{ id: 'max', date, benchKg: 25 }] }],
  ];
  for (const [key, page] of seed) records.set(key, { revision: 1, payload: encodeProgramPage(key, page) });
  const before = structuredClone(records);
  const plan = makeTemplate('new');
  const input = { action: 'import', template: plan, activate: true } as const;
  const save = db.save;
  db.save = async (key, rev, raw) => {
    const saved = await save(key, rev, raw);
    if (key === indexKey) throw new Error('lost reply');
    return saved;
  };
  await assert.rejects(put(1, input), /lost reply/);
  const moved = jumpTo(index(), plan, { block: 2, week: 1, day: 1 }, index().progress[1].cursorId, 'later');
  assert.ok(await save(indexKey, 2, encodeProgramPage(indexKey, moved)));
  assert.deepEqual(await put(1, input), { revision: 3, program_id: 'new', activeId: 'new' });
  assert.deepEqual(index(), moved);
  assert.deepEqual(index().progress[0], advanced.progress[0]);
  for (const [key, row] of before) if (key !== indexKey) assert.deepEqual(records.get(key), row);
  assert.ok([...records.keys()].every(isProgramKey));
});

test('unlisted templates, total pages and UTF-8 bytes are included before publishing any import', async () => {
  const { put, records } = transfers();
  const input = { action: 'import', template } as const;
  for (let i = 0; i < programLimits.templates; i++) {
    const key = templateKey('p' + i);
    records.set(key, { revision: 1, payload: encodeProgramPage(key, makeTemplate('p' + i)) });
  }
  await assert.rejects(put(0, input), /40 .*templates/);
  records.clear();
  for (let i = 0; i < programLimits.pages - 1; i++)
    records.set(logKey(start, i), { revision: 1, payload: '{"version":1,"rows":[]}' });
  await assert.rejects(put(0, input), /page limit/);
  records.clear();
  const payload = '{"version":1,"rows":[]}'.padEnd(programLimits.pageBytes);
  for (let i = 0; i < (programLimits.accountBytes - 1024 * 1024) / programLimits.pageBytes; i++)
    records.set(logKey(start, i), { revision: 1, payload });
  const before = structuredClone(records);
  const preview = await put(0, { ...input, preview_only: true });
  assert.ok('valid' in preview && !preview.valid);
  await assert.rejects(put(0, input), /account.*room/i);
  assert.deepEqual(records, before);
  records.clear();
  records.set(maxKey, { revision: 1, payload: payload + ' ' });
  for (let i = 0; i < 48; i++) records.set(logKey(start, i), { revision: 1, payload: '{"version":1,"rows":[]}' });
  await assert.rejects(put(0, input), /page exceeds/);
  assert.equal(records.size, 49);
});

test('the import measures only enough pages to prove the quota, without rejecting a long but small history', async () => {
  const { put, records, db } = transfers();
  for (let i = 0; i < 48; i++) records.set(logKey(start, i), { revision: 1, payload: '{"version":1,"rows":[]}' });
  const read = db.read;
  const measured: string[] = [];
  db.read = keys => {
    measured.push(...keys.filter(k => k.startsWith(logKey(start).slice(0, -1))));
    return read(keys);
  };
  const preview = await put(0, { action: 'import', template, preview_only: true });
  assert.ok('valid' in preview && preview.valid);
  assert.equal(measured.length, 1);
  assert.equal(records.size, 48);
});

test('listing an existing template uses its actual bytes and skips history well below the hard cap', async () => {
  const { put, records, db } = transfers();
  const key = templateKey('x');
  records.set(key, { revision: 1, payload: encodeProgramPage(key, template) });
  for (let i = 0; i < 63; i++) records.set(logKey(start, i), { revision: 1, payload: '{"version":1,"rows":[]}' });
  const read = db.read;
  const requested: string[][] = [];
  db.read = keys => { requested.push(keys); return read(keys); };
  await put(0, { action: 'import', template });
  assert.deepEqual(requested, [[indexKey, key]]);
  assert.equal(records.get(key)?.revision, 1);
});

test('new records have disjoint, RPC-compatible keys and versioned payloads', () => {
  for (const key of [indexKey, templateKey('a-1'), maxKey, readinessKey(date), logKey(start), logKey(start, 1, true), groupsKey]) {
    assert.ok(isProgramKey(key) && !isWorkoutKey(key));
    assert.match(key, /^dayframe-[a-z0-9-]{1,119}$/);
    assert.throws(() => readProgramPage(key, '{"version":2,"rows":[]}'), ProgramError);
    assert.throws(() => readProgramPage(key, '{"version":1,"rows":[],"future":false}'), ProgramError);
    assert.throws(() => readProgramPage(key, 'bad'), ProgramError);
  }
  for (const key of [templateKey('../'), templateKey('a'.repeat(65)), logKey(start, -1), readinessKey('2025-13'), '.active']) {
    assert.ok(!isProgramKey(key));
  }
  assert.deepEqual(readProgramPage(indexKey, encodeProgramPage(indexKey, initial)), initial);
  assert.deepEqual(readProgramPage(templateKey('x'), encodeProgramPage(templateKey('x'), template)), template);
  assert.throws(() => encodeProgramPage(templateKey('y'), template));
  assert.throws(() => encodeProgramPage(indexKey, { ...initial, activeId: 'missing' }));
  assert.throws(() => encodeProgramPage(indexKey, { ...initial, progress: [] }));
});

test('a template requires all 48 core days, unique references and bounded UTF-8 text', () => {
  const key = templateKey('x');
  const invalid = (days: ProgramDay[]) => assert.throws(() => encodeProgramPage(key, { ...template, days }));
  const days = template.days.filter(d => !d.optional);
  encodeProgramPage(key, { ...template, days });
  invalid(days.slice(1));
  invalid([...days, days[0]]);
  invalid([{ ...days[0], optional: true }, ...days.slice(1)]);
  invalid([{ ...days[0], items: [] }, ...days.slice(1)]);
  invalid([{ ...days[0], items: days[1].items }, ...days.slice(1)]);
  invalid(days.map(d => ({ ...d, items: [{ type: 'note', id: dayKey(d), text: '글'.repeat(programLimits.text) }] })));
  assert.throws(() => readProgramPage(key, ' '.repeat(programLimits.templateBytes + 1)), /limit/);
});

test('turning one warm-up into work drops its label only on the changed set', () => {
  const ex = log.blocks[0][0];
  const warmup = { ...ex, groups: [{ ...group, kind: 'warmup' as const, rawLabel: 'Warm-up', sets: 3 }],
    sets: ['a', 'b', 'c'].map(id => ({ ...ex.sets[0], id })) };
  for (const set of [1, 2, 3]) {
    const edited = editExercise(warmup, { set, kind: 'work' });
    for (const [i, row] of edited.sets.entries()) {
      const part = edited.groups.find(g => g.id === row.groupId)!;
      assert.equal(part.kind, i + 1 === set ? 'work' : 'warmup');
      assert.equal(part.rawLabel, i + 1 === set ? undefined : 'Warm-up');
    }
    encodeProgramPage(logKey(start), rows({ ...log, blocks: [[edited]] }));
  }
});

test('changing kind preserves free text and removes a recognized top set label', () => {
  const ex = log.blocks[0][0];
  const warmup = { ...ex, groups: [{ ...group, kind: 'warmup' as const, rawLabel: 'Tempo 3-1-1' }] };
  assert.equal(editExercise(warmup, { set: 1, kind: 'work' }).groups[0].rawLabel, 'Tempo 3-1-1');
  const top = { ...ex, groups: [{ ...group, rawLabel: 'Top set' }] };
  assert.equal(editExercise(top, { set: 1, kind: 'backoff' }).groups[0].rawLabel, undefined);
});

test('set kinds, rep targets, actual effort and rest are independently validated', () => {
  for (let n = 2; n <= 20; ++n) assert.ok(validRpe(n / 2));
  for (const n of [0, 0.5, 10.5, 1.25, '1', NaN, Infinity]) assert.ok(!validRpe(n));
  const key = logKey(start);
  const ex = log.blocks[0][0];
  const withGroup = (next: object, result: object = {}) => rows({ ...log, blocks: [[{
    ...ex, groups: [{ ...group, ...next }], sets: [{ ...ex.sets[0], ...result }],
  }]] });
  for (const kind of ['warmup', 'work', 'top', 'backoff']) {
    for (const reps of [8, { min: 8, max: 12 }, null]) encodeProgramPage(key, withGroup({ kind, reps }));
  }
  const timed = withGroup({ reps: { seconds: 30 } }, { reps: '', actualSeconds: 29, actualRpe: null });
  assert.deepEqual(readProgramPage(key, encodeProgramPage(key, timed)), timed);
  for (const g of [{ reps: 0 }, { reps: { min: 9, max: 7 } }, { reps: { seconds: -1 } }, { kind: 'other' },
    { sets: 101 }, { sets: 0 }, { targetRpe: 7.1 }, { restSeconds: -1 }]) {
    assert.throws(() => encodeProgramPage(key, withGroup(g)));
  }
  for (const s of [{ actualSeconds: 1 }, { actualRpe: 3.6 }, { kg: 'x' }, { reps: '-1' }, { groupId: 'other' }]) {
    assert.throws(() => encodeProgramPage(key, withGroup({}, s)));
  }
  assert.throws(() => encodeProgramPage(logKey(1), rows(log)));
  assert.throws(() => encodeProgramPage(key, rows(log, log)));
  assert.throws(() => encodeProgramPage(key, { version: 1, rows: [], conflicts: [log] }));
});

test('scores, positive measurements and real calendar dates only', () => {
  const key = readinessKey(date);
  const reading = { id: 'a', date, bodyweightKg: 70.3, nutrition: 1, sleep: 10 } as const;
  encodeProgramPage(key, rows(reading));
  for (const bad of [{ sleep: 4.5 }, { date: '2026-04-31' }, { date: '2026-05-01' }, { nutrition: 0 }, { bodyweightKg: 0 }]) {
    assert.throws(() => readProgramPage(key, JSON.stringify({ version: 1, rows: [{ ...reading, ...bad }] })));
  }
  for (const bad of [{}, { squatKg: -2 }, { benchKg: 0 }, { deadliftKg: 3000 }, { sleep: 1 }]) {
    assert.throws(() => readProgramPage(maxKey, JSON.stringify({ version: 1, rows: [{ id: 'a', date, ...bad }] })));
  }
  encodeProgramPage(maxKey, { version: 1, rows: [{ id: 'a', date, benchKg: 5.5 }] });
});

test('the local draft preserves v1 rest, memo and undo while matching new results by exercise and set IDs', () => {
  const draft = openDraft(null, true, [], start);
  const set = lift();
  draft.blocks = [[{ name: 'Moon spool', memo: 'still', note: 'slow', id: 'ex', sets: [set] }]];
  draft.selected = set.id;
  draft.rest = { from: set.id, start, end: start + 100 };
  draft.undo = { id: set.id, lastAction: start, rest: null, selected: null };
  const value: ProgramDraft = { version: 1, draft, program: log.program, date, exercises: [
    { id: 'ex', groups: [group], sets: [{ id: set.id, groupId: 'g', actualRpe: 5.5 }] },
  ] };
  const raw = encodeProgramDraft(value);
  assert.deepEqual(readProgramDraft(raw), value);
  readWorkoutPage(liveKey, { version: 1, live: JSON.parse(raw).draft });
  const invalid = JSON.parse(raw);
  invalid.exercises[0].sets[0].id = 'mismatched';
  assert.throws(() => readProgramDraft(JSON.stringify(invalid)));
  const basis = archive(draft, false, start);
  const extra = { ...log, id: basis.id, name: draft.name, end: start, basis };
  delete extra.program;
  assert.throws(() => encodeProgramPage(logKey(start, 0, true), rows(extra)));
});

test('progress visits four mandatory days per week, supports optional detours, and stops after block three', () => {
  let ref: DayRef | null = firstDay(), count = 0;
  while (ref) {
    assert.equal(ref.block, Math.floor(count / 16) + 1);
    assert.equal(ref.week, Math.floor(count / 4) % 4 + 1);
    assert.equal(ref.day, count++ % 4 + 1);
    ref = nextDay(template, ref);
  }
  assert.equal(count, 48);
  const fourth: DayRef = { block: 1, week: 4, day: 4 };
  const fifth = nextDay(template, fourth, 5)!;
  assert.equal(fifth.day, 5);
  const sixth = nextDay(template, fifth, 6)!;
  assert.deepEqual(nextDay(template, sixth), { block: 2, week: 1, day: 1 });
  assert.throws(() => nextDay(template, firstDay(), 5));
  assert.throws(() => nextDay({ ...template, days: template.days.filter(d => !d.optional) }, fourth, 5));
});

test('switching profiles, jumps and replay cannot advance a different cursor', () => {
  const twice = registerProgram(initial, makeTemplate('y'), 'b');
  const moved = afterFinish(twice, template, log);
  assert.equal(moved.activeId, 'y');
  assert.equal(moved.progress[0].next?.day, 2);
  assert.equal(moved.progress[1].next?.day, 1);
  assert.equal(afterFinish(moved, template, log), moved);
  const jump = jumpTo(initial, template, { block: 3, week: 2, day: 6 }, 'initial', 'jump');
  assert.equal(afterFinish(jump, template, log), jump);
  assert.throws(() => jumpTo(jump, template, firstDay(), 'initial', 'stale'));
  assert.equal(activateProgram(moved, null).activeId, null);
  assert.throws(() => registerProgram(initial, template, 'b'));
  assert.throws(() => activateProgram(initial, 'y'));
});

test('concurrent jumps remain recoverable while duplicate advances coalesce', () => {
  const a = afterFinish(initial, template, log);
  const b = afterFinish(initial, template, { ...log, id: 'second' });
  assert.deepEqual(mergeProgramPages(initial, a, b), b);
  const jump = jumpTo(initial, template, { block: 3, week: 2, day: 6 }, 'initial', 'jump');
  const both = mergeProgramPages(initial, a, jump) as ProgramIndex;
  assert.deepEqual(both.progress, jump.progress);
  assert.deepEqual(both.otherProgress, a.progress);
  assert.deepEqual(mergeProgramPages(initial, a, both), both);
  assert.ok(!jumpTo(both, template, firstDay(), 'jump', 'resolved').otherProgress);
  const left = registerProgram(initial, makeTemplate('left'), 'l');
  const right = registerProgram(initial, makeTemplate('right'), 'r');
  const merged = mergeProgramPages(initial, left, right) as ProgramIndex;
  assert.equal(merged.programs.length, 3);
  assert.equal(merged.activeId, 'right');
  assert.deepEqual(merged.otherActiveIds, ['left']);
  assert.throws(() => mergeProgramPages(undefined, template, { ...template, name: 'different' }));
});

test('disjoint set and readiness fields merge, incompatible sessions keep a single recoverable copy', () => {
  const edit = (kg: string, actualRpe: 7|8.5, name = 'Moon spool') => {
    const v = structuredClone(log);
    v.blocks[0][0].name = name;
    Object.assign(v.blocks[0][0].sets[0], { kg, actualRpe });
    return v;
  };
  const a = edit('4', 8.5), b = edit('1.25', 7);
  assert.deepEqual(mergeProgramPages(rows(log), rows(a), rows(b)), rows(edit('4', 7)));
  for (const other of [edit('5', 8.5), edit('1.25', 7, 'Lunar hook')]) {
    const both = mergeProgramPages(rows(log), rows(a), rows(other)) as ProgramRows;
    assert.deepEqual(both, { ...rows(other), conflicts: [a] });
    assert.deepEqual(resolveRow(both, a), rows(a));
    assert.deepEqual(mergeProgramPages(rows(log), rows(a), both), both);
  }
  const reading = { id: 'xyz', date, sleep: 5 } as const;
  assert.deepEqual(mergeProgramPages(rows(reading), rows({ ...reading, sleep: 6 }), rows({ ...reading, stress: 2 })),
    rows({ ...reading, sleep: 6, stress: 2 }));
});

test('deletion beats an offline edit, restore never silently resurrects or replaces history', () => {
  const removed: ProgramRows = { version: 1, rows: [{ id: log.id, deleted: true }] };
  const edited = { ...log, end: start + 1000 };
  const expected = { ...removed, conflicts: [edited] };
  assert.deepEqual(mergeProgramPages(rows(log), removed, rows(edited)), expected);
  assert.deepEqual(mergeProgramPages(rows(log), rows(edited), removed), expected);
  assert.deepEqual(mergeProgramPages(undefined, rows(edited), removed, true), expected);
  assert.deepEqual(mergeProgramPages(undefined, removed, rows(edited), true), rows(edited));
  const backup = rows(edited, { ...log, id: 'old' });
  const restored = mergeProgramPages(undefined, backup, rows(log), true);
  assert.deepEqual(restored, { ...rows(log, { ...log, id: 'old' }), conflicts: [edited] });
  assert.deepEqual(mergeProgramPages(undefined, backup, restored, true), restored);
});
