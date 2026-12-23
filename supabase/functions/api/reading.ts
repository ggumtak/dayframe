import { z } from "zod";
import { equalData } from "../../../packages/shared/dayChanges.ts";
import { RecordError } from "../../../packages/shared/personalRecords.ts";
import { parseRecordDate } from "../../../packages/shared/recordDate.ts";
import {
  isReadingKey, readingIsbn, readingKey, readReading, READING_LIMITS as limits,
  type ReadingBookPage, type ReadingEdition, type ReadingPage, type ReadingStamp,
} from "../../../packages/shared/reading.ts";
import {
  editReadingBook, editReadingPlan, newReadingBook, readingBook, readingLog, type ReadingBookEdit,
} from "../../../packages/shared/readingEdits.ts";
import { readingMonth } from "../../../packages/shared/readingMonth.ts";
import {
  type EbookEdit, ebookKey, ebookMark, type EbookPage, ebookTotal, editEbook, readEbook, toOriginalPage,
} from "../../../packages/shared/ebook.ts";
import { firstReadingMonth, mostRecentReading, toReadingPage } from "../../../packages/shared/readingPlan.ts";
import { confirmDelete } from "./deleteConfirmation.ts";
import { ApiProblem, type Supabase } from "./http.ts";

const area = z.literal("reading");
const date = z.string().refine(s => !!parseRecordDate(s)).describe("YYYY-MM-DD, owner’s logical calendar");
const id = z.string().refine(s => isReadingKey(readingKey({ kind: "book", id: s })));
const offset = z.int().nonnegative().default(0);
const target = z.int().min(1).max(limits.books);
const overview = z.strictObject({ area, offset, book_id: id.optional(), target_books: target.optional() });
const history = z.strictObject({ area, offset, book_id: id.optional(), date: date.optional() });
const fields = {
  revision: z.int().nonnegative().lt(Number.MAX_SAFE_INTEGER),
  id,
  date, target_books: target.nullable(), minimum_pages: z.int().min(1).max(limits.minimum),
  ordered_ids: z.array(id).min(1).max(limits.order),
  title: z.string().trim().min(1).max(limits.title),
  author: z.string().trim().min(1).max(limits.author).nullable(),
  publisher: z.string().trim().min(1).max(limits.publisher).nullable(),
  isbn: z.string().max(24).nullable(),
  total_pages: z.int().positive().max(limits.pages).nullable(),
  pages_confirmed: z.literal(true).describe("Only with an owner-provided or verified exact edition total. Never estimate."),
  initial_page: z.int().nonnegative().max(limits.pages), started_on: date.nullable(),
  through_page: z.int().nonnegative().max(limits.pages),
  pages: z.int().positive().max(limits.pages),
  percent: z.number().min(0).max(100),
  ebook_page: z.int().nonnegative().max(limits.pages)
    .describe("Absolute page shown on the owner's e-reader. The server converts it to the original page. Never convert it yourself."),
  ebook_total_pages: z.int().positive().max(limits.pages).nullable()
    .describe("Owner-provided total on the e-reader (depends on font size). Affects later e-book entries only, never saved bookmarks."),
};
const metadata = ["title", "author", "publisher", "isbn", "total_pages", "pages_confirmed", "initial_page", "started_on", "ebook_total_pages"] as const;
const progress = ["date", "through_page", "pages", "percent", "ebook_page", "ebook_total_pages"] as const;
const allowed = {
  set_goal: ["date", "target_books", "minimum_pages"], reorder: ["date", "ordered_ids"],
  add_book: metadata, update_book: metadata, log: progress, finish: progress,
  pause: [], resume: [], reopen: [],
} satisfies Record<string, readonly (keyof typeof fields)[]>;
export const readingActions = Object.keys(allowed) as (keyof typeof allowed)[];
const action = z.enum(readingActions);
const edit = z.strictObject(fields).partial().extend({ area, action, revision: fields.revision });
type Edit = z.infer<typeof edit>;
export const readingEditProperties = z.toJSONSchema(edit, { io: "input" }).properties;

