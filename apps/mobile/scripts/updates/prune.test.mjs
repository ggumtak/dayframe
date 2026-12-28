import assert from 'node:assert/strict';
import { test } from 'node:test';

import { carriesManifest, keptUpdates, oldBundles } from './lib.mjs';
import { prune, pruneAfterPublish } from './prune.mjs';
import { service } from './service.mjs';

const url = (path) => 'https://project.supabase.co/storage/v1/object/public/app-updates/' + path;
const row = (id, runtime_version, platform = 'android') => ({ id, platform, runtime_version });
const manifest = (bundle, ...assets) => ({ launchAsset: { url: url(bundle) }, assets: assets.map((path) => ({ url: url(path) })) });
const file = (path, size = 10) => ({ path, size });

test('the newest two updates of every platform and runtime are kept, in the order they are served', () => {
  const rows = [row('a3', 'a'), row('b1', 'b'), row('a2', 'a'), row('i1', 'a', 'ios'), row('a1', 'a'), row('a0', 'a')];
  assert.deepEqual(keptUpdates(rows).map((kept) => kept.id), ['a3', 'b1', 'a2', 'i1']);
  assert.deepEqual(keptUpdates([row('only', 'a')]).map((kept) => kept.id), ['only']);
  assert.deepEqual(keptUpdates([]), []);
  assert.throws(() => keptUpdates([{ id: 'x', platform: 'android' }]), /Unexpected update row/);
});

test('only bundles no kept update uses are old', () => {
  const files = ['a/new.hbc', 'a/before.hbc', 'a/old.hbc', 'a/shared.png', 'a/old.png', 'a/old.ttf'].map((path) => file(path));
  const kept = [manifest('a/new.hbc', 'a/shared.png'), manifest('a/before.hbc', 'a/shared.png')];
  assert.deepEqual(oldBundles(files, kept).map((old) => old.path), ['a/old.hbc']);
  // The code went back to an earlier state: both kept updates use the same old bundle.
  assert.deepEqual(oldBundles(files, [manifest('a/old.hbc'), manifest('a/old.hbc')]).map((old) => old.path), ['a/new.hbc', 'a/before.hbc']);
});

test('nothing is chosen when a kept update does not match what is stored', () => {
  assert.throws(() => oldBundles([file('a/old.hbc')], [manifest('a/new.hbc')]), /not stored/);
  assert.throws(() => oldBundles([file('a/new.hbc')], [manifest('a/new.hbc', 'a/gone.png')]), /not stored/);
  assert.throws(() => oldBundles([file('a/new.hbc')], [{ launchAsset: { url: 'https://elsewhere/new.hbc' }, assets: [] }]), /outside the bucket/);
  for (const path of ['a/../a/new.hbc', 'x/storage/v1/object/public/app-updates/a/new.hbc', 'a/new.hbc?x', 'a//new.hbc', 'a/%6eew.hbc']) {
    assert.throws(() => oldBundles([file('a/new.hbc'), file(path)], [manifest(path)]), /outside the bucket/, path);
  }
  const hidden = { launchAsset: { url: 'https://project.supabase.co/x/a/live.hbc#/storage/v1/object/public/app-updates/a/new.hbc' }, assets: [] };
  assert.throws(() => oldBundles([file('a/new.hbc'), file('a/live.hbc')], [hidden]), /outside the bucket/);
});

test('a reply counts only when it is whole and carries the manifest itself', () => {
  const whole = reply('{"id":"1"}');
  assert.equal(carriesManifest(whole, '{"id":"1"}'), true);
  for (const body of ['', whole.slice(0, -4), whole.slice(0, -8), whole.replace('manifest', 'other'), '{"id":"1"}']) assert.equal(carriesManifest(body, '{"id":"1"}'), false, body);
  assert.equal(carriesManifest(whole, '{"id":"2"}'), false);
});

const reply = (body) => `--b\r\ncontent-disposition: form-data; name="manifest"\r\n\r\n${body}\r\n--b--\r\n`;

