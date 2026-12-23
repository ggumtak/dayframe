import { z } from "zod";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import { pieceEnd, splitsPair } from "../../../packages/shared/diaryReading.ts";
import {
  addFileNote, editNote, isNoteId, isNoteKey, newNote, NOTE_LIMITS as limits, noteBlank, noteBook, type NoteBookLink,
  noteKey, noteLines, type NotePage, noteTime, readNote,
} from "../../../packages/shared/notes.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { readingKey, readReading } from "../../../packages/shared/reading.ts";
import { ApiProblem, type Supabase } from "./http.ts";

/** 자유노트 text in one reply. A longer note continues at next_offset. */
export const NOTE_PAGE = 20_000;
const LIST = 50;
const SCAN = 100;

const area = z.literal("free_notes");
const id = z.string().refine(isNoteId);
const revision = z.int().nonnegative().lt(Number.MAX_SAFE_INTEGER);
const offset = z.int().nonnegative().default(0);
const look = z.strictObject({ area, offset, note_id: id.optional(), book_id: id.optional() });
const fields = {
  note_id: id.describe("free_notes: note_id from the list, or newNoteId for add_note"),
  note_title: z.string().max(limits.title).describe("free_notes title, an empty string clears it"),
  note_text: z.string().max(limits.text).describe("free_notes: the full text, or for append_note only the new part"),
  note_book_id: z.union([id, z.literal("none")]).describe("free_notes: book ID from area reading, or the word none to unlink"),
};
export const noteActions = ["add_note", "update_note", "append_note"] as const;
const edit = z.strictObject({ ...fields, area, revision, action: z.enum(noteActions) })
  .partial({ note_title: true, note_text: true, note_book_id: true });
export const noteEditProperties = Object.fromEntries(Object.entries(z.toJSONSchema(z.strictObject(fields), { io: "input" }).properties ?? {}));

const stale = "Note changed on another device. Read get_personal_record free_notes again before editing.";
const newer = "This note was written by a newer app version or cannot be read here. Do not overwrite.";
const unstorable = /[\0\uD800-\uDFFF]/u;
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new RecordError(message);
}

type Row = { record_key: string; revision: number; payload: unknown };
const table = "dayframe_account_records", select = "record_key,revision,payload";
const one = async (db: Supabase, key: string) => (await db.rest<Row[]>(table, { select, record_key: "eq." + key }))[0] as Row | undefined;
function decode(row: Row) {
  try { return readNote(row.record_key, row.payload); }
  catch { throw new RecordError(newer); }
}

const summary = (page: NotePage, revision: number) => ({
  note_id: page.id, revision, title: page.title.value, updated_at: new Date(noteTime(page)).toISOString(),
  book: page.book.value, letters: page.text.value.length, other_texts: page.copies.length,
});

async function list(db: Supabase, book: string | undefined, offset: number) {
  const found: (ReturnType<typeof summary> & { starts_with: string })[] = [];
  let unreadable = 0, inTrash = 0, size = 0;
  const prefix = noteKey("");
  for (let cursor = "";;) {
    const rows = await db.rest<Row[]>(table, { select, record_key: "like." + prefix + "*", payload: "not.is.null",
      order: "record_key.asc", limit: String(SCAN), ...(cursor ? { and: "(record_key.gt." + cursor + ")" } : {}) });
    // The server may cap a page below the limit, so only an empty one is the end.
    if (!rows.length) break;
    cursor = rows[rows.length - 1].record_key;
    for (const row of rows) {
      if (!isNoteKey(row.record_key)) continue;
      size += JSON.stringify(row.payload).length;
      check(size <= 8_000_000, "Too many notes to list at once. Read one by its note_id, or search in the app.");
      let page: NotePage;
      try { page = readNote(row.record_key, row.payload); } catch { unreadable++; continue; }
      if (page.purged) continue;
      if (page.removed.value !== null) { inTrash++; continue; }
      if (noteBlank(page) || (book && page.book.value?.id !== book)) continue;
      const { heading, rest } = noteLines(page);
      found.push({ ...summary(page, row.revision), starts_with: page.title.value.trim() ? rest : [heading, rest].filter(Boolean).join(" ") });
    }
  }
  found.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.note_id.localeCompare(b.note_id));
  const end = offset + LIST;
  return {
    area: "free_notes", total: found.length, notes: found.slice(offset, end), next_offset: end < found.length ? end : null,
    in_trash: inTrash, ...(unreadable ? { unreadable_notes: unreadable } : {}), newNoteId: crypto.randomUUID(),
  };
}