const stale = "Reading revision changed. Read get_personal_record again and reconcile before retrying.";
const invalid = "Invalid or unsupported reading record. Check the app. Do not overwrite.";
const review = "Conflicting reading records. Resolve 서로 다른 기록 확인 in the app first.";
const badEdit = "Check the reading action, edition, dates and bookmark bounds. No changes submitted.";
function check(ok: unknown, message = badEdit): asserts ok {
  if (!ok) throw new RecordError(message);
}

type Row = { record_key: string; revision: number; payload: unknown };
function decode(row: Row) {
  check(Number.isSafeInteger(row.revision) && row.revision > 0 && typeof row.record_key === "string"
    && isReadingKey(row.record_key), invalid);
  try { return readReading(row.record_key, row.payload); }
  catch { throw new RecordError(invalid); }
}
function hasCopies(page: ReadingPage) {
  const cells = page.kind === "plan" ? [page.target, page.minimum, page.order]
    : [page.edition, page.shelf, page.start, page.finishedOn, ...Object.values(page.marks)];
  return cells.some(cell => cell?.copies.length);
}
const columns = "record_key,revision,payload";
async function one(db: Supabase, key: string) {
  const rows = await db.rest<Row[]>("dayframe_account_records", { select: columns, record_key: "eq." + key });
  check(rows.length <= 1 && (!rows.length || rows[0].record_key === key), invalid);
  return rows[0] as Row | undefined;
}

// Only owner-scoped reading records. Keyset paging avoids offset shifts and
// never mistakes a database page for a complete monthly queue.
async function* scan(db: Supabase, booksOnly: boolean, bookId?: string) {
  if (bookId) {
    const row = await one(db, readingKey({ kind: "book", id: bookId }));
    if (row) yield { page: decode(row), revision: row.revision };
    return;
  }
  const prefix = booksOnly ? "dayframe-reading-v1-book-" : "dayframe-reading-v1-";
  let cursor = "", size = 0;
  const limit = 32;
  for (;;) {
    const rows = await db.rest<Row[]>("dayframe_account_records", {
      select: columns, record_key: "like." + prefix + "*", order: "record_key.asc", limit: String(limit),
      ...(cursor ? { and: "(record_key.gt." + cursor + ")" } : {}),
    });
    for (const row of rows) {
      const page = decode(row);
      check(row.record_key.startsWith(prefix) && row.record_key > cursor, invalid);
      cursor = row.record_key;
      size += JSON.stringify(page).length;
      check(size <= 8_000_000, "Reading library too large for a complete scan. Request one book by book_id.");
      yield { page, revision: row.revision };
    }
    if (rows.length < limit) break;
  }
}

const visible = (p: ReadingBookPage) => p.shelf.head.value !== "removed";
const active = (p: ReadingBookPage) => p.shelf.head.value === "active" && !p.finishedOn.head.value;
const describe = (page: ReadingBookPage, revision: number) => ({
  ...readingBook(page), initialPage: page.start.head.value.initialPage, revision, needsReview: hasCopies(page),
});
const EBOOK_UNREADABLE = "E-book pages for this book can't be read here. Use the original page (through_page).";
function decodeEbook(row: Row | undefined, id: string) {
  if (!row) return undefined;
  check(Number.isSafeInteger(row.revision) && row.revision > 0, EBOOK_UNREADABLE);
  try { return readEbook(ebookKey(id), row.payload); }
  catch { throw new RecordError(EBOOK_UNREADABLE); }
}
/** Notes beside the bookmarks. A missing, newer or unavailable one never hides a book. */
async function ebooksFor(db: Supabase, ids: string[]) {
  const found = new Map<string, EbookPage>();
  if (!ids.length) return found;
  try {
    const rows = await db.rest<Row[]>("dayframe_account_records", {
      select: columns, record_key: ids.length === 1 ? "eq." + ebookKey(ids[0]) : "in.(" + ids.map(ebookKey).join(",") + ")",
    });
    for (const id of ids) {
      try {
        const page = decodeEbook(rows.find(row => row.record_key === ebookKey(id)), id);
        if (page) found.set(id, page);
      } catch { /* Leave this note out. */ }
    }
  } catch { /* The bookmarks alone are still right. */ }
  return found;
}
const withEbook = (page: ReadingBookPage, revision: number, note: EbookPage | undefined, today: string) => {
  const book = describe(page, revision);
  // `ebookPage` is what she typed for the current bookmark, null after a paper entry.
  return !note ? book : { ...book, ebookTotalPages: ebookTotal(note), ebookPage: ebookMark(note, today, book.currentPage)?.page ?? null };
};
function slice<T>(items: T[], start: number) {
  const end = start + 50;
  return { items: items.slice(start, end), nextOffset: end < items.length ? end : null };
}