/** Storage and app_updates over the paths the script calls. `updates` are newest first: [id, runtime, bundle, ...assets]. */
function project(updates, extra = [], page = 2) {
  const stored = new Set([...updates.flatMap(([, runtime, ...names]) => names.map((name) => `android/${runtime}/${name}`)), ...extra]);
  const calls = [];
  const call = async (path, init = {}) => {
    const method = init.method ?? 'GET', body = init.body ? JSON.parse(init.body) : null;
    calls.push(method + ' ' + path.split('?')[0]);
    if (path.startsWith('/rest/v1/app_updates?')) {
      const query = new URLSearchParams(path.split('?')[1]), id = query.get('id')?.slice(3);
      if (id) {
        const [, runtime, ...names] = updates.find((update) => update[0] === id);
        const [bundle, ...assets] = names.map((name) => `android/${runtime}/${name}`);
        return Response.json([{ manifest: JSON.stringify(manifest(bundle, ...assets)) }]);
      }
      assert.equal(query.get('order'), 'created_at.desc,id.desc');
      const from = Number(query.get('offset'));
      // The server may answer fewer rows than asked for.
      return Response.json(updates.slice(from, from + page).map(([update, runtime]) => row(update, runtime)),
        { headers: { 'content-range': `${from}-${from + page - 1}/${updates.length}` } });
    }
    if (path === '/storage/v1/object/list/app-updates') {
      const names = [...stored].filter((name) => name.startsWith(body.prefix + '/')).sort().map((name) => name.slice(body.prefix.length + 1));
      return Response.json([{ name: 'folder', id: null, metadata: null }, ...names.map((name) => ({ name, id: name, metadata: { size: 10 } }))]
        .slice(body.offset, body.offset + page));
    }
    assert.equal(method + ' ' + path, 'DELETE /storage/v1/object/app-updates');
    for (const name of body.prefixes) stored.delete(name);
    return Response.json(body.prefixes.map((name) => ({ name })));
  };
  const ask = async (platform, runtime) => {
    const [, , bundle, ...assets] = updates.find((update) => update[1] === runtime);
    return { status: 200, body: reply(JSON.stringify(manifest(`android/${runtime}/${bundle}`, ...assets.map((name) => `android/${runtime}/${name}`)))) };
  };
  return { call, ask, calls, stored, deletes: () => calls.filter((line) => line.startsWith('DELETE')).length };
}

const several = () => project([
  ['a4', 'a', '4.hbc', 'x.png'], ['b1', 'b', '1.hbc', 'x.png'], ['a3', 'a', '3.hbc', 'x.png'], ['a2', 'a', '2.hbc', 'x.png', 'y.png'], ['a1', 'a', '1.hbc', 'x.png'],
], ['android/unknown/1.hbc']);
const log = () => {};

test('a dry run deletes nothing', async () => {
  const at = several(), before = [...at.stored], lines = [];
  await prune(at.call, at.ask, { expected: null, log: (line) => lines.push(line) });
  assert.deepEqual([...at.stored], before);
  assert.equal(at.deletes(), 0);
  assert.deepEqual(lines.slice(1), ['  android/a/1.hbc', '  android/a/2.hbc', 'Dry run: nothing deleted.']);
});

test('old bundles go across pages; assets, other runtimes and folders without an update stay', async () => {
  const at = several(), before = [...at.stored];
  await prune(at.call, at.ask, { expected: 2, log });
  assert.deepEqual([...at.stored], before.filter((path) => path !== 'android/a/1.hbc' && path !== 'android/a/2.hbc'));
  // Again: nothing is left to do.
  assert.deepEqual(await prune(at.call, at.ask, { log }), []);
  assert.equal(at.deletes(), 1);
});

test('another number of files than expected deletes nothing', async () => {
  const at = several();
  await assert.rejects(prune(at.call, at.ask, { expected: 3, log }), /Expected 3 old bundles but found 2/);
  assert.equal(at.deletes(), 0);
});

const phone = (t, at) => t.mock.method(globalThis, 'fetch', async (address, init) => {
  assert.equal(address, 'https://project/manifest');
  return new Response((await at.ask(init.headers['expo-platform'], init.headers['expo-runtime-version'])).body);
});

test('after a publish every failure is only a warning, and a failed read deletes nothing', async (t) => {
  phone(t, several());
  for (const what of ['/rest/v1/app_updates?select=id%2C', '/rest/v1/app_updates?select=manifest', '/storage/v1/object/list', '/storage/v1/object/app-updates']) {
    const at = several(), before = [...at.stored], lines = [];
    const failing = async (path, init) => path.startsWith(what) ? new Response('{"message":"no"}', { status: 500 }) : at.call(path, init);
    await pruneAfterPublish(failing, 'https://project/manifest', 'a4', (line) => lines.push(line));
    assert.match(lines.at(-1), /^::warning::The update is published, but .*HTTP 500/, what);
    assert.deepEqual([...at.stored], before, what);
  }
  const lines = [];
  await pruneAfterPublish(async () => { throw new Error('offline'); }, 'https://project/manifest', 'a4', (line) => lines.push(line));
  assert.match(lines[0], /^::warning::.*offline$/);
});

