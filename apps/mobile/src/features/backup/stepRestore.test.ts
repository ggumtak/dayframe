import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { journal } from '../growth/journal.ts';
import { exportPages, update } from '../growth/state.ts';
import { editStep, exportSteps, viewSteps } from '../habitSteps/state.ts';
import { isNoteKey, newNote, noteKey } from '../../../../../packages/shared/notes.ts';
import { buildBackup, validateBackup } from './format.ts';
import { emptyData } from './offlineData.ts';
import { decodeBackup, encodeBackup } from './streamFormat.ts';

const id = () => crypto.randomUUID();
const owner = id(), old = id(), to = id(), task = id(), step = id(), date = '2026-12-20';
const created_at = date + 'T00:00:00Z';
const habit = { id: old, name: 'A', cadence: 'daily' as const, target_count: 1, timezone: 'UTC', user_id: owner,
  start_date: date, created_at, archived_at: null };
const server = { ...emptyData(), habits: [habit],
  habit_logs: [{ habit_id: old, user_id: owner, log_date: date, status: 'completed' as const, count: 1, created_at }],
  focus_sessions: [{ id: id(), user_id: owner, habit_id: old, status: 'completed' as const, task_id: null,
    started_at: created_at, ended_at: created_at, created_at, planned_seconds: 60 }] };

// Keep the actual preview, restore, growth importer and send planner. Replace native stores and I/O.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {}, claimedAccountId = () => state.owner, onlineManager = { isOnline: () => state.online };
  const none = () => ({}), empty = () => [];
  export const accessSteps = (_, change) => change ? state.steps = change(state.steps) : state.steps,
    accessGrowth = (_, change) => change ? state.growth = change(state.growth) : state.growth, stepProtection = () => new Set();
  export const offlineSnapshot = () => state.live, stageOffline = (_, rows) => { state.pending = rows; return { added: 3 }; },
    pendingRestore = () => state.pending, clearPendingRestore = () => { state.pending = null; }, mergeSnapshots = none;
  export const recordDisk = { getAllKeys: () => Object.keys(state.stored ?? {}), multiGet: () => Object.entries(state.stored ?? {}), getStrict: () => null, setItem: (k,v) => state.device[k] = v },
    restoreRecord = (_,k,prev,v) => state.device[k] = v, restorePreference = restoreRecord,
    preferenceKeys = [], recordKeys = [], diaryKey = 'diary', rewriteKey = 'rewrite',
    mistakeMemoKey = 'mistake memo', weeklyMemoKey = 'weekly memo', feedbackDomain = 'feedback', resolutionLinesKey = 'lines',
    unpack = none, damagedLines = () => false;
  export const backupApi = () => ({ me: () => null, habits: () => state.live.habits, projects: empty, sections: empty,
    tasks: empty, taskTags: empty, tags: empty, completionsSince: empty, focusSessions: empty, habitLogs: empty,
    insert: (table, rows) => state.sent[table] = rows });
  export const pickFile = () => state.file, exportWishes = () => ({ wishes: [], deletedIds: [] }), importWishes = () => ({ added: 0 });
  export const accessPlanning = none, accessPlanningExtras = none, accessPlanningDrafts = none, accessReading = none,
    accessSkin = none, accessWorkoutPair = none, accessWorkouts = none, exportPlanning = none, exportPlanningExtras = none,
    exportPlanningDrafts = none, exportReading = none, accessEbooks = none, ebookProtection = none, exportEbooks = none, importEbook = none,
    accessNotes = (_, change) => change ? state.notes = change(state.notes) : state.notes, notesProtection = () => state.badNotes, readyDiary = async () => { if (state.diaryLost) throw Error('damaged'); return { map: {}, unreadable: state.badDays ?? [] }; }, flushWriters = () => !state.unwritten, backupLine = n => 'notes ' + n, backupPartial = 'skipped notes', exportSkin = none, exportWorkouts = none, exportPrograms = none,
    importPlanning = none, importPlanningExtras = none, importPlanningDrafts = none, importReading = none, importSkin = none,
    importWorkout = none, restoreProgramBackup = none, accessMeditation = none, exportMeditation = none, importMeditation = none,
    meditationKey = 'meditation', occupied = () => state.locked,
    audio = { get available() { return !!state.native; }, call: async () => state.native() }, skinKey = 'skin', isSkinKey = () => false, isPlanningKey = isSkinKey,
    isPlanningDraftKey = isSkinKey, isPlanningExtraKey = isSkinKey, isReadingKey = isSkinKey, isEbookKey = isSkinKey, isWorkoutKey = isSkinKey,
    isProgramBackupKey = isSkinKey, parseRewriteMap = none, countRewrites = () => 0, reloadAccountLocalStores = none,
    invalidateAppQueries = none, appInfo = none, deviceTimeZone = none, logicalToday = none, getPersonalPrefs = none,
    drainAccount = none, isUnreachable = none, saveFile = file => { state.saved = file; return { saved: true }; };
  export const queryClient = {}, saveRecordEdits = () => state.unsaved ?? [], recordStorage = { getItem: key => state.scoped?.[key] ?? null,
    getWhole: async key => { if (state.torn === key) throw Error('damaged'); return state.stored?.[key] ?? null; } },
    ownerKeys = new Set(['dayframe-active-resolution-v1', 'dayframe-schedule-feedback-v1', 'dayframe-task-apps-v1', 'dayframe-task-pomodoro-v1']);
