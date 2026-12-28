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

import { BUCKET, keptUpdates, oldBundles } from './lib.mjs';
import { failed, service } from './service.mjs';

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
  for (;;) {
    const query = new URLSearchParams({
      select: 'id,platform,runtime_version', order: 'created_at.desc,id.desc', limit: String(PAGE), offset: String(rows.length),
    });
    const page = await readJson(await call('/rest/v1/app_updates?' + query), 'Reading the updates');
    if (!page.length) return rows;
    rows.push(...page);
  }
}

async function manifestsOf(call, rows) {
  const manifests = [];
  for (const row of rows) {
    const query = new URLSearchParams({ select: 'manifest', id: 'eq.' + row.id });
    const [found] = await readJson(await call('/rest/v1/app_updates?' + query), 'Reading update ' + row.id);
    if (!found) throw new Error(`Update ${row.id} is gone`);
    manifests.push(JSON.parse(found.manifest));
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

async function plan(call) {
  const rows = await updateRows(call);
  const manifests = await manifestsOf(call, keptUpdates(rows));
  const files = [];
  for (const folder of new Set(rows.map((row) => row.platform + '/' + row.runtime_version))) files.push(...await storedFiles(call, folder));
  return { files, old: oldBundles(files, manifests) };
}

/**
 * Deletes the old bundles through the Storage API, which removes the stored bytes too (SQL would not).
 * `expected` refuses any other number of files; null lists them without deleting.
 */
export async function prune(call, { expected, log = console.log }) {
  const { files, old } = await plan(call);
  log(`${files.length} files (${mb(files)}) are stored; ${old.length} old bundles (${mb(old)}) are no longer needed.`);
  if (expected === null) {
    for (const file of old) log('  ' + file.path);
    log('Dry run: nothing deleted.');
    return [];
  }
  if (expected !== undefined && expected !== old.length) throw new Error(`Expected ${expected} old bundles but found ${old.length}; nothing deleted`);
  for (let i = 0; i < old.length; i += 100) {
    await readJson(await call('/storage/v1/object/' + BUCKET, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefixes: old.slice(i, i + 100).map((file) => file.path) }),
    }), 'Deleting old bundles');
  }
  if (!old.length) return [];
  const after = await plan(call);
  if (after.old.length) throw new Error(`${after.old.length} old bundles are still stored`);
  log(`Deleted ${old.length} old bundles; ${after.files.length} files (${mb(after.files)}) remain.`);
  return old;
}

/** For after a publish: the update is out, so a failure here is only a warning. */
export async function pruneAfterPublish(call, log = console.log) {
  try {
    await prune(call, { log });
  } catch (error) {
    log('::warning::The update is published, but old bundles were not cleaned up: ' + (error instanceof Error ? error.message : String(error)));
  }
}

async function main(argv) {
  if (argv.length && !(argv.length === 2 && argv[0] === '--delete' && /^\d+$/.test(argv[1]))) throw new Error('Usage: prune.mjs [--delete <number of files>]');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error('Set SUPABASE_SERVICE_ROLE_KEY');
  const release = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../release.config.json'), 'utf8'));
  await prune(service(release.supabaseUrl.trim(), key), { expected: argv.length ? Number(argv[1]) : null });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error('::error::' + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
  });
}
