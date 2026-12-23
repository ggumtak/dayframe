import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import { logicalToday } from '../../lib/dayMath.ts';
import type { Task } from '../../lib/shared.ts';
import { pageStore } from '../sync/pages.ts';
import {
  draftConflictKey, draftConflictPrefix, DraftChanged, draftFocusToApply, draftKindToApply, importPlanningDrafts,
  draftTasksReady, makePlanningDraft, planningDraft, planningDraftsPages, planningDraftsPrefix, putPlanningDraft, reconcileDraft, tomorrowOf,
} from './draft.ts';
import {
  bindRole, isPlanningExtraKey, planningBindings, planningBindingsKey, planningDraftKey, planningExtrasPages,
  planningExtrasPrefix, type PlanningDraft, readPlanningExtra,
} from './extras.ts';

// Generic fixtures only. Never a real account's ids or titles.
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const A = id(1), B = id(2), C = id(3);
const habitA = id(11), habitB = id(12);
const date = '2026-12-21';
const today = '2026-12-20';
const key = planningDraftKey(date);
const zone = 'Asia/Seoul';
const at = (day: number, time = '09:00') => Temporal.ZonedDateTime.from(`2026-12-${day}T${time}[${zone}]`).toInstant().toString();
function task(n: number, due: string | null, extra: Partial<Task> = {}): Task {
  return {
    id: id(n), parent_task_id: null, timezone: zone, due_at: due, all_day: false, title: 'task ' + n, recurrence_rule: null,
    completed_at: null, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', ...extra,
  } as Task;
}
function draft(over: Partial<PlanningDraft> = {}): PlanningDraft {
  return {
    version: 1, date, dayKind: null, mitIds: [A], occurrences: [{ id: A, due: at(21) }],
    updatedAt: '2026-12-20T13:00:00.000Z', writeId: id(100), ...over,
  };
}
const calendar = { kinds: {} };
const kinds = [{ id: 'work' }, { id: 'rest' }];

test('logical tomorrow before custom start', () => {
  // 01:30 on the 21st with a 04:00 day start is still the evening of the 20th: tomorrow is the 21st.
  const night = Temporal.ZonedDateTime.from('2026-12-21T01:30[Asia/Seoul]').toInstant();
  const source = logicalToday(zone, 4, night).toString();
  assert.equal(source, '2026-12-20');
  assert.equal(tomorrowOf(source), '2026-12-21');
  // 04:00 starts the 21st: its evening drafts the 22nd.
  assert.equal(tomorrowOf(logicalToday(zone, 4, Temporal.ZonedDateTime.from('2026-12-21T04:00[Asia/Seoul]').toInstant()).toString()),
    '2026-12-22');
  // Calendar arithmetic across DST and month and year ends, never elapsed hours.
  assert.deepEqual(['2026-03-07', '2026-10-31', '2026-12-31'].map(tomorrowOf), ['2026-03-08', '2026-11-01', '2027-01-01']);
  assert.equal(planningDraftKey(tomorrowOf(source)), 'dayframe-planning-drafts-v1/2026-12-21');
  // Saving a draft keeps the key, the date and the exact occurrence; the day's priorities store is not involved.
  const saved = makePlanningDraft({ date: '2026-12-21', dayKind: 'rest', picks: [task(1, at(21))],
    updatedAt: new Date('2026-12-20T16:30:00Z'), writeId: id(100).toUpperCase() });
  assert.deepEqual(saved, { version: 1, date: '2026-12-21', dayKind: 'rest', mitIds: [A], occurrences: [{ id: A, due: at(21) }],
    updatedAt: '2026-12-20T16:30:00.000Z', writeId: id(100) });
  assert.throws(() => makePlanningDraft({ date, dayKind: null, picks: [task(1, null)], updatedAt: new Date(), writeId: id(1) }));
  assert.throws(() => makePlanningDraft({ date, dayKind: null, picks: [1, 2, 3, 4].map(n => task(n, at(21))),
    updatedAt: new Date(), writeId: id(1) }));
});