`);

test('v2 restore and later send preserve old habit IDs and practice writing whether the goal link arrives early or late', async () => {
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (!ctx.parentURL?.endsWith('/backup/backup.ts')) return next(s, ctx);
    if (s === '@/features/notes/state') return next('../notes/state.ts', ctx);
    if (s.startsWith('@/features/growth/')) return next('../growth/' + s.split('/').pop() + '.ts', ctx);
    if (['./device', './format', './offlineData', './serverRestore', '../habitSteps/state', '../habitSteps/copy'].includes(s))
      return next(s + '.ts', ctx);
    return { shortCircuit: true, url: mock };
  } });
  try {
    const { state } = await import(mock);
    const { exportBackup, pickBackup, restoreBackup, sendPending } = await import('./backup.ts');
    const first = editStep(new Map(), old, date, { kind: 'add', name: 'A', step, title: 'X' }, id()).next;
    const checked = editStep(first, old, date, { kind: 'set', step, checked: true }, id()).next;
    const link = (book: typeof first) => editStep(book, old, date, { kind: 'link', to }, id()).next;
    for (const early of [true, false]) {
      const entry = (habitId: string) => ({ id: 'h:' + habitId + ':' + date, habitId, day: date, kind: 'entry' as const,
        practiceId: 'p', createdAt: 1, updatedAt: 1, did: 'personal notes' });
      const removed = entry(early ? old : to), written = entry(early ? to : old);
      const growth = update(update(update(new Map(), undefined, removed), removed, undefined), undefined, written);
      const device = {
        'dayframe-reminder-overrides': JSON.stringify({ habits: { [old]: '08:00' } }),
        'dayframe-task-links-v1': JSON.stringify({ [task]: { kind: 'habit', id: old } }),
      };
      const file = buildBackup(server, { ...device, ...exportSteps(early ? link(checked) : checked), ...exportPages(growth) },
        { version: 'test', update: '' }, new Date(), { owner, bucket: [], deletedIds: [], partial: true });
      const chunks = encodeBackup(file);
      Object.assign(state, { owner, online: false, pending: undefined, growth: new Map(), steps: new Map(), notes: new Map(), device: {}, sent: {},
        live: { ...emptyData(), habits: [{ ...habit, id: to }] }, file: await decodeBackup(async () => chunks.next().value ?? new Uint8Array()) });
      const preview = await pickBackup(owner);
      assert.ok(preview);
      // Only a meditation in progress stops a restore, and it says so. Finished ones still waiting to be sent do not.
      Object.assign(state, { native: () => ({ live: { id: 'x' }, pending: 1 }) });
      await assert.rejects(restoreBackup(owner, preview.file), /^Error: busy$/);
      Object.assign(state, { native: () => { throw Error('closed'); }, locked: true });
      await assert.rejects(restoreBackup(owner, preview.file), /^Error: busy$/);
      assert.equal(state.pending, undefined);
      Object.assign(state, { native: early ? () => ({ pending: 2 }) : () => { throw Error('closed'); }, locked: false });
      for (let i = 0; i < 2; i++) {
        assert.equal((await restoreBackup(owner, preview.file)).warning, '');
        assert.deepEqual(state.pending, server);
        assert.deepEqual(journal(state.growth).byPractice.get('p'), [written]);
        assert.deepEqual(JSON.parse(state.device['dayframe-reminder-overrides']).habits, { [old]: '08:00' });
        assert.equal(JSON.parse(state.device['dayframe-task-links-v1'])[task].id, old);
      }
      if (!early) state.steps = link(state.steps);
      assert.equal(viewSteps(state.steps, to, date)[0].checked, true);
      state.online = true;
      assert.deepEqual(await sendPending(owner), { added: 3, failed: 0 });
      assert.deepEqual(state.sent, { habits: [habit], habit_logs: server.habit_logs, focus_sessions: server.focus_sessions });
      assert.equal(state.pending, null);
    }
    // A full disk keeps old values. The file takes the newer ones from memory, and leaves out what was removed.
    const [kept, gone] = ['dayframe-task-links-v1', 'dayframe-reminder-overrides'];
    const linked = (id: string) => JSON.stringify({ [task]: { kind: 'habit', id } });
    Object.assign(state, { online: false, stored: { [kept]: linked(old), [gone]: '{"habits":{"x":"08:00"}}' }, unsaved: [[kept, linked(to)], [gone, null]] });
    await exportBackup(owner);
    assert.equal(JSON.parse(state.saved.device[kept])[task].id, to);
    assert.equal(state.saved.device[gone], undefined);

    // What lives under its owner's key is in the file too, except the app a task opens on this phone.
    const scoped = {
      'dayframe-schedule-feedback-v1': JSON.stringify({ [date]: { content: 'A' } }),
      'dayframe-task-pomodoro-v1': JSON.stringify({ [task]: { focus: 50, rest: 10, rounds: 2 } }),
    };
    Object.assign(state, { stored: {}, unsaved: [], growth: new Map(), steps: new Map(), scoped: { ...scoped, 'dayframe-task-apps-v1': JSON.stringify({ [task]: { app: 'x' } }) } });
    await exportBackup(owner);
    assert.deepEqual(state.saved.device, scoped);
    state.scoped = {};

    // Notes: whole through the file, one this version can't read is reported and never stops the rest.
    const page = newNote(id(), id(), 1, { title: 'A', text: 'B' }), other = newNote(id(), id(), 1, { text: 'C' });
    const row = (note: typeof page) => [noteKey(note.id), { revision: 1, base: note }] as const;
    Object.assign(state, { notes: new Map([row(page), row(other)]), stored: {}, unsaved: [] });
    assert.equal((await exportBackup(owner)).incompleteNotes, false);
    const saved = state.saved;
    assert.deepEqual(Object.keys(saved.device).filter(isNoteKey).sort(), [noteKey(page.id), noteKey(other.id)].sort());
    const read = (file: object) => {
      const parsed = validateBackup(JSON.parse(JSON.stringify({ ...file, app: { version: 'test', update: '' } })));
      assert.ok(parsed.ok);
      return parsed.backup;
    };
    Object.assign(state, { notes: new Map(), file: read(saved) });
    assert.match((await pickBackup(owner))!.summary, /notes 2/);
    assert.deepEqual([(await restoreBackup(owner, state.file)).warning, state.notes.size], ['', 2]);
    assert.deepEqual(state.notes.get(noteKey(page.id)).pending, page);
    assert.equal((await restoreBackup(owner, state.file)).changes, 0);
    const damaged = read({ ...saved, device: { ...saved.device, [noteKey(other.id)]: JSON.stringify({ ...other, version: 2 }) } });
    Object.assign(state, { notes: new Map() });
    assert.deepEqual([(await restoreBackup(owner, damaged)).warning, state.notes.size], ['skipped notes', 1]);
    // A note set aside on this phone is not touched, and what the disk refused is not passed over in silence.
    Object.assign(state, { notes: new Map(), badNotes: new Set([noteKey(page.id)]) });
    assert.deepEqual([(await restoreBackup(owner, read(saved))).warning, [...state.notes.keys()]], ['skipped notes', [noteKey(other.id)]]);
    assert.equal((await exportBackup(owner)).incompleteNotes, true);
    Object.assign(state, { badNotes: undefined, unwritten: true });
    assert.equal((await exportBackup(owner)).incompleteNotes, true);
    // Neither is a diary, or a day of it, that could not be read.
    for (const lost of [{ badDays: ['2026-12-19'] }, { badDays: [], diaryLost: true }]) {
      Object.assign(state, { unwritten: false, ...lost });
      const result = await exportBackup(owner);
      assert.deepEqual([result.incompleteNotes, result.partial], [true, true]);
    }
    // Nor the rest of the writing, broken or with a part missing.
    Object.assign(state, { diaryLost: false, badDays: [] });
    assert.equal((await exportBackup(owner)).incompleteNotes, false);
    for (const lost of [{ stored: { 'dayframe-insights-v1': '[{"id":' } }, { stored: {}, torn: 'weekly memo' }]) {
      Object.assign(state, lost);
      assert.equal((await exportBackup(owner)).incompleteNotes, true);
    }
  } finally { hooks.deregister(); }
});