export async function getNotes(db: Supabase, args: unknown) {
  const parsed = look.safeParse(args);
  check(parsed.success, "free_notes takes optional offset, and either note_id or book_id.");
  const { note_id, book_id, offset } = parsed.data;
  if (!note_id) return list(db, book_id, offset);
  check(!book_id, "Use note_id alone, or book_id for that book's notes.");
  const row = await one(db, noteKey(note_id));
  check(row && row.payload !== null, "Note unavailable.");
  const page = decode(row);
  check(page.removed.value === null, "That note is in the trash. The owner can restore it in 자유노트.");
  const text = page.text.value;
  check(!offset || (offset < text.length && !splitsPair(text, offset)), "The note changed. Read it again without offset.");
  const end = pieceEnd(text, offset, NOTE_PAGE);
  return { area: "free_notes", ...summary(page, row.revision), text: text.slice(offset, end), next_offset: end < text.length ? end : null };
}

async function bookLink(db: Supabase, id: string): Promise<NoteBookLink | null> {
  if (id === "none") return null;
  const key = readingKey({ kind: "book", id });
  const row = await one(db, key);
  let book;
  try { book = row && readReading(key, row.payload); } catch { /* Said below. */ }
  check(book?.kind === "book" && book.shelf.head.value !== "removed", "Reading book unavailable. Read area reading for book IDs.");
  return noteBook(id, book.edition.head.value.title);
}

export async function editNotes(db: Supabase, args: unknown) {
  const parsed = edit.safeParse(args);
  check(parsed.success, "Supply action add_note, update_note or append_note with note_id, revision and only note_title, note_text or note_book_id.");
  const { action, note_id, revision, note_title: title, note_text: text, note_book_id } = parsed.data;
  check(title !== undefined || text !== undefined || note_book_id !== undefined, "Nothing to change.");
  check(![title, text].some(value => value !== undefined && unstorable.test(value)), "The text holds a character that cannot be saved.");
  check(!title || !/[\r\n]/.test(title), "A title is one line.");
  const key = noteKey(note_id);
  const row = await one(db, key);
  const prior = row && decode(row);
  const op = crypto.randomUUID(), now = Date.now();
  const book = note_book_id === undefined ? undefined : await bookLink(db, note_book_id);
  let value: NotePage;
  if (action === "add_note") {
    check(revision === 0, "add_note takes newNoteId as note_id and revision 0.");
    value = newNote(note_id, op, now, { title, text, book });
    // The reply to the first try can be lost. Trying again must not look like a conflict.
    if (prior && prior.title.value === value.title.value && prior.text.value === value.text.value
      && equalData(prior.book.value, value.book.value) && prior.removed.value === null) {
      return { area: "free_notes", changed: false, ...summary(prior, row!.revision) };
    }
    check(!prior, stale);
  } else {
    check(prior && row!.revision === revision, stale);
    check(prior.removed.value === null, "That note is in the trash. The owner can restore it in 자유노트.");
    let next = text;
    if (action === "append_note") {
      check(text !== undefined && text.trim() && title === undefined && note_book_id === undefined, "append_note takes only note_text.");
      const before = prior.text.value;
      const joined = before.trim() ? before + (before.endsWith("\n") ? "" : "\n") + text : text;
      next = joined;
      check(joined.length <= limits.text, "Too long: a note holds up to " + limits.text + " letters. Nothing was saved.");
    }
    const edited = editNote(prior, op, now, { title, text: next, book });
    if (edited === prior) return { area: "free_notes", changed: false, ...summary(prior, row!.revision) };
    // What this replaces stays readable in the note, like writing from another device.
    const kept = addFileNote(edited, prior);
    check(!kept.left, "This note already keeps too many other texts. The owner has to sort them out in the app first. Nothing was saved.");
    value = kept.page;
  }
  check(!noteBlank(value) && (value.title.value.trim() || value.text.value.trim()), "A note cannot be empty. Deleting is done in the app.");
  readNote(key, value);
  let rows: Row[];
  try {
    rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
      { known: {}, changes: [{ key, revision: row?.revision ?? 0, value }] });
  } catch (error) {
    if (error instanceof ApiProblem && error.status === 409) throw new RecordError(stale);
    throw error;
  }
  // The unique op of this edit is in the value, so an equal value is this very edit.
  const saved = rows[0] ?? await one(db, key);
  check(saved?.revision === (row?.revision ?? 0) + 1 && equalData(saved.payload, value), stale);
  return { area: "free_notes", changed: true, ...summary(value, saved.revision) };
}