export async function getReading(db: Supabase, args: unknown, today: string) {
  const parsed = overview.safeParse(args);
  check(parsed.success, "Use reading with optional offset and target_books, or a single book_id.");
  const { book_id, offset, target_books } = parsed.data;
  if (book_id) {
    check(!offset && !target_books);
    const row = await one(db, readingKey({ kind: "book", id: book_id }));
    const page = row && decode(row);
    check(row && page?.kind === "book" && visible(page), "Reading book unavailable.");
    const note = (await ebooksFor(db, [page.id])).get(page.id);
    return { area: "reading", date: today, revision: row.revision, value: withEbook(page, row.revision, note, today) };
  }

  const { month, nextMonth, suggested } = firstReadingMonth(target_books ?? 1, today);
  const books = new Map<string, ReadingBookPage>();
  const revisions = new Map<string, number>();
  const pages: ReadingPage[] = [];
  let order: string[] = [];
  let current = 0, next = 0, scheduled: number | null | undefined, needsReview = false;
  for await (const { page, revision } of scan(db, false)) {
    if (page.kind === "plan") {
      if (page.month <= month && page.order) order = page.order.head.value;
      if (page.month === month) current = revision;
      if (page.month === nextMonth) { next = revision; scheduled = page.target?.head.value; }
    } else {
      if (page.finishedOn.head.value && page.finishedOn.head.value < month) continue;
      // The shared calculation uses removals to re-anchor the pace. They
      // must never enter the visible book directory or the returned order.
      if (!visible(page)) { pages.push(page); continue; }
      books.set(page.id, page);
      revisions.set(page.id, revision);
    }
    if (hasCopies(page)) needsReview = true;
    pages.push(page);
  }

  const summary = readingMonth(pages, today);
  const recent = summary && mostRecentReading(summary, books);
  // Never echo an old order verbatim: it can still contain removed IDs.
  const priority = new Map([...new Set([...(summary?.queue ?? []), ...order])].map((key, i) => [key, i]));
  const rank = (b: ReadingBookPage) => active(b) ? priority.get(b.id) ?? priority.size
    : priority.size + (b.finishedOn.head.value ? 2 : 1);
  const sorted = [...books.values()].sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const listed = slice(sorted, offset);
  const notes = await ebooksFor(db, listed.items.map(b => b.id));
  return {
    area: "reading", date: today, revision: current, nextOffset: listed.nextOffset,
    value: {
      month, nextMonth, nextRevision: next, scheduledTarget: scheduled, needsReview,
      newBookId: crypto.randomUUID(),
      ...(target_books && !summary && scheduled === undefined ? { suggestedFirstMonth: suggested } : {}),
      summary: summary && {
        ...summary, goal: { month, targetBooks: summary.goal.targetBooks, minimumPages: summary.goal.minimumPages },
        recentBookId: recent?.id, status: summary.status === "behind" && summary.anchor === today ? "starting" : summary.status,
      },
      books: listed.items.map(b => withEbook(b, revisions.get(b.id)!, notes.get(b.id), today)),
    },
  };
}

