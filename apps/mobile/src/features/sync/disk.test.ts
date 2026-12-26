import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

import { feedbackDomain } from '../../../../../packages/shared/scheduleFeedback.ts';
import { addMistakeEntry, parseMistakeStoreState } from '../diary/model.ts';
import { writeRewrite } from '../diary/rewrite.ts';
import { changePlanning, defaultPlanning, importPlanning, planningKey, planningSettings } from '../planning/state.ts';
import { DamagedRecord, diaryKey, rewriteKey, weeklyMemoKey } from './records.ts';

type Phone = typeof import('./storage.ts');
type Exchange = Parameters<Phone['exchangeRecords']>[1];
type Row = Awaited<ReturnType<Exchange>>[number];
const owner = 'owner', date = '2026-12-26', priority = 'dayframe-daily-focus-v1';
const disk = new Map<string, string>();
let space = Infinity, scans = 0, boot = 0;
let refuse = '';
const native = {
  getAllKeys: async () => { scans++; return [...disk.keys()]; },
  multiGet: async (keys: string[]) => keys.map(k => [k, disk.get(k) ?? null]),
  multiSet: async (pairs: [string, string][]) => {
    if (refuse && pairs.some(([key]) => key.startsWith(refuse))) throw Error('refused');
    const cost = pairs.reduce((n, [k, v]) => n + Buffer.byteLength(v) - Buffer.byteLength(disk.get(k) ?? ''), 0);
    if (cost > space) throw Error('disk full');
    space -= cost;
    for (const [key, value] of pairs) disk.set(key, value);
  },
  multiRemove: async (keys: string[]) => keys.forEach(k => disk.delete(k)),
};
export default native;

// A fresh storage and chunk adapter per process, with the same underlying device.
const hooks = registerHooks({ resolve(name, context, next) {
  if (name === '@react-native-async-storage/async-storage') return { shortCircuit: true, url: import.meta.url };
  if (name === './disk.ts') return next(name + new URL(context.parentURL!).search, context);
  if (name === '@/features/sync/storage') return next(new URL('./storage.ts?' + boot, import.meta.url).href, context);
  if (name === '@/lib/toast') return next(new URL('../../lib/toast.ts', import.meta.url).href, context);
  if (name === './lead' || name === './plan') return next(name + '.ts', context);
  return next(name, context);
} });
after(() => hooks.deregister());
beforeEach(() => { disk.clear(); space = Infinity; refuse = ''; });

async function start(): Promise<Phone> {
  const phone: Phone = await import('./storage.ts?' + ++boot);
  await phone.bindRecords(owner, owner);
  return phone;
}

function account() {
  const rows = new Map<string, Row>();
  const exchange: Exchange = async (known, changes) => {
    for (const { key, revision, value } of changes) if ((rows.get(key)?.revision ?? 0) === revision) {
      rows.set(key, { record_key: key, payload: structuredClone(value), revision: revision + 1 });
    }
    return structuredClone([...rows.values()].filter(r => r.revision !== known[r.record_key]).slice(0, 48));
  };
  const sync = async (phone: Phone) => {
    for (let i = 0; i < 6; i++) if (!await phone.exchangeRecords(owner, exchange)) return;
    assert.fail('sync did not settle');
  };
  return { rows, exchange, sync };
}

const diary = (content: string) => JSON.stringify({ [date]: { content } });
for (const existing of [false, true]) test('losing the upload reply after a refused first save keeps the ' +
  (existing ? 'edited' : 'new') + ' diary entry', async t => {
  const { exchange, rows, sync } = account();
  if (existing) {
    const first = await start();
    await first.recordStorage.setItem(diaryKey, diary('old'));
    await sync(first);
  }
  const phone = await start();
  // Type while the initial inventory read is in progress, after the pre-exchange disk retry.
  refuse = diaryKey;
  let failed: Promise<void> | undefined;
  t.mock.method(native, 'getAllKeys', async () => {
    failed = assert.rejects(phone.recordStorage.setItem(diaryKey, diary('latest')), /refused/);
    return [...disk.keys()];
  }, { times: 1 });
  await assert.rejects(phone.exchangeRecords(owner, async (...request) => {
    await exchange(...request);
    throw Error('lost reply');
  }), /lost reply/);
  assert.ok(failed);
  await failed;
  refuse = '';
  const key = diaryKey + '/' + date;
  assert.deepEqual(rows.get(key)?.payload, { content: 'latest' });
  const restart = await start();
  await sync(restart);
  assert.deepEqual(rows.get(key)?.payload, { content: 'latest' });
  assert.equal(await restart.recordStorage.getItem(diaryKey), diary('latest'));
});

