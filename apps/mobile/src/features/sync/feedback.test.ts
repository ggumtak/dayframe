import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

import {
  feedbackDomain, feedbackKey, parseFeedbacks, resolveFeedbackCopy, rewriteFeedback, type ScheduleFeedback, writeFeedback,
} from '../../../../../packages/shared/scheduleFeedback.ts';
import { mergeDevice } from '../backup/device.ts';

type Storage = typeof import('./storage.ts');
type Disk = { data: Map<string, string>; fail?: (key: string) => boolean };
const disks: Record<string, Disk> = {};
Object.assign(globalThis, { feedbackDisks: disks });

// One isolated module per simulated device or restart. `released` runs the 3.6.0 mirror and merger.
const released = '5d5dd7094f51a11d1842fd243e571edc022a3773';
const sources = new Map<string, string>();
const hooks = registerHooks({
  load(url, context, next) {
    const { pathname, searchParams } = new URL(url);
    const file = /\/sync\/((?:storage|records)\.ts)$/.exec(pathname)?.[1];
    if (!file || !searchParams.has('released')) return next(url, context);
    if (!sources.has(file)) {
      sources.set(file, execFileSync('git', ['show', released + ':apps/mobile/src/features/sync/' + file],
        { cwd: new URL('.', import.meta.url), encoding: 'utf8' }));
    }
    return { format: 'module-typescript', shortCircuit: true, source: sources.get(file)! };
  },
  resolve(specifier, context, next) {
    const parent = context.parentURL?.startsWith('file:') ? new URL(context.parentURL) : undefined;
    if (specifier === './disk.ts' || (specifier === './records.ts' && parent?.searchParams.has('released'))) {
      const target = next(specifier, context);
      return { ...target, url: target.url + parent!.search };
    }
    if (specifier !== '@react-native-async-storage/async-storage') return next(specifier, context);
    const device = parent!.searchParams.get('device') ?? 'none';
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
      const disk = globalThis.feedbackDisks['${device}'] ??= { data: new Map() };
      const check = keys => { if (disk.fail && keys.some(disk.fail)) throw Error('disk full'); };
      export default {
        getAllKeys: async () => [...disk.data.keys()],
        multiGet: async keys => keys.map(k => [k, disk.data.get(k) ?? null]),
        multiSet: async pairs => { check(pairs.map(p => p[0])); pairs.forEach(([k, v]) => disk.data.set(k, v)); },
        multiRemove: async keys => { check(keys); keys.forEach(k => disk.data.delete(k)); },
        getItem: async k => disk.data.get(k) ?? null,
        setItem: async (k, v) => { check([k]); disk.data.set(k, v); },
        removeItem: async k => { check([k]); disk.data.delete(k); },
      };`) + '#' + device };
  },
});
after(() => hooks.deregister());

const day = '2026-12-23', key = feedbackKey(day);
let runs = 0;

function server() {
  type Row = { record_key: string; revision: number; payload: ScheduleFeedback };
  const rows = new Map<string, Row>();
  const exchange = (reply: 'ok' | 'lost' | 'unsent' = 'ok') => async (known: Record<string, number>, changes: { key: string; revision: number; value: unknown }[]) => {
    if (reply === 'unsent') throw Error('offline');
    assert.ok(changes.length <= 24);
    for (const change of changes) {
      const revision = rows.get(change.key)?.revision ?? 0;
      if (revision === change.revision) {
        rows.set(change.key, { record_key: change.key, revision: revision + 1, payload: structuredClone(change.value) as ScheduleFeedback });
      }
    }
    if (reply === 'lost') throw Error('lost reply');
    return [...rows.values()].filter(row => (known[row.record_key] ?? 0) !== row.revision)
      .sort((a, b) => a.record_key < b.record_key ? -1 : 1).slice(0, 48).map(row => structuredClone(row));
  };
  return { rows, exchange, get text() { return rows.get(key)?.payload; } };
}

async function phone(name: string, owner = 'a', previous: string | null = null, query = '') {
  let storage: Storage = await import('./storage.ts?device=' + name + '&run=' + ++runs + query);
  await storage.bindRecords(owner, previous);
  const self = {
    get storage() { return storage; },
    disk: () => disks[name],
    async restart(next = owner, from: string | null = owner, nextQuery = '') {
      storage = await import('./storage.ts?device=' + name + '&run=' + ++runs + nextQuery);
      await storage.bindRecords(next, from);
    },
    async read(date = day) {
      return parseFeedbacks(JSON.parse(await storage.recordStorage.getItem(feedbackDomain) ?? '{}'))[date];
    },
    // The editor saves against the text it last showed.
    async type(content: string, date = day, expected?: string) {
      const map = parseFeedbacks(JSON.parse(await storage.recordStorage.getItem(feedbackDomain) ?? '{}'));
      await storage.recordStorage.setItem(feedbackDomain, JSON.stringify(writeFeedback(map, date, content, expected ?? map[date]?.content ?? '')));
    },
    async change(edit: (map: ReturnType<typeof parseFeedbacks>) => ReturnType<typeof parseFeedbacks>) {
      const map = parseFeedbacks(JSON.parse(await storage.recordStorage.getItem(feedbackDomain) ?? '{}'));
      await storage.recordStorage.setItem(feedbackDomain, JSON.stringify(edit(map)));
    },
    async sync(host: ReturnType<typeof server>, reply?: 'lost' | 'unsent') {
      if (reply) { await assert.rejects(storage.exchangeRecords(owner, host.exchange(reply))); return; }
      for (let i = 0; i < 8; i++) if (!await storage.exchangeRecords(owner, host.exchange())) return;
      assert.fail('sync did not settle');
    },
  };
  return self;
}
const device = (label: string) => label + '-' + ++runs;
const settle = async (host: ReturnType<typeof server>, ...phones: Awaited<ReturnType<typeof phone>>[]) => {
  for (let i = 0; i < 3; i++) for (const p of phones) await p.sync(host);
};

test('ordinary editing on one device never creates a copy, whatever the network does', async () => {
  for (const seed of Array.from({ length: 60 }, (_, i) => i)) {
    const host = server(), one = await phone(device('single'));
    let state = seed * 7919 + 1, last = '';
    const roll = (n: number) => (state = (state * 48271) % 2147483647) % n;
    for (let step = 0; step < 14; step++) {
      const action = roll(6);
      if (action < 2) await one.type(last = roll(5) ? '글 ' + roll(4) : '');
      else if (action === 2) await one.sync(host, 'lost');
      else if (action === 3) await one.sync(host, 'unsent');
      else if (action === 4) await one.sync(host);
      else await one.restart();
      assert.equal((await one.read())?.otherTexts, undefined, 'seed ' + seed);
      assert.equal((await one.read())?.content ?? '', last, 'seed ' + seed);
    }
    await one.sync(host);
    assert.equal(host.text?.content ?? '', last);
    assert.equal(host.text?.otherTexts, undefined, 'seed ' + seed);
  }
});

test('a real two-device conflict keeps exactly the displaced text once, on both', async () => {
  const host = server(), a = await phone(device('a')), b = await phone(device('b'));
  await a.type('처음');
  await settle(host, a, b);
  await a.type('집에서 씀');
  await b.type('폰에서 씀');
  await settle(host, a, b);
  for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '폰에서 씀', otherTexts: ['집에서 씀'] });
  // The copy goes away for good when it is resolved, and further typing adds none.
  const map = { [day]: (await b.read())! };
  await b.storage.recordStorage.setItem(feedbackDomain, JSON.stringify(resolveFeedbackCopy(map, day, '집에서 씀', false)));
  await b.type('폰에서 고침');
  await settle(host, b, a);
  await a.type('집에서 고침');
  await settle(host, a, b);
  for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '집에서 고침' });
});

test('two devices writing a day for the first time offline lose neither text', async () => {
  const host = server(), a = await phone(device('a')), b = await phone(device('b'));
  await a.type('하나');
  await b.type('둘');
  await settle(host, a, b);
  assert.deepEqual(host.text, { content: '둘', otherTexts: ['하나'] });
  assert.deepEqual(await a.read(), host.text);
});

test('a clear stands after a lost reply, a restart and a failed write', async () => {
  for (const restart of [false, true]) {
    const host = server(), a = await phone(device('a')), b = await phone(device('b'));
    await a.type('지울 글');
    await settle(host, a, b);
    await a.type('');
    await a.sync(host, 'lost');
    if (restart) await a.restart();
    await settle(host, a, b);
    for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '' });

    // Written, lost, then cleared: the text that did arrive must not come back.
    await a.type('다시 씀');
    await a.sync(host, 'lost');
    await a.type('');
    if (restart) await a.restart();
    await settle(host, a, b);
    for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '' });

    // A failed disk write is never acknowledged, and the retry saves the newest text.
    a.disk().fail = name => name.includes(feedbackDomain);
    await assert.rejects(a.type('저장 안 됨'));
    await assert.rejects(a.storage.exchangeRecords('a', host.exchange()));
    assert.deepEqual(host.text, { content: '' });
    await assert.rejects(a.storage.recordStorage.setItem(feedbackDomain, JSON.stringify({ [day]: { content: '' } })));
    a.disk().fail = undefined;
    await settle(host, a, b);
    for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '' });
  }
});

test('a change elsewhere after a lost reply stands, and the text that might not have arrived is kept', async () => {
  const start = async () => {
    const host = server(), a = await phone(device('a')), b = await phone(device('b'));
    await a.type('원래');
    await settle(host, a, b);
    await a.type('A가 고침');
    await a.sync(host, 'lost');
    await b.sync(host);
    return { host, a, b };
  };
  // B saw A's text and cleared it.
  let { host, a, b } = await start();
  await b.type('');
  await b.sync(host);
  await a.restart();
  await settle(host, a, b);
  for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '', otherTexts: ['A가 고침'] });
  // A went back to the first text before hearing anything, while B wrote.
  ({ host, a, b } = await start());
  await b.type('B가 고침');
  await b.sync(host);
  await a.type('원래');
  await settle(host, a, b);
  for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '원래', otherTexts: ['B가 고침'] });
});

test('a full page of other rows does not settle an unanswered submission', async () => {
  const host = server(), a = await phone(device('page'));
  await a.type('보냄');
  await a.sync(host, 'lost');
  for (let i = 0; i < 60; i++) {
    const record_key = feedbackKey('2025-' + String(1 + Math.floor(i / 28)).padStart(2, '0') + '-' + String(1 + i % 28).padStart(2, '0'));
    host.rows.set(record_key, { record_key, revision: 1, payload: { content: '지난 글 ' + i } });
  }
  await a.type('고침');
  await a.restart();
  await a.sync(host);
  assert.deepEqual(host.text, { content: '고침' });
});

test('switching accounts through an old build cannot move a note to another account', async () => {
  const name = device('switch'), host = server();
  const p = await phone(name);
  await p.type('A의 글');
  await p.storage.detachRecords('a');
  assert.equal(await p.storage.recordStorage.getItem(feedbackDomain), null);
  // The 3.6.0 build signs in as B, then the update comes back and A returns.
  const old: Storage = await import('./storage.ts?device=' + name + '&run=' + ++runs + '&released');
  await old.bindRecords('b', 'a');
  await old.exchangeRecords('b', host.exchange());
  assert.equal(host.text, undefined);
  await p.restart('b', 'b');
  assert.equal(await p.read(), undefined);
  await p.storage.exchangeRecords('b', host.exchange());
  assert.equal(host.text, undefined);
  await p.restart('a', 'b');
  assert.deepEqual(await p.read(), { content: 'A의 글' });
});

test('text still being typed is saved before its account is detached', async () => {
  const p = await phone(device('typing'));
  p.storage.onRecordFlush(() => {
    void p.storage.recordStorage.setItem(feedbackDomain, JSON.stringify({ [day]: { content: '마지막 글자' } }));
  });
  await p.storage.detachRecords('a');
  await p.restart('b', 'a');
  assert.equal(await p.read(), undefined);
  await p.restart('a', 'b');
  assert.deepEqual(await p.read(), { content: '마지막 글자' });
});

test('the 3.6.0 client mirrors the new rows without changing them, and an update picks them up', async () => {
  const host = server(), a = await phone(device('new')), name = device('old');
  await a.type('새 앱의 글');
  await a.sync(host);
  const old: Storage = await import('./storage.ts?device=' + name + '&run=' + ++runs + '&released');
  await old.bindRecords('a', null);
  const diary = JSON.stringify({ [day]: { content: '일기' } });
  await old.recordStorage.setItem('dayframe-diary', diary);
  for (let i = 0; i < 4; i++) await old.exchangeRecords('a', host.exchange());
  assert.deepEqual(host.text, { content: '새 앱의 글' });
  assert.equal(host.rows.get(key)!.revision, 1);
  assert.equal(await old.recordStorage.getItem('dayframe-diary'), diary);

  const updated = await phone(name, 'a', 'a');
  await updated.sync(host);
  assert.deepEqual(await updated.read(), { content: '새 앱의 글' });
  await updated.type('이어서 씀');
  await settle(host, updated, a);
  for (const p of [updated, a]) assert.deepEqual(await p.read(), { content: '이어서 씀' });
});

test('an unreadable row is set aside and refilled, never sent as a deletion', async () => {
  const host = server(), a = await phone(device('damaged'));
  await a.type('지켜야 할 글');
  await a.sync(host);
  const disk = a.disk().data, shadow = 'account-sync/local/a/' + feedbackDomain;
  assert.ok(disk.has(shadow));
  disk.set(shadow, '{"broken');
  await a.restart();
  await a.sync(host);
  assert.deepEqual(await a.read(), { content: '지켜야 할 글' });
  assert.equal(host.rows.get(key)!.revision, 1);
  assert.ok([...disk].some(([name, raw]) => name.startsWith('account-sync/quarantine/a/' + feedbackDomain) && raw === '{"broken'));
});

const restore = async (p: Awaited<ReturnType<typeof phone>>, file: unknown) => {
  const raw = await p.storage.recordStorage.getItem(feedbackDomain);
  const next = mergeDevice(raw === null ? {} : { [feedbackDomain]: raw }, { [feedbackDomain]: JSON.stringify(file) })[feedbackDomain];
  if (next && next !== raw) await p.storage.restoreRecord('a', feedbackDomain, raw, next);
};

test('importing a backup only adds text, in either sync order and across a restart', async () => {
  for (const syncFirst of [true, false]) for (const restart of [true, false]) {
    const host = server(), a = await phone(device('a')), b = await phone(device('b'));
    await a.type('서버의 글');
    await a.type('', '2026-12-22');
    await a.type('지웠던 날', '2026-12-21');
    await a.sync(host);
    await a.type('', '2026-12-21');
    await a.sync(host);
    if (syncFirst) await b.sync(host);
    await restore(b, {
      [day]: { content: '파일의 글', otherTexts: ['파일의 다른 글'] },
      '2026-12-21': { content: '지웠던 날' }, '2026-12-20': { content: '파일에만 있는 날' }, '2026-12-19': { content: '' },
    });
    if (restart) await b.restart();
    await settle(host, b, a);
    for (const p of [a, b]) {
      const today = (await p.read())!;
      assert.equal(today.content, '서버의 글');
      assert.deepEqual([...today.otherTexts!].sort(), ['파일의 글', '파일의 다른 글']);
      assert.deepEqual(await p.read('2026-12-21'), { content: '', otherTexts: ['지웠던 날'] });
      assert.deepEqual(await p.read('2026-12-20'), { content: '파일에만 있는 날' });
      assert.equal(await p.read('2026-12-19'), undefined);
    }
    // A cleared day in a file is not a deletion, and importing twice changes nothing.
    const revision = host.rows.get(key)!.revision;
    await restore(b, { [day]: { content: '' }, '2026-12-20': { content: '' } });
    await restore(b, { [day]: { content: '파일의 글' } });
    await settle(host, b, a);
    assert.equal(host.rows.get(key)!.revision, revision);
  }
});

test('an imported text edited before the first sync wins, beside what the server had', async () => {
  const host = server(), a = await phone(device('a')), b = await phone(device('b'));
  await a.type('서버의 글');
  await a.sync(host);
  await restore(b, { [day]: { content: '파일의 글' } });
  await b.type('파일의 글을 고침');
  await b.restart();
  await settle(host, b, a);
  for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '파일의 글을 고침', otherTexts: ['서버의 글'] });
});

test('unresolved conflicts and an import never push a text out', async () => {
  const host = server(), a = await phone(device('a')), b = await phone(device('b'));
  await a.type('시작');
  await settle(host, a, b);
  for (let i = 0; i < 9; i++) {
    await a.type('A ' + i);
    await b.type('B ' + i);
    await settle(host, a, b);
  }
  await restore(a, { [day]: { content: '파일' } });
  await settle(host, a, b);
  for (const p of [a, b]) {
    const { content, otherTexts } = (await p.read())!;
    assert.equal(content, 'B 8');
    assert.deepEqual([...otherTexts!].sort(), [...Array.from({ length: 9 }, (_, i) => 'A ' + i), '파일'].sort());
  }
  // Settled: nobody keeps trading the order of the copies.
  const { revision } = host.rows.get(key)!;
  await settle(host, a, b);
  assert.equal(host.rows.get(key)!.revision, revision);
});

test('a refused restore whose reply was lost keeps the text only this phone had', async () => {
  const host = server(), a = await phone(device('a')), b = await phone(device('b'));
  await a.type('첫 글');
  await a.sync(host);
  await b.type('둘째 글');
  await settle(host, a, b);
  await a.type('폰에서만 쓴 새 글');
  for (const p of [a, b]) await p.change(map => resolveFeedbackCopy(map, day, '첫 글', true));
  await b.sync(host);
  await a.sync(host, 'lost');
  await a.restart();
  await settle(host, a, b);
  for (const p of [a, b]) {
    const { content, otherTexts } = (await p.read())!;
    assert.equal(content, '첫 글');
    assert.deepEqual([...otherTexts!].sort(), ['둘째 글', '폰에서만 쓴 새 글'].sort());
  }
});

test('an assistant clear refused with a lost reply keeps the text it cleared', async () => {
  const host = server(), a = await phone(device('a')), b = await phone(device('b'));
  await a.type('원래');
  await settle(host, a, b);
  await a.type('아직 안 보낸 글');
  await a.change(map => ({ ...map, [day]: rewriteFeedback(map[day], '') }));
  await b.type('');
  await b.sync(host);
  await a.sync(host, 'lost');
  await settle(host, a, b);
  for (const p of [a, b]) assert.deepEqual(await p.read(), { content: '', otherTexts: ['아직 안 보낸 글'] });
});

test('random two-device conflicts lose no text and settle on one version', async () => {
  for (let seed = 1; seed <= 100; seed++) {
    const host = server(), phones = [await phone(device('fa')), await phone(device('fb'))];
    let state = seed * 7919 + 1;
    const roll = (n: number) => (state = (state * 48271) % 2147483647) % n;
    // Only her own edit of the text on screen, or 지우기 on a copy, may remove a text. Anything else must stay somewhere.
    const alive = new Set<string>();
    for (let step = 0; step < 16; step++) {
      const p = phones[roll(2)], action = roll(12), seen = await p.read(), copies = seen?.otherTexts;
      const text = roll(4) ? 's' + seed + ' ' + step : '';
      if (action < 3) {
        await p.type(text);
        if (seen) alive.delete(seen.content);
        if (text) alive.add(text);
      } else if (action === 3) {
        await p.change(map => ({ ...map, [day]: rewriteFeedback(map[day], text) }));
        if (text) alive.add(text);
      } else if (action === 4 && copies) {
        const copy = copies[roll(copies.length)], restored = !!roll(2);
        await p.change(map => resolveFeedbackCopy(map, day, copy, restored));
        if (!restored) alive.delete(copy);
      } else if (action === 5) {
        // The connected assistant writes on the server itself.
        const row = host.rows.get(key);
        host.rows.set(key, { record_key: key, revision: (row?.revision ?? 0) + 1, payload: rewriteFeedback(row?.payload, text) });
        if (text) alive.add(text);
      } else if (action < 8) await p.sync(host, roll(4) ? 'lost' : 'unsent');
      else if (action === 8) await p.restart();
      else await p.sync(host);
    }
    await settle(host, ...phones);
    const [one, two] = [await phones[0].read(), await phones[1].read()];
    assert.deepEqual(one, two, 'seed ' + seed);
    const kept = new Set([one?.content, ...one?.otherTexts ?? []]);
    for (const text of alive) assert.ok(kept.has(text), 'seed ' + seed + ' lost ' + text);
  }
});

test('a very long text and many copies sync whole, also past a 3.6.0 client', async () => {
  const host = server(), name = device('big-old'), a = await phone(device('big')), b = await phone(device('big'));
  // Longer than one 180,000 character part on disk.
  const long = '길게 쓴 글 🌙 '.repeat(20_000), copies = Array.from({ length: 200 }, (_, i) => '사본 ' + i + ' ' + '글'.repeat(500));
  await a.storage.recordStorage.setItem(feedbackDomain, JSON.stringify({ [day]: { content: long, otherTexts: copies } }));
  await a.restart();
  await settle(host, a, b);
  const old: Storage = await import('./storage.ts?device=' + name + '&run=' + ++runs + '&released');
  await old.bindRecords('a', null);
  for (let i = 0; i < 4; i++) await old.exchangeRecords('a', host.exchange());
  assert.equal(host.rows.get(key)!.revision, 1);
  const updated = await phone(name, 'a', 'a');
  await updated.sync(host);
  for (const p of [b, updated]) assert.deepEqual(await p.read(), { content: long, otherTexts: copies });
});

test('what a full disk refuses is still handed to a backup', async () => {
  const p = await phone(device('full'));
  await p.type('저장된 글');
  assert.deepEqual(await p.storage.saveRecordEdits('a'), []);
  p.disk().fail = () => true;
  await assert.rejects(p.type('메모리에만 있는 글'));
  const left = new Map(await p.storage.saveRecordEdits('a'));
  assert.deepEqual(JSON.parse(left.get(feedbackDomain)!), { [day]: { content: '메모리에만 있는 글' } });
  p.disk().fail = undefined;
  assert.deepEqual(await p.storage.saveRecordEdits('a'), []);
  assert.deepEqual(await p.read(), { content: '메모리에만 있는 글' });
});

test('a restart waits for what a full disk refused, on the account and on this phone alone', async () => {
  const p = await phone(device('refused'));
  assert.equal(p.storage.recordsAtRisk(), false);
  p.disk().fail = () => true;
  await assert.rejects(p.storage.recordStorage.setItem('dayframe-box-drafts-v1', '{"mistake":"아직 여기만"}'));
  assert.equal(p.storage.recordsAtRisk(), true);
  p.disk().fail = undefined;
  await p.storage.recordStorage.setItem('dayframe-last-tab', 'inbox');
  assert.equal(p.storage.recordsAtRisk(), true);
  await p.storage.recordStorage.setItem('dayframe-box-drafts-v1', '{}');
  assert.equal(p.storage.recordsAtRisk(), false);
  p.disk().fail = () => true;
  await assert.rejects(p.type('메모리에만 있는 글'));
  assert.equal(p.storage.recordsAtRisk(), true);
});
