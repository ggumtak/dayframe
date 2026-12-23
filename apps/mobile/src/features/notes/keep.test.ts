import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import {
  editNote, emptied, newNote, NOTE_KEEP_MS, NOTE_LIMITS, noteBook, noteKey, type NotePage, readNote, removeNote, restoreNote,
} from '../../../../../packages/shared/notes.ts';
import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { buildBackup } from '../backup/format.ts';
import { emptyData } from '../backup/offlineData.ts';
import { decodeBackup, encodeBackup } from '../backup/streamFormat.ts';

import { bookNotes, findNotes, liveNotes, removedNotes, searchWords } from './list.ts';
import { heardServerTime } from '../sync/serverTime.ts';

import { exportNotes, importNotes, notePage, notePrefix, purgeExpired, saveNote, trashSeen } from './state.ts';
import { account, device, type Device, memoryDisks, owner } from './testDevices.ts';

after(memoryDisks());
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const start = 1_800_000_000_000, day = 86_400_000;
let serial = 9000;
const uuid = () => id(serial++);
const book = { id: id(900), title: '여름의 작은 도서관' };
const first = newNote(id(1), id(100), start, { title: '여행 준비', text: '기차표와 숙소' });
const key = noteKey(first.id);
const save = (d: Device, before: NotePage | undefined, next: NotePage) => d.accessNotes(owner, all => saveNote(all, before, next));
const get = async (d: Device) => notePage(await d.read(), first.id)!;
const file = (...pages: NotePage[]) => Object.fromEntries(pages.map(page => [noteKey(page.id), JSON.stringify(page)]));
const bookOf = (...pages: NotePage[]) => new Map(pages.map(page => [noteKey(page.id), { revision: 1, base: page }]));

test('search needs every word, in the title, the text or the book, and shows the words it found', () => {
  const pages = liveNotes(bookOf(
    first,
    newNote(id(2), id(101), start + 1, { text: '가'.repeat(300) + ' Rain 우산 ' + '나'.repeat(300), book }),
    removeNote(newNote(id(3), id(102), start, { text: '우산' }), id(103), start),
  ));
  const find = (query: string) => findNotes(pages, searchWords(query)).map(hit => hit.page.id);
  assert.deepEqual(find(''), [id(2), id(1)]);
  assert.deepEqual(find('여행  숙소'), [id(1)]);
  assert.deepEqual(find('도서관 rain'), [id(2)]);
  assert.deepEqual(find('우산'), [id(2)], 'a deleted note is not found');
  assert.deepEqual(find('여행 우산'), []);
  assert.deepEqual(find('.*'), []);
  assert.match(findNotes(pages, searchWords('우산'))[0].found!, /^….*Rain 우산/);
  assert.equal(findNotes(pages, searchWords('숙소'))[0].found, undefined);
  assert.deepEqual(bookNotes(bookOf(...pages), book.id).map(page => page.id), [id(2)]);
});

test('a bad book link never reaches a note', () => {
  assert.equal(noteBook('../x', '제목'), null);
  assert.equal(noteBook(undefined, ''), null);
  const link = noteBook(id(900), '😀'.repeat(NOTE_LIMITS.bookTitle))!;
  readNote(key, newNote(first.id, id(100), start, { book: link }));
  assert.ok(noteBook(id(900), 'a' + '😀'.repeat(NOTE_LIMITS.bookTitle))!.title.length < NOTE_LIMITS.bookTitle);
});