test('undoing a week that never went out cannot erase the same words written on another phone', async () => {
  const { exchange, sync, rows } = account();
  const phone = await start(), key = weeklyMemoKey + '/' + date;
  await phone.recordStorage.setItem(weeklyMemoKey, diary('before'));
  await sync(phone);
  await phone.recordStorage.setItem(weeklyMemoKey, diary('peer text'));
  await assert.rejects(phone.exchangeRecords(owner, async () => { throw Error('no session'); }));
  await phone.recordStorage.setItem(weeklyMemoKey, diary('before'));
  await exchange({}, [{ key, revision: 1, value: { content: 'peer text' } }]);
  await sync(await start());
  assert.deepEqual(rows.get(key)?.payload, { content: 'peer text' });
});

const bigDays = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) =>
  ['2026-12-' + (10 + i), { content: 'x'.repeat(48_000) }]));

test('with 64 KiB left a refused download cannot block reminder changes, a priority or a mistake note', async () => {
  const phone = await start();
  const reminders = await import('../reminders/overrides.ts');
  const key = 'dayframe-reminder-overrides', mistakes = 'dayframe-mistake-notes-v1';
  await reminders.loadReminderOverrides();
  reminders.setTaskReminder('t', 10);
  reminders.setHabitReminder('h', '08:00');
  reminders.setRewriteReminder('21:00');
  await phone.settleRecords();
  space = 65_536;
  await assert.rejects(phone.exchangeRecords(owner, async () => Object.entries(bigDays(5)).map(([day, payload]) =>
    ({ record_key: diaryKey + '/' + day, revision: 1, payload }))), /disk full/);
  reminders.setTaskReminder('t', 'off');
  reminders.setHabitReminder('h', null);
  reminders.setRewriteReminder(null);
  const focus = JSON.stringify({ date, mitIds: ['t'], eveningIds: [] });
  const note = JSON.stringify(addMistakeEntry(parseMistakeStoreState('{}'), { id: 'one', date, rawText: 'typed', nowIso: date }));
  await Promise.allSettled([phone.recordStorage.setItem(priority, focus), phone.recordStorage.setItem(mistakes, note)]);
  await phone.retryFailedSaves(owner);
  const restart = await start();
  assert.deepEqual([JSON.parse((await restart.recordStorage.getItem(key))!), await restart.recordStorage.getItem(priority),
    await restart.recordStorage.getItem(mistakes)], [{ tasks: { t: 'off' }, habits: {}, rewriteTime: null }, focus, note]);
});

test('a backup waiting on disk cannot write into the next account after detach', async t => {
  const phone = await start();
  await phone.detachRecords(owner);
  await phone.bindRecords('second', owner);
  await phone.recordStorage.setItem(diaryKey, diary('second account'));
  await phone.detachRecords('second');
  await phone.bindRecords(owner, 'second');

  // Both the original write and detach's final retry fail. A later attempt would now fit.
  const write = native.multiSet;
  let failures = 2;
  t.mock.method(native, 'multiSet', async (pairs: [string, string][]) => {
    if (pairs.some(([key, raw]) => key === diaryKey && raw === diary('first account')) && failures-- > 0) throw Error('full');
    await write(pairs);
  });
  await assert.rejects(phone.recordStorage.setItem(diaryKey, diary('first account')), /full/);
  await Promise.all([phone.saveRecordEdits(owner), phone.detachRecords(owner), phone.bindRecords('second', owner)]);
  assert.equal(await phone.recordStorage.getItem(diaryKey), diary('second account'));
});

test('a pending five-minute edit cannot overwrite ten minutes saved by the widget', async () => {
  const phone = await start(), key = 'dayframe-focus-session-mod';
  const mod = (extraSeconds: number) => JSON.stringify({ id: 'session', pausedAt: null, pausedMs: 0, extraSeconds });
  refuse = key;
  await assert.rejects(phone.recordStorage.setItem(key, mod(300)), /refused/);
  await phone.retryFailedSaves(owner);
  refuse = '';
  const widget = await start();
  await widget.recordStorage.setItem(key, mod(300));
  await widget.recordStorage.setItem(key, mod(600));
  await phone.reloadWidgetRecord(owner);
  await phone.retryFailedSaves(owner);
  assert.equal(disk.get(key), mod(600));
});

test('six imported diary days fit without a second copy of the file', async () => {
  const phone = await start(), raw = JSON.stringify(bigDays(6));
  space = 340_000;
  await phone.restoreRecord(owner, diaryKey, null, raw);
  assert.equal((await (await start()).recordStorage.getItem(diaryKey)) === raw, true);
});

