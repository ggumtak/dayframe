import assert from 'node:assert/strict';
import { test } from 'node:test';

import { newNote, NOTE_LIMITS } from '../../../../../packages/shared/notes.ts';
import { attachmentExcerpt } from '../ai/workspaceCommands.ts';
import { notesAttachment } from './handoff.ts';

const id = (n: number) => '00000000-0000-4000-8090-' + String(n).padStart(12, '0');
const note = (n: number, title: string, text: string, book = '') =>
  newNote(id(n), id(n), n * 86_400_000, { title, text, book: book ? { id: id(500 + n), title: book } : null });
const excerpt = (record: object) => attachmentExcerpt({ area: '자유노트', date: '2026-12-23', record });

test('the note asked about comes first, then the newest, and everything fits whole', () => {
  const pages = [note(4, '장보기', '우유'), note(3, '', '첫 줄\n둘째 줄'), note(2, '감상', '좋았다', '작은 도서관'), note(1, '여행', '바다')];
  const record = notesAttachment(pages, '여행은 어디로 가기로 했지? 도서관 책도!');
  assert.deepEqual(record.notes.map(n => n.title), ['감상', '여행', '장보기', '첫 줄']);
  assert.deepEqual([record.total, record.only_titles, record.not_listed], [4, [], 0]);
  const { excerpt: text, truncated } = excerpt(record);
  assert.equal(truncated, false);
  assert.deepEqual(JSON.parse(text).notes[0], { title: '감상', book: '작은 도서관', updated: '1970-01-03', text: '좋았다' });
  assert.deepEqual(notesAttachment([], '아무거나'), { total: 0, notes: [], only_titles: [], not_listed: 0 });
});

test('hundreds of long notes are never cut in silence', () => {
  const pages = Array.from({ length: 500 }, (_, i) => note(500 - i, '제목 "' + 'ㄱ'.repeat(150) + i, '줄\n"'.repeat(400)));
  const record = notesAttachment(pages, '');
  assert.equal(excerpt(record).truncated, false);
  assert.equal(record.notes.length + record.only_titles.length + record.not_listed, 500);
});

test('one very long note shares its beginning and says so', () => {
  const record = notesAttachment([note(1, '긴 글', '🙂"\n'.repeat(NOTE_LIMITS.text / 4))], '긴 글');
  assert.equal(record.notes[0].partial, true);
  assert.ok(record.notes[0].text.length > 5000);
  assert.equal(excerpt(record).truncated, false);
  assert.doesNotMatch(record.notes[0].text, /[\uD800-\uDFFF]$/u);
});
