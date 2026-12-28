#!/usr/bin/env node
// Deletes the bundles of old over-the-air updates from Storage (README.md in this folder, "Storage").
//
//   node scripts/updates/prune.mjs                 lists what would go and deletes nothing
//   node scripts/updates/prune.mjs --delete <n>    deletes, only if exactly n files would go
//
// Environment: SUPABASE_SERVICE_ROLE_KEY. publish.mjs runs the same rule after each publish.
// app_updates rows and every file that is not a bundle stay. Whatever cannot be read stops it before it deletes.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUCKET, carriesManifest, keptUpdates, manifestUrlFor, oldBundles } from './lib.mjs';
import { askManifest, failed, service } from './service.mjs';

const PAGE = 1000;
const mb = (files) => (files.reduce((sum, file) => sum + file.size, 0) / 1e6).toFixed(0) + ' MB';

async function readJson(response, what) {
  if (!response.ok) throw await failed(response, what);
  const value = await response.json();
  if (!Array.isArray(value)) throw new Error(what + ': unexpected answer');
  return value;
}

/** Every update, the one the manifest endpoint serves first within its platform and runtime. */
async function updateRows(call) {
  const rows = [];
  let first = null;
  for (;;) {
    const query = new URLSearchParams({
      select: 'id,platform,runtime_version', order: 'created_at.desc,id.desc', limit: String(PAGE), offset: String(rows.length),
    });
    const response = await call('/rest/v1/app_updates?' + query, { headers: { Prefer: 'count=exact' } });
    const page = await readJson(response, 'Reading the updates');
    const total = Number(response.headers.get('content-range')?.split('/')[1] || NaN);
    first ??= total;
    if (total !== first) throw new Error('The list of updates changed while it was read');
    rows.push(...page);
    if (rows.length === total) break;
    // A missing or repeated row would make an older update look like one of the newest two, or hide one.
    if (!page.length || !(rows.length < total)) throw new Error('The list of updates is incomplete');
  }
  if (new Set(rows.map((row) => row.id)).size !== rows.length) throw new Error('The list of updates changed while it was read');
  return rows;
}

async function manifestsOf(call, rows) {
  const manifests = [];
  for (const row of rows) {
    const query = new URLSearchParams({ select: 'manifest', id: 'eq.' + row.id });
    const [found] = await readJson(await call('/rest/v1/app_updates?' + query), 'Reading update ' + row.id);
    if (!found) throw new Error(`Update ${row.id} is gone`);
    manifests.push(found.manifest);
  }
  return manifests;
}

/** The files stored for one runtime. Runtimes without an update are never listed, so nothing of theirs can go. */
async function storedFiles(call, folder) {
  const files = [];
  for (let offset = 0; ;) {
    const page = await readJson(await call('/storage/v1/object/list/' + BUCKET, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: folder, limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
    }), 'Listing ' + folder);
    if (!page.length) return files;
    offset += page.length;
    // A folder has no id.
    for (const file of page) if (file.id) files.push({ path: folder + '/' + file.name, size: Number(file.metadata?.size ?? 0) });
  }
}

async function plan(call, ask, served) {
  const rows = await updateRows(call);
  const kept = keptUpdates(rows);
  if (served && !kept.some((row) => row.id === served)) throw new Error(`Update ${served} is not among the newest`);
  const manifests = await manifestsOf(call, kept);
  // What phones are given right now has to be the newest update of this list, for every runtime.
  const asked = new Set();
  for (const [i, { platform, runtime_version: runtime }] of kept.entries()) {
    if (asked.has(platform + '/' + runtime)) continue;
    asked.add(platform + '/' + runtime);
    const { status, body } = await ask(platform, runtime);
    if (status !== 200 || !carriesManifest(body, manifests[i])) throw new Error(`The endpoint does not serve the newest update of ${runtime}`);
  }
  const files = [];
  for (const folder of new Set(rows.map((row) => row.platform + '/' + row.runtime_version))) files.push(...await storedFiles(call, folder));
  if (new Set(files.map((file) => file.path)).size !== files.length) throw new Error('The list of files changed while it was read');
  return { files, old: oldBundles(files, manifests.map((manifest) => JSON.parse(manifest))) };
}

/**
 * Deletes the old bundles through the Storage API, which removes the stored bytes too (SQL would not).
 * `expected` refuses any other number of files; null lists them without deleting. `served` is an update that has
 * to be among the kept ones. After five minutes it makes no further request.
 */
export async function prune(request, askEndpoint, { expected, served, log = console.log, now = Date.now }) {
  const deadline = now() + 5 * 60_000;
  const inTime = (send) => async (...args) => {
    if (now() > deadline) throw new Error('This takes too long');
    return send(...args);
  };
  const call = inTime(request), ask = inTime(askEndpoint);
  const { files, old } = await plan(call, ask, served);
  log(`${files.length} files (${mb(files)}) are stored; ${old.length} old bundles (${mb(old)}) are no longer needed.`);
  if (expected === null) {
    for (const file of old) log('  ' + file.path);
    log('Dry run: nothing deleted.');
    return [];
  }
  if (expected !== undefined && expected !== old.length) throw new Error(`Expected ${expected} old bundles but found ${old.length}; nothing deleted`);
  if (!old.length) return [];
  // The same answer twice, so that one stale list never decides.
  const again = await plan(call, ask, served);
  if (again.old.map((file) => file.path).join() !== old.map((file) => file.path).join()) throw new Error('The old bundles changed while they were read; nothing deleted');
  for (let i = 0; i < old.length; i += 100) {
    const names = old.slice(i, i + 100).map((file) => file.path);
    const gone = await readJson(await call('/storage/v1/object/' + BUCKET, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: names }),
    }), 'Deleting old bundles');
    if (gone.map((file) => file.name).sort().join() !== names.sort().join()) throw new Error(`Asked to delete ${names.length} files, but ${gone.length} were deleted`);
  }
  const after = await plan(call, ask, served);
  if (after.old.length) throw new Error(`${after.old.length} old bundles are still stored`);
  log(`Deleted ${old.length} old bundles; ${after.files.length} files (${mb(after.files)}) remain.`);
  return old;
}

/** For after the update `served` is published and confirmed served: it is out, so a failure here is only a warning. */
export async function pruneAfterPublish(call, updateUrl, served, log = console.log) {
  try {
    await prune(call, (platform, runtime) => askManifest(updateUrl, platform, runtime), { served, log });
  } catch (error) {
    log('::warning::The update is published, but old bundles were not cleaned up: ' + (error instanceof Error ? error.message : String(error)));
  }
}

async function main(argv) {
  if (argv.length && !(argv.length === 2 && argv[0] === '--delete' && /^\d+$/.test(argv[1]))) throw new Error('Usage: prune.mjs [--delete <number of files>]');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error('Set SUPABASE_SERVICE_ROLE_KEY');
  const release = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../release.config.json'), 'utf8'));
  const updateUrl = manifestUrlFor(release.supabaseUrl);
  await prune(service(release.supabaseUrl.trim(), key), (platform, runtime) => askManifest(updateUrl, platform, runtime), { expected: argv.length ? Number(argv[1]) : null });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error('::error::' + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
  });
}