test('after 30 days the writing goes, only where nothing is waiting, and a restore elsewhere wins', async () => {
  const server = account();
  const a = await device('purge-a'), b = await device('purge-b');
  await save(a, undefined, first);
  const removed = removeNote(first, id(2), start + 1);
  await save(a, first, removed);
  // Seen when it was deleted, so only the note's own date counts here.
  const expire = (d: Device, now: number) => d.accessNotes(owner, all => purgeExpired(all, uuid, now, trashSeen(all, {}, 0)));
  await expire(a, start + 40 * day);
  assert.equal((await get(a)).text.value, '기차표와 숙소', 'not sent yet, so it stays');
  await a.sync(server.exchange);
  await b.sync(server.exchange);
  await expire(a, start + 29 * day);
  assert.deepEqual(await get(a), removed);
  assert.equal(removedNotes(await a.read()).length, 1);

  // Restored on the other phone while this one was offline.
  await save(b, removed, restoreNote(removed, id(3), start + 5 * day));
  await b.sync(server.exchange);
  await expire(a, start + 1 + NOTE_KEEP_MS);
  assert.ok((await get(a)).purged);
  await a.sync(server.exchange);
  assert.equal((await get(a)).text.value, '기차표와 숙소');
  assert.equal((await get(a)).removed.value, null);

  const again = removeNote(await get(a), id(4), start + 6 * day);
  await save(a, await get(a), again);
  await a.sync(server.exchange);
  await expire(a, start + 40 * day);
  await a.sync(server.exchange);
  await b.sync(server.exchange);
  for (const d of [a, b]) {
    assert.ok((await get(d)).purged);
    assert.deepEqual([liveNotes(await d.read()), removedNotes(await d.read())], [[], []]);
    assert.ok(!JSON.stringify([...d.disk.rows]).includes('기차표'), 'no writing left on the disk');
  }
  assert.ok(!JSON.stringify([...server.rows.values()]).includes('기차표'));
});

test('a backup carries every note through the real file, and restoring it twice changes nothing more', async () => {
  const removed = removeNote(newNote(id(2), id(101), start, { text: '지운 글' }), id(102), start);
  const long = newNote(id(3), id(103), start, { text: '글😀\n'.repeat(12_000), book });
  const gone = emptied(removeNote(newNote(id(4), id(104), start, { text: '없앤 글' }), id(105), start), id(106), start);
  const device = exportNotes(bookOf(first, removed, long, gone));
  assert.equal(Object.keys(device).length, 4);
  const backup = buildBackup(emptyData(), device, { version: 'test', update: '' }, new Date(), { owner, bucket: [], deletedIds: [], partial: false });
  const chunks = encodeBackup(backup);
  const read = await decodeBackup(async () => chunks.next().value ?? new Uint8Array());
  assert.equal(read.skippedNotes, undefined);
  assert.equal(read.partial, false);
  assert.deepEqual(read.device, file(first, removed, long), 'the empty mark is not worth a line');
  const writes = Object.entries(mergeDevice({}, read.device));
  const restored = importNotes(new Map(), writes);
  assert.equal(restored.left, 0);
  assert.deepEqual(exportNotes(restored.book), file(first, removed, long));
  assert.deepEqual(mergeDevice(exportNotes(restored.book), read.device), {});
  assert.equal(importNotes(restored.book, writes).book, restored.book);
});

test('restoring never replaces writing: a changed note gets the old text as a copy, a deleted one stays deleted', () => {
  const now = editNote(first, id(2), start + 5, { title: '가을 여행', text: '버스표' });
  const merged = mergeDevice(file(now), file(first));
  const page = readNote(key, JSON.parse(merged[key]));
  assert.equal(page.text.value, '버스표');
  assert.equal(page.title.value, '가을 여행');
  assert.deepEqual(page.copies.map(c => [c.title, c.text]), [['여행 준비', '기차표와 숙소']]);
  assert.deepEqual(mergeDevice(file(page), file(first)), {}, 'once is enough');
  assert.deepEqual(mergeDevice(file(editNote(first, id(2), start + 5, { text: '기차표와 숙소, 우산' })), file(first)), {}, 'already in the text');
  const removed = removeNote(now, id(3), start + 9);
  const trashed = readNote(key, JSON.parse(mergeDevice(file(removed), file(first))[key]));
  assert.deepEqual([trashed.text.value, trashed.removed, trashed.copies.length], ['버스표', removed.removed, 1]);
  assert.deepEqual(mergeDevice(file(trashed), file(first)), {});

  // Full: what has no room is reported, and every copy that was here is still here.
  const copies = Array.from({ length: NOTE_LIMITS.copies }, (_, n) => ({ op: id(200 + n), at: start, title: '', text: '다른 글 ' + n }));
  const full = importNotes(bookOf({ ...now, copies }), Object.entries(file(first)));
  assert.equal(full.left, 1);
  assert.deepEqual(notePage(full.book, first.id)!.copies, copies);
});