export async function readingHistory(db: Supabase, args: unknown) {
  const parsed = history.safeParse(args);
  check(parsed.success, "Reading history takes optional book_id, date (YYYY-MM-DD) and offset.");
  const { date, book_id, offset } = parsed.data;
  const items = [];
  for await (const { page, revision } of scan(db, true, book_id)) {
    if (page.kind !== "book" || !visible(page)) continue;
    const info = { bookId: page.id, title: page.edition.head.value.title, revision, needsReview: hasCopies(page) };
    const finished = page.finishedOn.head.value;
    const log = readingLog(page);
    for (const entry of log) {
      if (!date || entry.date === date) items.push({ ...info, ...entry, finished: entry.date === finished });
    }
    if (finished && (!date || date === finished) && log.at(-1)?.date !== finished) {
      const throughPage = log.at(-1)?.throughPage ?? page.start.head.value.initialPage;
      items.push({ ...info, date: finished, fromPage: throughPage, throughPage, pages: 0, finished: true });
    }
  }
  items.sort((a, b) => b.date.localeCompare(a.date) || a.bookId.localeCompare(b.bookId));
  return slice(items, offset);
}

function edition(input: Edit, old?: ReadingEdition): ReadingEdition {
  const totalPages = input.total_pages === undefined ? old?.totalPages ?? null : input.total_pages;
  const isbn13 = input.isbn === undefined ? old?.isbn13 ?? null : input.isbn && readingIsbn(input.isbn);
  check(input.isbn == null || !!isbn13, "Use a valid ISBN-10 or ISBN-13.");
  check(!!input.pages_confirmed === !!input.total_pages,
    "Only supply total_pages with pages_confirmed=true for an exact owner-provided or verified edition count.");
  check(!old || old.isbn13 === isbn13 || !old.totalPages || input.total_pages !== undefined,
    "When changing editions, supply a verified total or explicitly clear total_pages with null.");
  return {
    title: input.title ?? old?.title ?? "",
    author: input.author === undefined ? old?.author ?? null : input.author,
    publisher: input.publisher === undefined ? old?.publisher ?? null : input.publisher,
    isbn13, totalPages,
    pageSource: input.total_pages === undefined ? old?.pageSource ?? null : totalPages ? "manual" : null,
    sourceId: input.total_pages === undefined ? old?.sourceId ?? null : null,
  };
}

// The e-reader page in original pages, from her typed absolute page every time.
function fromEbook(input: Edit, prior: ReadingBookPage | undefined, note: EbookPage | undefined) {
  if (input.ebook_page === undefined) return undefined;
  const total = input.ebook_total_pages ?? ebookTotal(note), original = prior?.edition.head.value.totalPages;
  check(input.ebook_total_pages !== null && total, "This book has no e-book total. Ask the owner, then supply ebook_total_pages.");
  check(original, "The original total is unknown, so an e-book page can't be converted. Ask for the paper total. Never guess.");
  const through = toOriginalPage(input.ebook_page, total, original);
  check(through !== null, "ebook_page is over the e-book total of " + total + ". No changes submitted.");
  return { page: input.ebook_page, total, through };
}

function changeBook(input: Edit, prior: ReadingBookPage | undefined, stamp: ReadingStamp, now: number, converted?: number) {
  const { action, date } = input;
  if (action === "add_book") {
    check(!prior && input.title && input.revision === 0);
    return newReadingBook(input.id!, stamp, now, edition(input), {
      startedOn: input.started_on ?? (input.initial_page ? stamp.on : null), initialPage: input.initial_page ?? 0,
    });
  }
  check(prior && visible(prior), stale);
  const patch: ReadingBookEdit = {};
  if (action === "update_book") {
    const next = edition(input, prior.edition.head.value);
    if (!equalData(next, prior.edition.head.value)) patch.edition = next;
    const start = prior.start.head.value;
    const updated = {
      startedOn: input.started_on === undefined ? start.startedOn : input.started_on,
      initialPage: input.initial_page ?? start.initialPage,
    };
    if (!equalData(updated, start)) patch.start = updated;
  } else if (action === "reopen") {
    check(prior.finishedOn.head.value);
    patch.finishedOn = null;
    patch.shelf = "active";
  } else if (action === "pause" || action === "resume") {
    check(!prior.finishedOn.head.value && (action === "pause" ? active(prior) : prior.shelf.head.value === "paused"));
    patch.shelf = action === "pause" ? "paused" : "active";
  } else {
    check(date && date <= stamp.on && active(prior));
    check(input.ebook_total_pages === undefined || converted !== undefined, "Supply ebook_total_pages here only with ebook_page.");
    const modes = [input.pages, input.through_page, input.percent, converted].filter(v => v !== undefined);
    check(modes.length === 1 || (action === "finish" && !modes.length),
      "Choose exactly one of through_page, pages added, percent or ebook_page. A finish can omit all of them.");
    if (modes.length) {
      const mode = input.pages !== undefined ? "more" : input.percent !== undefined ? "percent" : "through";
      const previous = readingLog(prior).findLast(log => log.date <= date)?.throughPage ?? prior.start.head.value.initialPage;
      const through = toReadingPage(mode, String(modes[0]), previous, prior.edition.head.value.totalPages);
      check(through !== null);
      if (through !== previous) patch.mark = { day: date, through };
    }
    if (action === "finish") patch.finishedOn = date;
  }
  // A new e-book total, or a typed e-book page that lands on the saved bookmark, changes only the note.
  if (!Object.keys(patch).length && (converted !== undefined || input.ebook_total_pages !== undefined)) return prior;
  check(Object.keys(patch).length, "Unchanged reading entry.");
  return editReadingBook(prior, stamp, patch);
}

