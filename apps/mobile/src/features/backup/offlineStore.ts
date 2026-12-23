import type { QueryClient } from '@tanstack/react-query';

import type { BackupServerData } from './format.ts';
import { additions, assertOwner, cachedData, countRows, emptyData, mergeSnapshots, showTransfer, tables } from './offlineData.ts';
import { type CompletionArchive, historyKey, transferKey } from './offlineHistory.ts';

interface Disk {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

interface Manifest {
  revision: number;
  slot: 0 | 1;
  pages: number;
  pending: boolean;
  historyStart: number;
  historyEnd: number;
}

// Never replace the active copy in place. Pages are bounded independently of Android's per-row limit.
// The small manifest is the sole commit point, so a killed write can be retried from the original file.
async function write(
  disk: Disk, key: string, previous: Manifest | null, data: BackupServerData, pending: boolean, guard: () => void,
) {
  const slot = previous?.slot === 0 ? 1 : 0;
  let pages = 0;
  let historyStart = 0;
  let historyEnd = 0;
  try {
    if (data.profile) {
      guard();
      await disk.setItem(key + '/' + slot + '/' + pages++, JSON.stringify(['profile', data.profile]));
    }
    for (const table of tables) {
      if (table === 'task_completions') historyStart = pages;
      let parts: string[] = [];
      let length = 0;
      const flush = async () => {
        guard();
        await disk.setItem(key + '/' + slot + '/' + pages++, '["' + table + '",[' + parts.join(',') + ']]');
        parts = [];
        length = 0;
      };
      for (const row of data[table]) {
        const raw = JSON.stringify(row);
        if (parts.length && length + raw.length > 120_000) await flush();
        parts.push(raw);
        length += raw.length + 1;
      }
      if (parts.length) await flush();
      if (table === 'task_completions') historyEnd = pages;
    }
  } catch (error) {
    // Nothing points at these pages yet. Left behind on a full disk, they would keep every later save from fitting.
    const unused = Array.from({ length: pages }, (_, i) => key + '/' + slot + '/' + i);
    await disk.multiRemove(unused).catch(() => {});
    throw error;
  }
  guard();
  const revision = (previous?.revision ?? 0) + 1;
  await disk.setItem(key, JSON.stringify({ revision, slot, pages, pending, historyStart, historyEnd } satisfies Manifest));
  if (previous?.pages) {
    const obsolete = Array.from({ length: previous.pages }, (_, i) => key + '/' + previous.slot + '/' + i);
    await disk.multiRemove(obsolete).catch(() => {});
  }
}

type Mode = 'all' | 'startup' | 'history';

async function read(disk: Disk, owner: string, mode: Mode) {
  const data = emptyData();
  const key = transferKey(owner);
  const raw = await disk.getItem(key);
  if (raw === null) return { manifest: null, data };
  const manifest: Manifest = JSON.parse(raw);
  const damaged = new Error('이 기기에 보관한 자료를 읽지 못했습니다. 원본 파일을 보관해 주세요.');
  if (!Number.isSafeInteger(manifest.revision) || ![0, 1].includes(manifest.slot)
    || !Number.isSafeInteger(manifest.pages) || manifest.pages < 0
    || !Number.isInteger(manifest.historyStart) || !Number.isInteger(manifest.historyEnd)
    || manifest.historyStart < 0 || manifest.historyEnd < manifest.historyStart || manifest.historyEnd > manifest.pages) throw damaged;
  const end = mode === 'history' ? manifest.historyEnd : manifest.pages;
  for (let i = mode === 'history' ? manifest.historyStart : 0; i < end; i++) {
    // A large archive is newest first. Open the remaining pages only for an older day or a manual operation.
    if (mode === 'startup' && i > manifest.historyStart && i < manifest.historyEnd) continue;
    const page = await disk.getItem(key + '/' + manifest.slot + '/' + i);
    if (!page) throw damaged;
    const entry = JSON.parse(page);
    if (entry[0] === 'profile') {
      data.profile = entry[1];
      continue;
    }
    const [table, rows] = entry as [typeof tables[number], unknown[]];
    if (!tables.includes(table) || !Array.isArray(rows)) throw damaged;
    const dest: unknown[] = data[table];
    for (const row of rows) dest.push(row);
  }
  assertOwner(owner, data);
  return { manifest, data };
}

/** Serialized reads and writes also protect a startup read from a manual restore on the same account. */
export function createOfflineStore(disk: Disk, client: QueryClient, claimed: () => string | null) {
  let queue = Promise.resolve();
  const versions = new WeakMap<BackupServerData, number>();
  let detach: (() => void) | undefined;
  function display(owner: string, data: BackupServerData, loadOlder?: () => Promise<void>) {
    detach?.();
    detach = showTransfer(client, owner, data, claimed, loadOlder);
  }
  function run<T>(owner: string, action: (
    state: Awaited<ReturnType<typeof read>>, save: (next: BackupServerData, pending: boolean) => Promise<void>,
  ) => T | Promise<T>, mode: Mode = 'all'): Promise<T> {
    const guard = () => {
      if (!owner || owner !== claimed()) throw new Error('owner');
    };
    const result = queue.then(async () => {
      guard();
      const state = await read(disk, owner, mode);
      guard();
      return action(state, async (next, pending) => {
        assertOwner(owner, next);
        await write(disk, transferKey(owner), state.manifest, next, pending, guard);
        guard();
      });
    });
    queue = result.then(() => {}, () => {});
    return result;
  }

  return {
    offlineSnapshot: (owner: string, purpose: 'backup' | 'restore' = 'backup') =>
      run(owner, ({ data }) => mergeSnapshots(cachedData(client, owner, purpose), data)),
    pendingRestore: (owner: string) => run(owner, ({ data, manifest }) => {
      if (!manifest?.pending) return null;
      versions.set(data, manifest.revision);
      return data;
    }),
    hydrateTransfer: (owner: string) => run(owner, ({ data, manifest }) => {
      if (!manifest) return;
      let loading: Promise<void> | undefined;
      const loadOlder = () => loading ??= run(owner, (next) => {
        if (next.manifest?.revision !== manifest.revision) return;
        client.setQueryData<CompletionArchive>(historyKey, { rows: next.data.task_completions });
      }, 'history');
      display(owner, data, manifest.historyEnd > manifest.historyStart + 1 ? loadOlder : undefined);
    }, 'startup'),
    stageOffline: (owner: string, incoming: BackupServerData) => run(owner, async ({ data, manifest }, save) => {
      assertOwner(owner, incoming);
      const current = mergeSnapshots(cachedData(client, owner, 'restore'), data);
      const diff = additions(current, incoming);
      const added = countRows(diff);
      // Even a currently cached completion can disappear on restart. The server has no history-write API.
      const next = mergeSnapshots(data, { ...diff, task_completions: incoming.task_completions });
      const pending = !!manifest?.pending || added > diff.task_completions.length;
      if (added || diff.profile || next.task_completions.length !== data.task_completions.length) await save(next, pending);
      display(owner, next);
      return { added, skipped: countRows(incoming) - added };
    }),
    // Never acknowledge a newer import using an older server response.
    clearPendingRestore: (owner: string, sent: BackupServerData) => run(owner, async ({ data, manifest }, save) => {
      if (!manifest?.pending) return;
      assertOwner(owner, sent);
      if (versions.get(sent) !== manifest.revision) throw new Error('changed');
      const archive = { ...emptyData(), task_completions: data.task_completions };
      await save(archive, false);
      display(owner, archive);
    }),
  };
}