test('same id next recurrence is dropped', () => {
  const picks = draft({
    mitIds: [A, B, C, id(4), id(5)].slice(0, 3),
    occurrences: [{ id: A, due: at(21) }, { id: B, due: at(21, '10:00') }, { id: C, due: at(21, '11:00') }],
  });
  const tasks = [
    // Completed early overnight: the repeating task moved on to its next occurrence under the same id.
    task(1, at(22), { recurrence_rule: 'FREQ=DAILY' }),
    // Same day, another time: still a priority, flagged.
    task(2, at(21, '15:00'), { updated_at: '2026-12-20T23:00:00.000Z' }),
  ];
  const review = reconcileDraft(picks, tasks, kinds, { date: '', mitIds: [] }, calendar);
  assert.deepEqual(review.items.map(item => item.status), ['advanced', 'retimed', 'gone']);
  assert.deepEqual(review.ids, [B]);
  assert.equal(review.items[1].edited, true);
  // A one-off task moved to another day, and a completed one, are dropped too.
  const moved = reconcileDraft(picks, [task(1, at(23)), task(2, at(21, '10:00'), { completed_at: '2026-12-20T22:00:00Z' })],
    kinds, { date: '', mitIds: [] }, calendar);
  assert.deepEqual(moved.items.map(item => item.status), ['moved', 'gone', 'gone']);
  assert.deepEqual(moved.ids, []);
  // New timed tasks since the evening are reported; another device's same-day picks are a visible conflict.
  const fresh = reconcileDraft(draft(), [task(1, at(21)), task(6, at(21, '13:00'), { created_at: '2026-12-21T00:10:00.000Z' })],
    kinds, { date, mitIds: [C] }, calendar);
  assert.deepEqual([fresh.ids, fresh.newTimed, fresh.focus], [[A], [id(6)], { before: [C], conflict: true }]);
  assert.equal(reconcileDraft(draft(), [task(1, at(21))], kinds, { date, mitIds: [A] }, calendar).focus.conflict, false);
  // Yesterday's priorities are not today's: no conflict.
  assert.equal(reconcileDraft(draft(), [task(1, at(21))], kinds, { date: '2026-12-20', mitIds: [C] }, calendar).focus.conflict, false);
});

test('invalid day kind needs review', () => {
  const tasks = [task(1, at(21))];
  const gone = reconcileDraft(draft({ dayKind: 'c_deleted' }), tasks, kinds, { date: '', mitIds: [] }, calendar);
  assert.equal(gone.kind.state, 'missing');
  assert.equal(draftKindToApply(gone), 'needed');
  assert.equal(draftKindToApply(gone, 'rest'), 'rest');
  assert.equal(draftKindToApply(gone, null), undefined);
  assert.equal(draftKindToApply(gone, 'c_other'), 'needed');
  // A manual choice for that day made elsewhere is shown before it is replaced.
  const manual = reconcileDraft(draft({ dayKind: 'rest' }), tasks, kinds, { date: '', mitIds: [] }, { kinds: { [date]: 'work' } });
  assert.deepEqual([manual.kind.state, manual.kind.manual, manual.kind.calendar], ['conflict', 'work', 'work']);
  assert.equal(draftKindToApply(manual), 'rest');
  // null keeps whatever the calendar says, and writes nothing.
  const keep = reconcileDraft(draft(), tasks, kinds, { date: '', mitIds: [] }, { kinds: { [date]: 'rest' } });
  assert.deepEqual([keep.kind.state, keep.kind.calendar, draftKindToApply(keep)], ['calendar', 'rest', undefined]);
  // The record itself is strict: unknown fields, other versions and mismatched occurrences are refused.
  const read = (raw: unknown) => planningDraftsPages.readPage(key, raw);
  assert.deepEqual(read(draft()), draft());
  for (const bad of [{ version: 2 }, { date: '2026-12-22' }, { dayKind: 'bad kind' }, { mitIds: [A, A] },
    { occurrences: [{ id: B, due: at(21) }] }, { occurrences: [{ id: A, due: 'tomorrow' }] }, { occurrences: [] },
    { updatedAt: '2026-12-20T13:00:00Z' }, { writeId: 'w1' }, { mitIds: ['task-1'], occurrences: [{ id: 'task-1', due: at(21) }] },
    { title: 'x' }]) {
    assert.throws(() => read({ ...draft(), ...bad }), JSON.stringify(bad));
  }
});

test('saving checks the draft it started from and never rewrites identical choices', () => {
  const first = putPlanningDraft(new Map(), draft(), null);
  assert.deepEqual(planningDraft(first, date), draft());
  assert.throws(() => putPlanningDraft(first, draft({ writeId: id(101) }), null), DraftChanged);
  const same = putPlanningDraft(first, draft({ writeId: id(101), updatedAt: '2026-12-20T14:00:00.000Z' }), id(100));
  assert.equal(same, first);
  const next = putPlanningDraft(first, draft({ writeId: id(101), mitIds: [], occurrences: [] }), id(100));
  assert.deepEqual(planningDraft(next, date)?.mitIds, []);
});

