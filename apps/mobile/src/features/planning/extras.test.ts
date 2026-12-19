import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import {
  bindingConflict, bindRole, clearBindingConflict, exportPlanningExtras, importPlanningExtras, planningBindings,
  planningBindingsKey, planningExtrasPages, planningExtrasPrefix, type PlanningExtra, type PlanningExtrasBook,
} from './extras.ts';
import type { Change } from '../sync/pages.ts';
import { planningDraftsPrefix } from './draft.ts';

// Generic fixtures only. Never a real account's habit ids.
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const draftKey = 'dayframe-planning-drafts-v1/2026-12-20';
const row = (revision: number, payload: unknown) => ({ record_key: planningBindingsKey, revision, payload });
const bindings = (morningHabitId: string | null, eveningHabitId: string | null) =>
  ({ version: 1 as const, morningHabitId, eveningHabitId });

function memoryDevices() {
  return registerHooks({ resolve(specifier, context, next) {
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + new URL(context.parentURL!).search };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const device = new URL(context.parentURL!).searchParams.get('device');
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

test('independent edits merge', () => {
  clearBindingConflict();
  const { receivePages } = planningExtrasPages;
  const base: PlanningExtrasBook = new Map([[planningBindingsKey, { revision: 1, base: bindings(A, null) }]]);
  // This phone binds the evening while another one changed the morning.
  const local = bindRole(base, 'evening', B);
  const merged = receivePages(local, [row(2, bindings(C, null))], new Map());
  assert.deepEqual(planningBindings(merged), bindings(C, B));
  assert.equal(merged.get(planningBindingsKey)?.revision, 2);
  assert.deepEqual(bindingConflict(), []);
  // Concurrent different choices for one role keep the accepted remote one and ask again.
  const both = receivePages(bindRole(base, 'morning', B), [row(2, bindings(C, null))], new Map());
  assert.deepEqual(planningBindings(both), bindings(C, null));
  assert.equal(both.get(planningBindingsKey)?.pending, undefined);
  assert.deepEqual(bindingConflict(), ['morning']);
  // An unbind wins over a concurrent rebind, from either side.
  const cleared = receivePages(bindRole(base, 'morning', null), [row(2, bindings(C, null))], new Map());
  assert.deepEqual(planningBindings(cleared), bindings(null, null));
  // Never one habit in both roles: the valid remote pair stays.
  const collide = receivePages(bindRole(base, 'evening', C), [row(2, bindings(C, null))], new Map());
  assert.deepEqual(planningBindings(collide), bindings(C, null));
  clearBindingConflict();
  // A synthesized value is a fresh write without either side's write id.
  const stamped = new Map([[planningBindingsKey, { revision: 1, base: { ...bindings(A, null), writeId: 'old' } }]]);
  const rebased = receivePages(bindRole(stamped, 'evening', B), [row(2, { ...bindings(C, null), writeId: 'remote' })], new Map());
  assert.deepEqual(rebased.get(planningBindingsKey)?.pending, bindings(C, B));
});

test('lost acknowledgement preserves later edit', () => {
  const { receivePages, duringExchange } = planningExtrasPages;
  const start: PlanningExtrasBook = new Map([[planningBindingsKey, { revision: 1, base: bindings(null, null) }]]);
  const first = bindRole(start, 'morning', A);
  const sent = new Map<string, Change<PlanningExtra>>([[planningBindingsKey, {
    key: planningBindingsKey, revision: 1, value: planningBindings(first)!,
  }]]);
  // A second edit is saved while the first one's reply is still out.
  const second = duringExchange(first, bindRole(first, 'evening', B), sent);
  assert.deepEqual(second.get(planningBindingsKey)?.unconfirmed, bindings(A, null));
  // The reply is lost. The server echoes the first edit back as the accepted value.
  const after = receivePages(second, [row(2, bindings(A, null))], new Map());
  assert.deepEqual(planningBindings(after), bindings(A, B));
  assert.deepEqual(after.get(planningBindingsKey)?.pending, bindings(A, B));
  // Restart: the pending value is reloaded as unconfirmed and still wins over its own echo.
  const reloaded: PlanningExtrasBook = new Map([[planningBindingsKey, {
    revision: 2, base: bindings(A, null), pending: bindings(A, B), unconfirmed: bindings(A, B),
  }]]);
  const echoed = receivePages(reloaded, [row(3, bindings(A, B))], new Map());
  assert.equal(echoed.get(planningBindingsKey)?.pending, undefined);
  assert.deepEqual(planningBindings(echoed), bindings(A, B));
  // A backup import never replaces a local choice, including an explicit clear.
  const restored = importPlanningExtras(new Map(), planningBindingsKey, JSON.stringify({ ...bindings(A, B), writeId: 'w1' }));
  assert.deepEqual(planningBindings(restored), bindings(A, B));
  assert.equal(importPlanningExtras(cleared(), planningBindingsKey, JSON.stringify(bindings(A, B))).size, 1);
  assert.deepEqual(planningBindings(importPlanningExtras(cleared(), planningBindingsKey, JSON.stringify(bindings(A, B)))),
    bindings(null, null));
  assert.deepEqual(JSON.parse(exportPlanningExtras(restored)[planningBindingsKey]), bindings(A, B));
  function cleared() { return bindRole(new Map(), 'morning', null); }
});

test('unknown draft cannot block bindings', async () => {
  const hooks = memoryDevices();
  try {
    const api: typeof import('../sync/storage.ts') = await import('../sync/storage.ts?device=extras-draft');
    await api.bindRecords('owner', 'owner');
    const rows = new Map<string, { record_key: string; revision: number; payload: unknown }>();
    // A later version's evening draft is already on the account.
    rows.set(draftKey, { record_key: draftKey, revision: 4, payload: { version: 1, date: '2026-12-20', mitIds: [] } });
    const exchange: Parameters<typeof api.exchangeRecords>[1] = async (known, changes) => {
      for (const c of changes) {
        const revision = rows.get(c.key)?.revision ?? 0;
        if (c.revision === revision) rows.set(c.key, { record_key: c.key, revision: revision + 1, payload: c.value });
      }
      return [...rows.values()].filter(r => known[r.record_key] !== r.revision).slice(0, 48);
    };
    const sync = async () => { while (await api.exchangeRecords('owner', exchange)) { /* drain */ } };
    await sync();
    // Drafts route to their own book (B), which quarantines this malformed one; the bindings book never sees it.
    assert.deepEqual([...api.planningExtrasProtection('owner') ?? []], []);
    assert.deepEqual([...api.planningDraftsProtection('owner') ?? []], [draftKey]);
    assert.ok(api.planningExtrasSnapshot('owner'));
    await api.accessPlanningExtras('owner', book => bindRole(book, 'morning', A));
    await sync();
    assert.deepEqual(rows.get(planningBindingsKey)?.payload, bindings(A, null));
    // The quarantined draft is neither rewritten nor stored as a local page.
    assert.equal(rows.get(draftKey)?.revision, 4);
    assert.equal(await api.recordStorage.getItem(planningExtrasPrefix('owner') + draftKey), null);
    assert.equal(await api.recordStorage.getItem(planningDraftsPrefix('owner') + draftKey), null);
    // A newer bindings shape is quarantined on its own too, and cannot be edited over.
    rows.set(planningBindingsKey, row(9, { version: 2, roles: {} }));
    await sync();
    assert.ok(api.planningExtrasProtection('owner')?.has(planningBindingsKey));
    await assert.rejects(api.accessPlanningExtras('owner', book => bindRole(book, 'evening', B)));
    assert.equal(rows.get(planningBindingsKey)?.revision, 9);
  } finally { hooks.deregister(); }
});