test('a file brings the writing of a note removed for good back to the trash, from today, and never to the list', async () => {
  const server = account();
  const a = await device('file-a'), b = await device('file-b');
  const gone = emptied(removeNote(first, id(2), start + 1), id(3), start + 40 * day);
  await save(a, undefined, gone);
  await a.sync(server.exchange);
  await b.sync(server.exchange);
  const before = Date.now();
  const restore = () => a.accessNotes(owner, all => importNotes(all, Object.entries(file(first))).book);
  await restore();
  const back = await get(a);
  assert.deepEqual([back.title.value, back.text.value, back.purged], ['여행 준비', '기차표와 숙소', undefined]);
  assert.ok(back.removed.value! >= before, 'thirty days from now');
  assert.deepEqual(liveNotes(await a.read()), []);
  await restore();
  assert.deepEqual(await get(a), back, 'once is enough');
  await a.sync(server.exchange);
  await b.sync(server.exchange);
  assert.deepEqual(await get(b), back);
});

test('nothing is removed for good by the clock of a phone, only 30 days of the server after it was seen deleted', async () => {
  const server = account();
  const a = await device('clock-a');
  const removed = removeNote(first, id(2), start + 1);
  await save(a, undefined, removed);
  await a.sync(server.exchange);
  const visit = async (at?: number) => { if (at) heardServerTime(new Date(at).toUTCString()); await a.cleanNotes(owner, uuid); return !!(await get(a)).purged; };
  assert.equal(await visit(), false, 'no server time');
  heardServerTime('nonsense');
  assert.equal(await visit(), false);
  // Deleted on a phone whose clock was 100 days behind.
  assert.equal(await visit(start + 100 * day), false);
  assert.equal(await visit(start + 130 * day), false);
  assert.equal(await visit(start + 129 * day), false, 'the time never goes back');
  // Restored and deleted again: from the start.
  await save(a, await get(a), restoreNote(await get(a), id(4), start));
  await save(a, await get(a), removeNote(await get(a), id(5), start));
  await a.sync(server.exchange);
  assert.equal(await visit(start + 131 * day), false);
  assert.equal(await visit(start + 160 * day), false);
  assert.equal(await visit(start + 162 * day), true);
  await a.eraseNotes(owner);
  assert.deepEqual([...a.disk.rows.keys()].filter(name => name.includes('notes')), []);
});

test('the 30 days never start before the writing itself, on a phone whose clock is behind', () => {
  const removed = removeNote(first, id(2), start - 40 * day);
  assert.ok(removed.removed.value! > start);
});

test('a broken or newer note in a file is left out and reported, and the rest comes back', () => {
  const newer = { ...newNote(id(5), id(105), start), version: 2 };
  const raw = { ...file(first), [noteKey(id(5))]: JSON.stringify(newer), [noteKey(id(6))]: '{broken' };
  assert.deepEqual(sanitizeDevice(raw), file(first));
});

test('a file restored before the first sync gives way to the account, and keeps its own text as a copy', async () => {
  const server = account();
  const a = await device('restore-a');
  await save(a, undefined, first);
  await a.sync(server.exchange);
  const now = editNote(first, id(2), start + 5, { text: '버스표' });
  await save(a, first, now);
  const b = await device('restore-b');
  await b.accessNotes(owner, all => importNotes(all, Object.entries(file(first))).book);
  await a.sync(server.exchange);
  await b.sync(server.exchange);
  await a.sync(server.exchange);
  assert.equal((await get(b)).text.value, '버스표');
  assert.deepEqual((await get(b)).copies.map(c => c.text), ['기차표와 숙소']);
  assert.deepEqual(await get(a), await get(b));
  assert.ok(b.disk.rows.has(notePrefix(owner) + key));
});

test('a newer or damaged note on this phone is not written over by a restore', async () => {
  const server = account();
  const d = await device('restore-newer');
  await save(d, undefined, first);
  await d.sync(server.exchange);
  const newer = { ...first, version: 2 };
  server.rows.set(key, { record_key: key, revision: 2, payload: newer });
  await d.sync(server.exchange);
  assert.deepEqual([...d.notesProtection(owner)!], [key]);
  const changed = file(editNote(first, id(2), start + 5, { text: '파일의 글' }));
  await assert.rejects(d.accessNotes(owner, all => importNotes(all, Object.entries(changed)).book));
  await save(d, undefined, newNote(id(7), id(107), start, { text: '다른 글' }));
  await d.sync(server.exchange);
  assert.deepEqual(server.rows.get(key)?.payload, newer);
  assert.ok(server.rows.has(noteKey(id(7))), 'the other notes still sync');
});