// ---- Account sync: two devices, old clients, lost replies -------------------------------------------------------

function memoryDevices() {
  return registerHooks({ resolve(specifier, context, next) {
    const params = new URL(context.parentURL!).searchParams;
    if (specifier === '../planning/draft.ts' && params.has('noDrafts')) {
      const url = next(specifier, context).url;
      const code = 'import { planningDraftsPages as p } from "' + url + '"; export * from "' + url
        + '"; export const planningDraftsPages = {...p, matches: () => false};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === '../planning/extras.ts' && (params.has('noExtras') || params.has('extrasOnly'))) {
      // noExtras: 3.6.0. extrasOnly: the version with bindings but no drafts, which quarantines drafts in its book.
      const url = next(specifier, context).url;
      const matches = params.has('noExtras') ? '() => false' : 'm.isPlanningExtraKey';
      const code = 'import * as m from "' + url + '"; export * from "' + url
        + '"; export const planningExtrasPages = {...m.planningExtrasPages, matches: ' + matches + '};';
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) };
    }
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + new URL(context.parentURL!).search };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const device = params.get('device');
    const source = `
      const data = new Map();
      export default {
        getAllKeys: async () => [...data.keys()],
        multiGet: async keys => keys.map(k => [k, data.get(k) ?? null]),
        multiSet: async pairs => pairs.forEach(([k,v]) => data.set(k,v)),
        multiRemove: async keys => keys.forEach(k => data.delete(k)),
        getItem: async k => data.get(k) ?? null,
        setItem: async (k,v) => { data.set(k,v); },
        removeItem: async k => { data.delete(k); }
      };`;
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) + '#' + device };
  } });
}