// The exchange compares revisions independently. Submit just one key and
// verify the complete value, including our unique cell stamp, even on a
// same-revision race. A filtered, empty RPC page is not an acknowledgement.
async function save(db: Supabase, revision: number, value: ReadingPage) {
  const key = readingKey(value);
  let rows: Row[];
  try {
    rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
      { known: {}, changes: [{ key, revision, value }] });
  } catch (error) {
    if (error instanceof ApiProblem && error.status === 409) throw new RecordError(stale);
    // The reply may be lost after the change was saved. Our own stamp tells.
    const landed = await one(db, key).catch(() => undefined);
    if (landed?.revision !== revision + 1 || !equalData(landed.payload, value)) throw error;
    rows = [landed];
  }
  const saved = rows[0] ?? await one(db, key);
  check(rows.length <= 1 && saved?.record_key === key && saved.revision === revision + 1 && equalData(saved.payload, value), stale);
  return { revision: saved.revision, ...(value.kind === "book" ? { book: describe(value, saved.revision) } : { month: value.month }) };
}

// After the bookmark, on its own revision. Set-only fields, so losing a race just means applying them again.
async function saveEbook(db: Supabase, id: string, op: string, change: EbookEdit) {
  const key = ebookKey(id);
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await one(db, key), revision = row?.revision ?? 0;
    const value = editEbook(decodeEbook(row, id), id, op, change);
    const rows = await db.rest<Row[]>("rpc/dayframe_exchange_records", { record_key: "eq." + key }, "POST",
      { known: {}, changes: [{ key, revision, value }] });
    const saved = rows[0] ?? await one(db, key);
    if (saved?.revision === revision + 1 && equalData(saved.payload, value)) return value;
  }
  throw new RecordError(stale);
}

/** Matches the phone's UUIDv7 ordering for concurrent books on the same day. */
function newStamp(today: string, now = Date.now()): ReadingStamp {
  const time = now.toString(16).padStart(12, "0");
  return { on: today, op: time.slice(0, 8) + "-" + time.slice(8) + "-7" + crypto.randomUUID().slice(15) };
}

/** 독서에서 빼기, as in the app: the page stays stored under the shelf `removed`, and nothing shows it again. */
export async function removeReadingBook(db: Supabase, args: Record<string, unknown>, id: string, today: string) {
  const gone = "No book with that ID. Read get_personal_record reading again.";
  check(isReadingKey(readingKey({ kind: "book", id })), gone);
  const key = readingKey({ kind: "book", id });
  const row = await one(db, key);
  const page = row && decode(row);
  check(row && page?.kind === "book" && visible(page), gone);
  check(!hasCopies(page), review);
  const { title, author, status, currentPage, totalPages, startedOn, finishedOn } = readingBook(page);
  return confirmDelete(args, {
    area: "reading", id, name: title, state: page,
    item: { id, title, author, status, currentPage, totalPages, startedOn, finishedOn, logged_days: readingLog(page).length },
    warning: "The book, its reading log and, if finished, its 완독 leave 독서, the history and this month's count, and the daily pace is worked out again. "
      + "The stored page is kept, but neither the app nor this connection can bring the book back.",
    remove: () => save(db, row.revision, editReadingBook(page, newStamp(today), { shelf: "removed" })),
  });
}