test('an update that is out but missing from the list stops the cleanup', async (t) => {
  const at = several(), lines = [];
  phone(t, at);
  await pruneAfterPublish(at.call, 'https://project/manifest', 'a5', (line) => lines.push(line));
  assert.match(lines[0], /^::warning::.*a5 is not among the newest$/);
  await pruneAfterPublish(at.call, 'https://project/manifest', 'a2', (line) => lines.push(line));
  assert.match(lines[1], /^::warning::/);
  assert.equal(at.deletes(), 0);
  await pruneAfterPublish(at.call, 'https://project/manifest', 'a4', log);
  assert.equal(at.deletes(), 1);
});

test('a list that changes, repeats or ends early while it is read deletes nothing', async () => {
  const change = (match, answer) => async () => {
    const at = several();
    const call = async (path, init) => path.startsWith(match) && !path.includes('select=manifest') ? answer(await at.call(path, init), path, init) : at.call(path, init);
    await assert.rejects(prune(call, at.ask, { log }), /incomplete|changed/);
    assert.equal(at.deletes(), 0);
  };
  const rows = '/rest/v1/app_updates', files = '/storage/v1/object/list';
  const list = (value, total) => Response.json(value, { headers: total ? { 'content-range': '0-1/' + total } : {} });
  await change(rows, async (response) => list(await response.json()))();
  await change(rows, async (response, path) => list(path.includes('offset=0') ? await response.json() : [], 5))();
  await change(rows, async (response, path) => list(path.includes('offset=4') ? [row('a4', 'a')] : await response.json(), 5))();
  await change(rows, async (response, path) => list(await response.json(), path.includes('offset=0') ? 5 : 3))();
  // One row fewer while it was read, without a repeated row.
  await change(rows, async (response, path) => list(await response.json(), path.includes('offset=0') ? 6 : 5))();
  let first = true;
  await change(files, async (response, path, init) => {
    const page = await response.json();
    if (JSON.parse(init.body).offset !== 2 || !first) return Response.json(page);
    first = false;
    return Response.json([{ name: '1.hbc', id: '1', metadata: { size: 10 } }, ...page]);
  })();
});

test('one stale list of files deletes nothing', async () => {
  const at = several();
  let stale = true;
  const call = async (path, init) => {
    const response = await at.call(path, init);
    if (!path.startsWith('/storage/v1/object/list') || !stale || !JSON.parse(init.body).prefix.endsWith('/a')) return response;
    const page = await response.json();
    if (page.length) return Response.json(page);
    stale = false;
    return Response.json([{ name: 'gone.hbc', id: 'gone', metadata: { size: 10 } }]);
  };
  await assert.rejects(prune(call, at.ask, { expected: 3, log }), /changed while they were read/);
  assert.equal(at.deletes(), 0);
});

test('it gives up after five minutes', async () => {
  const slow = several();
  let clock = 0;
  await assert.rejects(prune(slow.call, async (...args) => { clock += 200_000; return slow.ask(...args); }, { log, now: () => clock }), /too long/);
  assert.equal(slow.deletes(), 0);
  const at = several();
  let time = 0;
  await assert.rejects(prune((...args) => { time += 60_000; return at.call(...args); }, at.ask, { log, now: () => time }), /too long/);
  assert.equal(at.deletes(), 0);
});

test('the key is not repeated in an error and does not follow a redirect', async (t) => {
  assert.throws(() => service('https://project.supabase.co', 'secret\nkey'), (error) => !error.message.includes('secret'));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (address, init) => { requests.push([address, init.redirect, init.headers.apikey]); return Response.json([]); });
  await service('https://project.supabase.co/', 'sb_secret_a-b.c')('/x', { headers: { Prefer: 'y' } });
  assert.deepEqual(requests, [['https://project.supabase.co/x', 'error', 'sb_secret_a-b.c']]);
});

test('nothing goes while phones are given another update than the newest of the list', async () => {
  const at = several();
  // The list is behind: it does not have the update that is out.
  const newer = project([['a5', 'a', '5.hbc'], ['a4', 'a', '4.hbc'], ['b1', 'b', '1.hbc']]);
  await assert.rejects(prune(at.call, newer.ask, { expected: 2, log }), /does not serve the newest update of a/);
  await assert.rejects(prune(at.call, async () => ({ status: 503, body: '' }), { expected: 2, log }), /does not serve/);
  assert.equal(at.deletes(), 0);
});

test('a deletion that Storage reports differently is a failure', async () => {
  const at = several();
  const call = async (path, init) => {
    const response = await at.call(path, init);
    return init?.method === 'DELETE' ? Response.json((await response.json()).slice(1)) : response;
  };
  await assert.rejects(prune(call, at.ask, { log }), /Asked to delete 2 files, but 1 were deleted/);
});