test('restoring years of diary and rewrite days before the first pull never recopies the import per page', async t => {
  const phone = await start(), { rows, exchange } = account();
  const write = native.multiSet;
  let bytes = 0;
  t.mock.method(native, 'multiSet', async (pairs: [string, string][]) => {
    for (const [key, raw] of pairs) bytes += Buffer.byteLength(key) + Buffer.byteLength(raw);
    await write(pairs);
  });
  const diaries: Record<string, Row['payload']> = {}, rewrites: typeof diaries = {};
  for (let i = 0; i < 1300; i++) {
    const day = new Date(Date.parse(date) - i * 86_400_000).toISOString().slice(0, 10);
    const text = day + '-' + 'x'.repeat(650);
    diaries[day] = { date: day, content: text };
    rewrites[day] = writeRewrite({}, day, 'cover', text, day + 'T00:00:00.000Z')[day];
  }
  for (const [domain, days] of [[diaryKey, diaries], [rewriteKey, rewrites]] as const) {
    for (const [day, payload] of Object.entries(days)) {
      const key = domain + '/' + day;
      rows.set(key, { record_key: key, revision: 1, payload });
    }
    await phone.restoreRecord(owner, domain, null, JSON.stringify(days));
  }
  for (let n = 0; await phone.exchangeRecords(owner, exchange); n++) assert.ok(n < 60);
  assert.ok(bytes < 5_000_000, 'bytes written: ' + bytes);
  const next = await start();
  assert.deepEqual(JSON.parse((await next.recordStorage.getItem(diaryKey))!), diaries);
  assert.deepEqual(JSON.parse((await next.recordStorage.getItem(rewriteKey))!), rewrites);
});

test('an unavailable receipt row cannot prevent a normal diary or priority upload', async () => {
  const phone = await start(), { sync, rows } = account();
  refuse = 'account-sync/sent/';
  await phone.recordStorage.setItem(diaryKey, diary('text'));
  await phone.recordStorage.setItem(priority, JSON.stringify({ date, mitIds: ['one'], eveningIds: [] }));
  await sync(phone);
  assert.equal(rows.size, 2);
});

test('a failed quarantine of unreadable JSON leaves other records free to sync', async () => {
  disk.set(diaryKey, '{"partial');
  const phone = await start(), { sync, rows } = account();
  refuse = 'account-sync/quarantine/';
  await phone.recordStorage.setItem(diaryKey, diary('edited')).catch(() => {});
  await phone.recordStorage.setItem(priority, JSON.stringify({ date, mitIds: ['one'], eveningIds: [] }));
  await sync(phone);
  assert.ok(rows.has(priority));
});

test('a damaged rewrite leaves an unrelated weekly restore byte-for-byte intact', async () => {
  disk.set(rewriteKey, JSON.stringify({ [date]: { original: 7, rewrite: 'partial' } }));
  const phone = await start();
  await phone.exchangeRecords(owner, async () => []);
  const raw = JSON.stringify({ [date]: { content: 'note', otherTexts: ['copy'], extra: 'another version' } });
  await phone.restoreRecord(owner, weeklyMemoKey, null, raw);
  assert.equal(disk.get(weeklyMemoKey), raw);
});

test('an explicit null inside the saved rewrite map cannot delete the account copy', async () => {
  const { sync, rows } = account(), key = rewriteKey + '/' + date;
  const now = date + 'T00:00:00Z';
  const good = writeRewrite({}, date, 'cover', 'writing', now)[date];
  rows.set(key, { record_key: key, revision: 1, payload: good });
  await sync(await start());
  disk.set(rewriteKey, JSON.stringify({ [date]: null }));
  const edited = writeRewrite({}, '2026-12-25', 'draft', 'other date', now);
  await (await start()).recordStorage.setItem(rewriteKey, JSON.stringify(edited));
  const next = await start();
  await sync(next);
  assert.deepEqual(rows.get(key)?.payload, good);
  // A genuine remote deletion still removes the date.
  rows.set(key, { record_key: key, revision: 2, payload: null });
  await sync(next);
  assert.deepEqual(JSON.parse(disk.get(rewriteKey)!), edited);
});