type Row = { record_key: string; revision: number; payload: unknown };
function server() {
  const rows = new Map<string, Row>();
  const exchange = async (known: Record<string, number>, changes: { key: string; revision: number; value: unknown }[]) => {
    for (const c of changes) {
      const revision = rows.get(c.key)?.revision ?? 0;
      if (c.revision === revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
    }
    return [...rows.values()].filter(r => known[r.record_key] !== r.revision).slice(0, 48);
  };
  return { rows, exchange };
}
type Storage = typeof import('../sync/storage.ts');
async function device(query: string): Promise<Storage> {
  const api: Storage = await import('../sync/storage.ts?' + query);
  await api.bindRecords('owner', 'owner');
  return api;
}
const syncWith = (rows: ReturnType<typeof server>) => async (d: Storage) => {
  while (await d.exchangeRecords('owner', rows.exchange as Parameters<Storage['exchangeRecords']>[1])) { /* drain */ }
};

test('concurrent drafts retain losing copy', async () => {
  const hooks = memoryDevices();
  try {
    const remote = server();
    const sync = syncWith(remote);
    const a = await device('device=draft-a');
    const b = await device('device=draft-b');
    // Same night, two phones, both offline. b saved a little later.
    const early = draft({ mitIds: [A], occurrences: [{ id: A, due: at(21) }], updatedAt: '2026-12-20T13:00:00.000Z', writeId: id(201) });
    const late = draft({ mitIds: [B], occurrences: [{ id: B, due: at(21) }], updatedAt: '2026-12-20T13:05:00.000Z', writeId: id(202) });
    await a.accessPlanningDrafts('owner', book => putPlanningDraft(book, early, null));
    await b.accessPlanningDrafts('owner', book => putPlanningDraft(book, late, null));
    await sync(a);
    // An open screen hears about a new copy once, only when one is written.
    let heard = 0;
    const off = b.onRecordChange(draftConflictPrefix('owner'), () => { heard += 1; });
    await sync(b);
    off();
    assert.equal(heard, 1);
    await sync(a);
    // The later save wins everywhere. Priorities are never unioned.
    assert.deepEqual(remote.rows.get(key)?.payload, late);
    assert.deepEqual(planningDraft(await a.accessPlanningDrafts('owner'), date), late);
    assert.deepEqual(planningDraft(await b.accessPlanningDrafts('owner'), date), late);
    // The phone that saw both keeps the loser as a local copy, outside the synced pages.
    assert.deepEqual(await b.planningDraftConflicts('owner', date, today), [early]);
    assert.deepEqual(await a.planningDraftConflicts('owner', date, today), []);
    assert.equal((await b.recordStorage.getItem('account-sync/base/owner/' + key)), null);
    // The earlier save arriving second still loses, and is kept on the phone that made it.
    const c = await device('device=draft-c');
    await sync(c);
    const older = draft({ mitIds: [C], occurrences: [{ id: C, due: at(21) }], updatedAt: '2026-12-20T12:00:00.000Z', writeId: id(203) });
    // c edits offline from the draft it has, while b saves again elsewhere.
    await c.accessPlanningDrafts('owner', book => putPlanningDraft(book, older, late.writeId));
    const latest = draft({ mitIds: [], occurrences: [], updatedAt: '2026-12-20T14:00:00.000Z', writeId: id(204) });
    await b.accessPlanningDrafts('owner', book => putPlanningDraft(book, latest, late.writeId));
    await sync(b);
    await sync(c);
    assert.deepEqual(planningDraft(await c.accessPlanningDrafts('owner'), date), latest);
    assert.deepEqual(await c.planningDraftConflicts('owner', date, today), [older]);
    // A copy is forgotten on request; an explicit erase removes copies and pages.
    await c.changePlanningDraftConflict('owner', older, false);
    assert.deepEqual(await c.planningDraftConflicts('owner', date, today), []);
    // Copies for days already past are removed the next time copies are listed.
    await c.changePlanningDraftConflict('owner', older, true);
    assert.deepEqual(await c.planningDraftConflicts('owner', date, date), [older]);
    assert.deepEqual(await c.planningDraftConflicts('owner', date, tomorrowOf(date)), []);
    assert.equal(await c.recordStorage.getItem(draftConflictKey('owner', older)), null);
    await b.erasePlanningDrafts('owner');
    assert.equal(await b.recordStorage.getItem(planningDraftsPrefix('owner') + key), null);
    assert.equal(b.planningDraftsSnapshot('owner'), null);
  } finally { hooks.deregister(); }
});

test('backup restore brings back only today and later; priorities chosen today are never taken without a pick', () => {
  const raw = JSON.stringify(draft());
  assert.equal(importPlanningDrafts(new Map(), key, raw, '2026-12-22').size, 0);
  assert.deepEqual(planningDraft(importPlanningDrafts(new Map(), key, raw, date), date), draft());
  const kinds = [{ id: 'work' }, { id: 'rest' }];
  const tasks = [task(1, at(21)), task(3, at(21))];
  const mine = { date, mitIds: [C] };
  const none = reconcileDraft(draft({ mitIds: [], occurrences: [] }), tasks, kinds, mine, { kinds: {} });
  assert.deepEqual([none.focus.conflict, draftFocusToApply(none)], [false, 'keep']);
  const both = reconcileDraft(draft(), tasks, kinds, mine, { kinds: {} });
  assert.deepEqual([both.focus.conflict, draftFocusToApply(both), draftFocusToApply(both, 'today'), draftFocusToApply(both, 'draft')],
    [true, 'needed', 'keep', 'write']);
  const fresh = reconcileDraft(draft(), tasks, kinds, { date: '', mitIds: [] }, { kinds: {} });
  assert.equal(draftFocusToApply(fresh), 'write');
});

test('a lost reply keeps the later save, and identical saves never conflict', () => {
  const { receivePages, duringExchange } = planningDraftsPages;
  const first = putPlanningDraft(new Map(), draft(), null);
  const sent = new Map([[key, { key, revision: 0, value: draft() }]]);
  const second = duringExchange(first, putPlanningDraft(first, draft({ writeId: id(101), mitIds: [], occurrences: [] }), id(100)), sent);
  // The reply to the first send is lost; the server echoes it back as accepted.
  const after = receivePages(second, [{ record_key: key, revision: 1, payload: draft() }], new Map());
  assert.deepEqual(planningDraft(after, date)?.writeId, id(101));
  assert.ok(after.get(key)?.pending);
  // A concurrent save with the same choices keeps no copy.
  const twin = receivePages(first, [{ record_key: key, revision: 1, payload: draft({ writeId: id(102), updatedAt: '2026-12-20T13:01:00.000Z' }) }],
    new Map());
  assert.equal(planningDraft(twin, date)?.writeId, id(102));
  assert.equal(twin.get(key)?.pending, undefined);
});

test('old clients never break: 3.6.0 caches it, the bindings-only version quarantines it, rollback reads bindings', async () => {
  const hooks = memoryDevices();
  try {
    const remote = server();
    const sync = syncWith(remote);
    const phone = await device('device=old-new');
    await phone.accessPlanningExtras('owner', book => bindRole(bindRole(book, 'morning', habitA), 'evening', habitB));
    await phone.accessPlanningDrafts('owner', book => putPlanningDraft(book, draft(), null));
    await sync(phone);
    assert.deepEqual(remote.rows.get(key)?.payload, draft());
    // Rolled back to the version without drafts on the same phone: its strict extras loader still reads the
    // bindings, because draft pages never live under its prefix.
    const { recordDisk } = await import('../sync/disk.ts?device=old-new');
    const legacyPages = pageStore(planningExtrasPrefix, isPlanningExtraKey, readPlanningExtra, planningExtrasPages.receivePages);
    const blocked = new Set<string>();
    const legacyBook = await legacyPages.loadBook('owner', recordDisk, blocked);
    assert.deepEqual(planningBindings(legacyBook), { version: 1, morningHabitId: habitA, eveningHabitId: habitB });
    assert.equal(blocked.size, 0);
    // A bindings-only phone quarantines the draft row on its own and keeps syncing bindings.
    const middle = await device('device=old-middle&noDrafts=1&extrasOnly=1');
    await sync(middle);
    assert.deepEqual([...middle.planningExtrasProtection('owner') ?? []], [key]);
    await middle.accessPlanningExtras('owner', book => bindRole(book, 'evening', null));
    await sync(middle);
    assert.equal(remote.rows.get(key)?.revision, 1);
    assert.deepEqual(JSON.parse(await middle.recordStorage.getItem(planningExtrasPrefix('owner') + '.protected') ?? 'null'), [key]);
    // That phone updated: its saved protection list (naming the draft) still loads, and the draft is read.
    await middle.detachRecords('owner');
    const upgraded = await device('device=old-middle&upgraded=1');
    await sync(upgraded);
    assert.deepEqual([...upgraded.planningExtrasProtection('owner') ?? []], []);
    assert.deepEqual(planningBindings(await upgraded.accessPlanningExtras('owner'))?.eveningHabitId, null);
    assert.deepEqual(planningDraft(await upgraded.accessPlanningDrafts('owner'), date), draft());
    // 3.6.0 caches the row opaquely; after updating, that cached revision must not count as read.
    const legacy = await device('device=old-36&noDrafts=1&noExtras=1');
    await sync(legacy);
    assert.deepEqual(JSON.parse(await legacy.recordStorage.getItem('account-sync/base/owner/' + key) ?? 'null')?.payload, draft());
    await legacy.detachRecords('owner');
    const fresh = await device('device=old-36');
    await sync(fresh);
    assert.deepEqual(planningDraft(await fresh.accessPlanningDrafts('owner'), date), draft());
    // A newer draft shape is quarantined per day: other days and the bindings keep working.
    const other = planningDraftKey('2026-12-22');
    remote.rows.set(other, { record_key: other, revision: 7, payload: { version: 2 } });
    await sync(fresh);
    assert.ok(fresh.planningDraftsProtection('owner')?.has(other));
    await assert.rejects(fresh.accessPlanningDrafts('owner', book =>
      putPlanningDraft(book, draft({ date: '2026-12-22', writeId: id(300) }), null)));
    await fresh.accessPlanningDrafts('owner', book => putPlanningDraft(book, draft({ dayKind: 'rest', writeId: id(301) }), id(100)));
    await sync(fresh);
    assert.equal((remote.rows.get(key)?.payload as PlanningDraft).dayKind, 'rest');
    assert.equal(remote.rows.get(other)?.revision, 7);
    assert.ok(remote.rows.get(planningBindingsKey));
  } finally { hooks.deregister(); }
});

test('a first task fetch paused offline is not an empty task list: nothing can be judged gone or saved over', () => {
  const some = [task(1, at(21))];
  assert.equal(draftTasksReady({ tasks: [], isPending: true, isError: false }), false);
  assert.equal(draftTasksReady({ tasks: [], isPending: false, isError: true }), false);
  assert.equal(draftTasksReady({ tasks: [], isPending: false, isError: false }), true);
  assert.equal(draftTasksReady({ tasks: some, isPending: false, isError: true }), true);
});
