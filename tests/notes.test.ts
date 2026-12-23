import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cleanNoteText, copyNote, dropCopy, editNote, isNoteKey, joinCopy, mergeNotes, newNote, NOTE_KEEP_MS, NOTE_LIMITS, noteDaysLeft,
  noteKey, noteLines, type NotePage, pickCopy, purgeNote, readNote, removeNote, restoreNote,
} from '../packages/shared/notes.ts';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const start = 1_800_000_000_000;
const note = newNote(id(1), id(100), start, { title: '제목', text: '처음' });
const written = (page: NotePage) => [page.title.value, page.text.value, ...page.copies.flatMap(c => [c.title, c.text ?? ''])].join('|');
const both = (base: NotePage | undefined, a: NotePage, b: NotePage) => {
  const one = mergeNotes(base, a, b), other = mergeNotes(base, b, a);
  assert.deepEqual(one, other, 'both devices must arrive at the same note');
  readNote(noteKey(one.page.id), JSON.parse(JSON.stringify(one.page)));
  return one.page;
};

test('a note is read strictly: another version, letters the database refuses and damage are not a note', () => {
  assert.equal(readNote(noteKey(note.id), note), note);
  assert.ok(isNoteKey(noteKey(note.id)) && !isNoteKey('dayframe-note-v2-' + note.id) && !isNoteKey('dayframe-note-v1-x'));
  assert.match(noteKey(note.id), /^dayframe-[a-z0-9-]+$/);
  for (const bad of [
    null, [], {}, { ...note, version: 2 }, { ...note, id: id(2) }, { ...note, extra: 1 }, { ...note, purged: false },
    { ...note, text: { ...note.text, value: 'a\0' } }, { ...note, text: { ...note.text, value: '\ud800' } },
    { ...note, text: { ...note.text, value: 'a'.repeat(NOTE_LIMITS.text + 1) } }, { ...note, text: { ...note.text, op: 'x' } },
    { ...note, copies: [{ op: id(3), at: 1, title: '', text: 3 }] }, { ...note, removed: { ...note.removed, value: -1 } },
    { ...note, book: { ...note.book, value: { id: 'x', title: '' } } },
  ]) assert.throws(() => readNote(noteKey(note.id), bad));
  assert.equal(cleanNoteText('가\0나\ud83d다😀'), '가나다😀');
});

test('different fields merge; the same field keeps the later writing and the other as a copy', () => {
  const title = editNote(note, id(2), start + 5, { title: '새 제목' });
  const text = editNote(note, id(3), start + 9, { text: '처음 다음' });
  const merged = both(note, title, text);
  assert.equal(merged.title.value, '새 제목');
  assert.equal(merged.text.value, '처음 다음');
  assert.deepEqual(merged.copies, []);
  const other = editNote(note, id(4), start + 7, { text: '다른 기기' });
  const clash = both(note, text, other);
  assert.equal(clash.text.value, '처음 다음');
  assert.deepEqual(clash.copies.map(c => c.text), ['다른 기기']);
  // Again with a device that only saw the older version: nothing is doubled.
  assert.deepEqual(both(other, clash, other), clash);
  assert.deepEqual(both(note, clash, clash), clash);
});

test('writing on after a version was already sent is one writing, not two', () => {
  const first = editNote(note, id(2), start + 5, { text: '가' });
  const next = editNote(first, id(2), start + 6, { text: '나' });
  const merged = both(note, next, first);
  assert.equal(merged.text.value, '나');
  assert.deepEqual(merged.copies, []);
});

test('a copy that is part of the text, or an earlier save of the same writing, is not kept twice', () => {
  const short = editNote(note, id(2), start + 5, { text: '한 줄' });
  const long = editNote(note, id(3), start + 9, { text: '앞\n한 줄\n뒤' });
  assert.deepEqual(both(note, short, long).copies, []);
  assert.deepEqual(both(note, short, editNote(long, id(3), start + 10, { title: '새 제목' })).copies, [], 'nor is the title nobody else touched');
  const later = editNote(short, id(2), start + 7, { text: '한 줄 더' });
  const mine = editNote(note, id(3), start + 9, { text: '내 글' });
  const once = both(note, short, mine);
  assert.deepEqual(both(short, later, once).copies.map(c => c.text), ['한 줄 더']);
});