test('a refused safety copy of one damaged week cannot stall a priority', async () => {
  const { sync, rows } = account();
  disk.set(weeklyMemoKey, JSON.stringify({ [date]: { content: 7, otherTexts: ['earlier'] } }));
  const phone = await start();
  refuse = 'account-sync/quarantine/';
  await phone.recordStorage.setItem(weeklyMemoKey, diary('new')).catch(() => {});
  await phone.recordStorage.setItem(priority, JSON.stringify({ date, mitIds: ['one'], eveningIds: [] }));
  await sync(phone);
  assert.ok(rows.has(priority));
});

test('a refused copy keeps the damaged feedback on disk and retries before accepting a peer edit', async () => {
  const { sync, rows } = account(), key = feedbackDomain + '/' + date;
  const local = 'account-sync/local/owner/' + feedbackDomain;
  rows.set(key, { record_key: key, revision: 1, payload: { content: 'saved' } });
  await sync(await start());
  const broken = JSON.stringify({ [date]: { content: 7, otherTexts: ['earlier'] } });
  disk.set(local, broken);
  const phone = await start();
  refuse = 'account-sync/quarantine/';
  await assert.rejects(phone.recordStorage.setItem(feedbackDomain, diary('typed')), /refused/);
  rows.set(key, { record_key: key, revision: 2, payload: { content: 'peer' } });
  await sync(phone);
  assert.equal(disk.get(local), broken);
  assert.equal(phone.recordsAtRisk(), true);
  refuse = '';
  await phone.retryFailedSaves(owner);
  await sync(await start());
  const kept = { content: 'typed', otherTexts: ['peer'] };
  assert.deepEqual(rows.get(key)?.payload, kept);
  assert.deepEqual(JSON.parse(disk.get(local)!)[date], kept);
  assert.deepEqual([...disk].filter(([k]) => k.startsWith('account-sync/quarantine/')).map(([, raw]) => raw), [broken]);
});

test('a restart after a refused copy cannot replace an unseen week with a new draft', async () => {
  const { rows, sync } = account(), key = weeklyMemoKey + '/' + date;
  rows.set(key, { record_key: key, revision: 1, payload: { content: 'saved' } });
  await sync(await start());
  const broken = '{"partial":"words';
  disk.set(weeklyMemoKey, broken);
  refuse = 'account-sync/quarantine/';
  await (await start()).recordStorage.setItem(weeklyMemoKey, diary('typed')).catch(() => {});
  await sync(await start());
  assert.deepEqual(rows.get(key)?.payload, { content: 'saved' });
  assert.equal(disk.get(weeklyMemoKey), broken);
});

test('a full page of unreadable weeks stops for a retry and recovers when the safety copy fits', async () => {
  const { sync, rows } = account();
  const broken = '{"truncated';
  disk.set(weeklyMemoKey, broken);
  const phone = await start();
  refuse = 'account-sync/quarantine/';
  for (let i = 0; i < 48; i++) {
    const week = new Date(Date.parse(date) - i * 7 * 86_400_000).toISOString().slice(0, 10);
    const key = weeklyMemoKey + '/' + week;
    rows.set(key, { record_key: key, revision: 1, payload: { content: week } });
  }
  await assert.rejects(sync(phone), DamagedRecord);
  assert.equal(disk.get(weeklyMemoKey), broken);
  refuse = '';
  await sync(phone);
  assert.equal(Object.keys(JSON.parse(disk.get(weeklyMemoKey)!)).length, 48);
});

test('after an offline planning restore, an edit and a restart, the earlier quiet cutoff wins', async () => {
  const phone = await start(), { sync, rows } = account();
  const settings = { ...defaultPlanning, enabled: true, quietUntilDone: true, cutoffMinutes: 720 };
  await phone.accessPlanning(owner, book => importPlanning(book, planningKey, JSON.stringify(settings)));
  await phone.accessPlanning(owner, book => changePlanning(book, { cutoffMinutes: 660 }));
  rows.set(planningKey, { record_key: planningKey, revision: 1, payload: { ...settings, cutoffMinutes: 540 } });
  const next = await start();
  await sync(next);
  assert.equal(planningSettings(await next.accessPlanning(owner)).cutoffMinutes, 540);
});

test('twenty refused copies of the same damaged day need only two recovery scans', async () => {
  const phone = await start();
  await phone.recordStorage.setItem(diaryKey, diary('local'));
  const broken = async () => [{ record_key: diaryKey + '/' + date, revision: 1, payload: { content: 7 } }];
  refuse = 'account-sync/quarantine/';
  for (let i = 0; i < 20; i++) await assert.rejects(phone.exchangeRecords(owner, broken), /refused/);
  refuse = '';
  scans = 0;
  await phone.exchangeRecords(owner, broken);
  assert.equal(scans, 2);
  assert.equal(await phone.recordStorage.getItem(diaryKey), diary('local'));
});

