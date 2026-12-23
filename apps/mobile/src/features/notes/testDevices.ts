import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Two or more devices with the real account storage, in one process. Only AsyncStorage and the server are fakes.
type Storage = typeof import('../sync/storage.ts');
export type Exchange = Parameters<Storage['exchangeRecords']>[1];
export type Row = Awaited<ReturnType<Exchange>>[number];
export const owner = 'synthetic';

export function account() {
  const rows = new Map<string, Row>();
  const exchange: Exchange = async (known, changes) => {
    assert.ok(changes.length <= 24);
    for (const { key, revision, value } of changes) {
      assert.match(key, /^dayframe-[a-z0-9-]+(\/\d{4}-\d{2}-\d{2})?$/);
      if (revision === (rows.get(key)?.revision ?? 0)) {
        rows.set(key, { record_key: key, revision: revision + 1, payload: structuredClone(value) });
      }
    }
    return structuredClone([...rows.values()].filter(v => known[v.record_key] !== v.revision)
      .sort((a, b) => a.record_key < b.record_key ? -1 : 1).slice(0, 48));
  };
  return { rows, exchange };
}

const memory = 'data:text/javascript,' + encodeURIComponent(
  'export const rows = new Map(), scans = [];' +
  'const fault = (at, notes) => { if (notes && rows.get("fault") === at) throw Error("disk full " + at) };' +
  'export default {' +
  ' getAllKeys: async () => { scans.push(1); return [...rows.keys()] },' +
  ' multiGet: async keys => keys.map(k => [k, rows.get(k) ?? null]),' +
  ' multiSet: async pairs => {' +
  '   const notes = pairs.some(([k]) => k.includes("local/notes-v1/"));' +
  '   fault("before", notes); pairs.forEach(([k,v]) => rows.set(k,v)); fault("after", notes);' +
  ' }, multiRemove: async keys => keys.forEach(k => rows.delete(k))' +
  '};',
);

/** Call once per test file, before the first `device`. Returns the undo. */
export function memoryDisks() {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const source = new URL(context.parentURL!);
    if (specifier === '@react-native-async-storage/async-storage') {
      return { shortCircuit: true, url: memory + '#' + source.searchParams.get('device') };
    }
    if (specifier === './disk.ts') {
      const target = next(specifier, context);
      return { ...target, url: target.url + source.search };
    }
    // An app from before 자유노트: the key means nothing to it.
    if (specifier === '../notes/state.ts' && source.searchParams.has('legacy')) {
      const url = next(specifier, context).url;
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export * from "' + url + '"; import { notePages as p } from "' + url +
        '"; export const notePages = { ...p, matches: () => false, loadBook: async () => new Map() };') };
    }
    return next(specifier, context);
  } });
  return () => hooks.deregister();
}

let boot = 0;
/** The same name again is the same phone after the app was killed: only what reached its disk is there. */
export async function device(name: string, { legacy = false, bind = true } = {}) {
  const storage: Storage = await import('../sync/storage.ts?device=' + name + '&boot=' + boot++ + (legacy ? '&legacy' : ''));
  const disk: { rows: Map<string, string>; scans: number[] } = await import(memory + '#' + name);
  if (bind) await storage.bindRecords(owner, owner);
  return {
    ...storage, disk,
    read: () => storage.accessNotes(owner),
    sync: async (exchange: Exchange) => {
      for (let i = 0; i < 64; i++) if (!await storage.exchangeRecords(owner, exchange)) return;
      assert.fail('The exchange did not settle');
    },
  };
}
export type Device = Awaited<ReturnType<typeof device>>;