export async function editReading(db: Supabase, args: unknown, today: string) {
  const parsed = edit.safeParse(args);
  check(parsed.success);
  const input = parsed.data;
  const { action, revision, date, id, ordered_ids } = input;
  const plan = action === "set_goal" || action === "reorder";
  const keys: readonly string[] = allowed[action];
  check(Object.keys(input).every(k => ["area", "action", "revision"].includes(k) || keys.includes(k) || (!plan && k === "id")));
  const { month, nextMonth } = firstReadingMonth(1, today);
  if (plan) check(date === month || (action === "set_goal" && date === nextMonth), "Use month or nextMonth from the reading overview.");
  else check(id, "Supply id from get_personal_record. Use newBookId with revision 0 for add_book.");
  const key = plan ? readingKey({ kind: "plan", month: date! }) : readingKey({ kind: "book", id: id! });
  const row = await one(db, key);
  check((row?.revision ?? 0) === revision, stale);
  const prior = row && decode(row);
  check(!prior || !hasCopies(prior), review);

  if (action === "reorder") {
    check(ordered_ids && new Set(ordered_ids).size === ordered_ids.length);
    const ids = new Set<string>();
    for await (const { page } of scan(db, true)) {
      if (page.kind !== "book" || !active(page)) continue;
      check(!hasCopies(page), review);
      ids.add(page.id);
    }
    check(ordered_ids.length === ids.size && ordered_ids.every(id => ids.has(id)), "List all active reading IDs once, in order.");
  }

  const now = Date.now(), stamp = newStamp(today, now);
  let value: ReadingPage;
  let typed: ReturnType<typeof fromEbook>;
  if (!plan && input.ebook_page !== undefined) {
    check(prior?.kind === "book", stale);
    typed = fromEbook(input, prior, decodeEbook(await one(db, ebookKey(id!)), id!));
  }
  try {
    if (plan) {
      check(prior?.kind !== "book");
      // Target and order stamps anchor the pace. Echoing either alongside
      // an unrelated edit must not erase skipped days from the calculation.
      const target = prior?.target?.head.value === input.target_books ? undefined : input.target_books;
      const minimum = prior?.minimum?.head.value === input.minimum_pages ? undefined : input.minimum_pages;
      const order = equalData(prior?.order?.head.value, ordered_ids) ? undefined : ordered_ids;
      check(target !== undefined || minimum !== undefined || order, "Supply a changed reading goal or order.");
      value = editReadingPlan(prior, date!, stamp, { target, minimum, order });
    } else {
      check(prior?.kind !== "plan");
      value = changeBook(input, prior, stamp, now, typed?.through);
    }
  } catch (e) {
    if (e instanceof RecordError) throw e;
    throw new RecordError(badEdit);
  }
  const change: EbookEdit = {
    ...(!plan && input.ebook_total_pages !== undefined && { total: input.ebook_total_pages }),
    ...(typed && { format: "ebook" as const, mark: { day: date!, ...typed } }),
  };
  if (value.kind === "plan" || !Object.keys(change).length) return save(db, revision, value);
  const bookmark = value === prior ? undefined : await save(db, revision, value);
  // Both pages, so the owner can check the conversion.
  const result = { revision: bookmark?.revision ?? revision,
    ...(typed && { converted: { ebookPage: typed.page, ebookTotalPages: typed.total, originalPage: typed.through } }) };
  try {
    const note = await saveEbook(db, value.id, stamp.op, change);
    return { ...result, book: withEbook(value, result.revision, note, today) };
  } catch (error) {
    if (!bookmark) throw error instanceof RecordError ? error : new RecordError("E-book pages were not saved. Read again before retrying.");
    return { ...result, book: describe(value, result.revision),
      warning: "The bookmark was saved. Only the e-book note was not. Do not log this entry again." };
  }
}