test('replacing an incomplete 33-part diary removes all surviving chunks', async () => {
  const { recordDisk } = await import('./disk.ts');
  await recordDisk.setItem(diaryKey, 'x'.repeat(180_000 * 32 + 1));
  await recordDisk.removeItem('record-parts/' + diaryKey + '/14');
  const damaged = new Map<string, string>();
  assert.deepEqual(await recordDisk.multiGet([diaryKey], false, damaged), [[diaryKey, null]]);
  assert.equal(damaged.get(diaryKey)?.length, 5_580_001);
  await recordDisk.setItem(diaryKey, '{}');
  assert.deepEqual(await recordDisk.getAllKeys(), [diaryKey]);
});

// Load a real local store against this boot's mirror and disk queue.
const stores = (): Promise<typeof import('../../lib/localStore.ts')> => import('../../lib/localStore.ts?' + boot);
const order = 'dayframe-today-order-v1';

test('overlapping rejected commits roll back to the last successful commit in memory, on disk and at sync', async t => {
  const phone = await start(), { sync, rows } = account();
  const { createLocalStore } = await stores();
  const list = createLocalStore<string[]>({ key: order, initial: [], parse: JSON.parse, accountScoped: true });
  await list.commit(['old']);
  const write = native.multiSet;
  t.mock.method(native, 'multiSet', async (pairs: [string, string][]) => {
    if (pairs.some(([, raw]) => raw.includes('refused'))) throw Error('full');
    await write(pairs);
  });
  await Promise.all([
    list.commit(['saved']),
    assert.rejects(list.commit(items => [...items, 'refused-1']), /full/),
    assert.rejects(list.commit(items => [...items, 'refused-2']), /full/),
  ]);
  await phone.settleRecords();
  await sync(phone);
  assert.deepEqual([list.get(), JSON.parse(disk.get(order)!), rows.get(order)?.payload], [['saved'], ['saved'], ['saved']]);
});

test('a failed commit cannot undo a newer edit back to the same value', async t => {
  const phone = await start(), { createLocalStore } = await stores();
  const key = 'dayframe-mistake-memo-v1';
  const memo = createLocalStore<string>({ key, initial: '', parse: JSON.parse, accountScoped: true });
  await memo.commit('before');
  t.mock.method(native, 'multiSet', async () => { throw Error('full'); }, { times: 1 });
  const rejected = assert.rejects(memo.commit('after'), /full/);
  await Promise.resolve();
  memo.set('middle');
  memo.set('after');
  await rejected;
  await phone.settleRecords();
  assert.deepEqual([memo.get(), JSON.parse(disk.get(key)!)], ['after', 'after']);
});

test('resetting an open store cancels a commit before it can write for the next account', async () => {
  await start();
  const { createLocalStore } = await stores();
  const store = createLocalStore({ key: 'open', initial: 0, parse: Number });
  await store.commit(1);
  const pending = store.commit(2);
  await store.reset();
  await assert.rejects(pending, /Store reset/);
  assert.equal(disk.has('open'), false);
});

test('a reset cancels a save and a read waiting on the first load, even when it was empty', async () => {
  const phone = await start(), { createLocalStore } = await stores();
  const store = createLocalStore({ key: 'cold', initial: 0, parse: Number });
  const result: string[] = [];
  const cancelled = (error: Error) => { result.push(error.message); };
  void store.commit(1).catch(cancelled);
  void store.getWhenReady().then(() => store.set(2)).catch(cancelled);
  await store.reset();
  await phone.settleRecords();
  assert.deepEqual([result, store.get(), disk.has('cold')], [['Store reset', 'Store reset'], 0, false]);
});

test('reloading during the first read preserves both the stored list and an early addition', async () => {
  const phone = await start(), { createLocalStore } = await stores();
  disk.set('list', '["old"]');
  const list = createLocalStore<string[]>({
    key: 'list', initial: [], parse: JSON.parse, mergeOnHydrate: (stored, current) => [...stored, ...current],
  });
  list.set(['typed']);
  await list.reload();
  await phone.settleRecords();
  assert.deepEqual([list.get(), disk.get('list')], [['old', 'typed'], '["old","typed"]']);
});

test('a reload during the first read wakes readers even if the row was empty', async () => {
  await start();
  const { createLocalStore } = await stores();
  const store = createLocalStore({ key: 'empty', initial: 0, parse: Number });
  let read: number | undefined;
  void store.getWhenReady().then(v => { read = v; });
  await store.reload();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(read, 0);
});