test('a copy can be chosen, joined or deleted, and a settled copy does not come back from the other device', () => {
  const mine = editNote(note, id(2), start + 9, { text: '내 글' });
  const other = editNote(note, id(3), start + 5, { title: '저쪽 제목', text: '저쪽 글' });
  const page = both(note, mine, other);
  const [copy] = page.copies;
  const swapped = pickCopy(page, copy, id(4), start + 20);
  assert.deepEqual([swapped.title.value, swapped.text.value, swapped.copies.map(c => c.text)], ['저쪽 제목', '저쪽 글', ['내 글']]);
  const back = pickCopy(swapped, swapped.copies[0], id(5), start + 21);
  assert.deepEqual([back.text.value, back.copies.map(c => c.text)], ['내 글', ['저쪽 글']]);
  const joined = joinCopy(page, copy, id(4), start + 20)!;
  assert.match(joined.text.value, /^내 글[^]*저쪽 글$/);
  assert.deepEqual(joined.copies, []);
  assert.equal(joinCopy({ ...page, text: { ...page.text, value: 'a'.repeat(NOTE_LIMITS.text - 2) } }, copy, id(4), start), null);
  const settled = dropCopy(page, copy);
  const elsewhere = editNote(page, id(6), start + 30, { title: '새로' });
  const merged = both(page, settled, elsewhere);
  assert.deepEqual([merged.title.value, merged.copies], ['새로', []]);
});

test('more copies than fit leave as notes of their own, always the same ones', () => {
  let page = note;
  const spilled: string[] = [];
  for (let n = 0; n < 12; n++) {
    const remote = editNote(note, id(200 + n), start + 10 + n, { text: '기기 ' + String.fromCharCode(65 + n) });
    const mine = editNote(page, id(300 + n), start + 100 + n, { text: '지금 ' + String.fromCharCode(97 + n) });
    const { page: next, spill } = mergeNotes(note, mine, remote);
    readNote(noteKey(next.id), next);
    for (const copy of spill) spilled.push(readNote(noteKey(copy.op), copyNote(copy, null)).text.value);
    page = next;
  }
  assert.equal(page.copies.length, NOTE_LIMITS.copies);
  const all = [...page.copies.map(c => c.text), ...spilled].sort();
  assert.deepEqual(all, Array.from({ length: 12 }, (_, n) => '기기 ' + String.fromCharCode(65 + n)));
});

test('deleting a note never takes writing its device had not seen', () => {
  const removed = removeNote(note, id(2), start + 50);
  assert.ok(both(note, removed, note).removed.value);
  for (const fields of [{ text: '이어서' }, { title: '새 제목' }, { book: { id: id(9), title: '책' } }]) {
    const edited = editNote(note, id(3), start + 10, fields);
    const merged = both(note, removed, edited);
    assert.equal(merged.removed.value, null);
    assert.equal(merged.text.value, edited.text.value);
    // The device that deleted it agrees, and a later delete of what it now sees does count.
    assert.ok(both(merged, removeNote(merged, id(4), start + 60), merged).removed.value);
  }
  // It had seen the writing even though the common version is unknown (a restored file, a copy that became a note).
  assert.ok(both(undefined, removed, note).removed.value);
  assert.equal(restoreNote(removed, id(5), start + 70).removed.value, null);
  assert.equal(editNote(removed, id(5), start + 70, { text: '다시' }).removed.value, null);
});

test('after 30 days the writing is gone, but never over something the cleaning device had not seen', () => {
  const removed = removeNote(note, id(2), start);
  const at = removed.removed.value!;
  assert.equal(purgeNote(removed, id(3), at + NOTE_KEEP_MS - 1), removed);
  assert.equal(purgeNote(note, id(3), start + NOTE_KEEP_MS * 2), note);
  assert.deepEqual([0, 1, NOTE_KEEP_MS - 1, NOTE_KEEP_MS + 5].map(ms => noteDaysLeft(start, start + ms)), [30, 30, 1, 1]);
  const purged = purgeNote(removed, id(3), at + NOTE_KEEP_MS);
  assert.ok(!written(purged).replaceAll('|', ''));
  assert.equal(both(removed, purged, removed), purged);
  for (const offline of [editNote(note, id(4), start + 1, { text: '비행기에서 쓴 글' }), restoreNote(removed, id(4), start + 9)]) {
    const base = offline.removed.op === id(4) ? removed : note;
    assert.deepEqual(both(base, purged, offline), offline);
  }
  // Two devices clean up on the same day.
  const again = purgeNote(removed, id(5), at + NOTE_KEEP_MS + 5);
  assert.equal(mergeNotes(removed, purged, again).page, again);
});

test('a slow clock cannot put an edit before the version it was made from', () => {
  const ahead = editNote(note, id(2), start + 1_000_000, { text: '빠른 시계' });
  const mine = editNote(ahead, id(3), start, { text: '느린 시계' });
  assert.ok(mine.text.at > ahead.text.at);
  assert.equal(both(ahead, mine, ahead).text.value, '느린 시계');
});

test('a row shows the title, or the first line of a note without one', () => {
  assert.deepEqual(noteLines(newNote(id(1), id(2), start, { text: '\n첫 줄\n둘째  줄\n셋째' })), { heading: '첫 줄', rest: '둘째 줄 셋째' });
  assert.deepEqual(noteLines(newNote(id(1), id(2), start, { title: ' 제목 ', text: '본문' })), { heading: '제목', rest: '본문' });
});
