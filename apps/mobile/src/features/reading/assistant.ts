import { parseRecordDate } from '../../../../../packages/shared/recordDate.ts';
import * as c from './copy.ts';
import {
  bookProgress, changesForPlans, DEFAULT_READING_MINIMUM, editReadingBook, firstReadingMonth, newReadingBook,
  type ReadingBookEdit, type ReadingBookPage, type ReadingEdition, type ReadingPlanEdit, type ReadingStamp,
  type ReadingView, type ReadingWrite, READING_LIMITS, readingBook, readingGoalEdits, readingView, toReadingPage,
  validReadingEdition,
} from './model.ts';
import { type EbookEdit, ebookMark, type EbookNote, ebookPage, type EbookReplica, ebookTotal, toOriginalPage } from './ebook.ts';
import { ReadingChanged, type ReadingReplica } from './state.ts';

export const READING_PARAMS = [
  'reading_target', 'reading_minimum', 'reading_first', 'reading_author', 'reading_total', 'reading_ebook_total',
  'reading_mode', 'reading_value', 'reading_finish', 'reading_shelf',
] as const;
type Kind = keyof typeof c.readingLabels;
export const isReadingKind = (kind: string): kind is Kind => Object.hasOwn(c.readingLabels, kind);
const planId = 'reading-plan';

// These stay with the in-memory preview. Only "record" goes in the prompt.
export type ReadingTargets = {
  owner: string;
  view: ReadingView;
  books: Map<string, ReadingBookPage>;
  explicitTotal?: number;
  ebooks?: EbookReplica;
  explicitEbookTotal?: number;
};
export type ReadingEdit = {
  reading: ReadingTargets; title: string; detail: string; ebook?: EbookEdit;
} & (
  | { kind: 'set_reading_goal'; edit: ReadingPlanEdit; prorate: boolean }
  | { kind: 'add_reading_book'; edition: ReadingEdition }
  | { kind: 'log_reading' | 'update_reading_book' | 'remove_reading_book'; book: ReadingBookPage; edit: ReadingBookEdit }
);

/** The one paper and the one e-book total the owner stated. Unclear ones are left out, so Ailey has to ask. */
function statedTotals(request: string) {
  const text = request.replace(c.notEbook, '종이책 ');
  const ebook = [...text.matchAll(c.explicitEbookTotal)];
  const rest = text.replace(c.explicitEbookTotal, ' ');
  const other = [...rest.matchAll(c.explicitTotal)];
  const only = (found: RegExpExecArray[]) => found.length === 1 ? Number(found[0].slice(1).find(Boolean)) : undefined;
  const total = only(other);
  if (total && !ebook.length && c.mentionsEbook.test(rest)) {
    const { index, 0: words } = other[0];
    const before = rest.slice(0, index);
    if (!c.paperBefore.test(before) && !c.paperAfter.test(rest.slice(index + words.length))) {
      return { ebook: c.ebookBefore.test(before) ? total : undefined };
    }
  }
  return { paper: total, ebook: only(ebook) };
}

export function readingAttachment(book: ReadingReplica, owner: string, date: string, request: string, ebooks?: EbookReplica) {
  const view = readingView(book, date);
  const { summary, active, paused, conflicts } = view;
  const books = new Map<string, ReadingBookPage>();
  const items = [...active, ...paused].slice(0, 20).map((page, i) => {
    const target_id = 'reading-' + i;
    books.set(target_id, page);
    const { title, author, status, totalPages, currentPage, startedOn } = readingBook(page);
    const ebook = ebooks && ebookPage(ebooks, page.id);
    const ebookTotalPages = ebookTotal(ebook) ?? undefined;
    return { target_id, title, author, status, totalPages, currentPage, startedOn,
      ebookTotalPages, ebookPage: ebookTotalPages && ebookMark(ebook, date, currentPage)?.page,
      inPlan: summary?.queue.includes(page.id), recent: page === view.recent };
  });
  const finished = view.finished.slice(0, 10).map((page, i) => {
    const target_id = 'finished-' + i, { title, author, finishedOn } = readingBook(page);
    books.set(target_id, page);
    return { target_id, title, author, finishedOn };
  });
  const stated = statedTotals(request);
  const reading: ReadingTargets = { owner, view, books, explicitTotal: stated.paper, ebooks, explicitEbookTotal: stated.ebook };
  const month = date.slice(0, 7) + '-01';
  const scheduled = view.plans.filter(p => p.month > month && p.target).at(-1);
  const record = {
    target_id: planId, date, needsReview: conflicts.length > 0,
    plan: summary && {
      targetBooks: summary.goal.targetBooks, minimumPages: summary.goal.minimumPages,
      finished: summary.finishedBookIds.length, missing: summary.missingBooks, daysLeft: summary.daysLeft,
      target: summary.target, read: summary.creditedPages, left: summary.left, required: summary.pace?.required,
      cap: summary.pace?.cap, status: summary.anchor === date && summary.status === 'behind' ? 'starting' : summary.status,
    },
    scheduled: scheduled && { month: scheduled.month, target: scheduled.target?.head.value },
    activeListComplete: active.length <= items.length, moreBooks: items.length < active.length + paused.length, items,
    finished, moreFinished: finished.length < view.finished.length,
  };
  return { area: c.reading, date, record, reading };
}

const integer = (s: string, max: number) => /^[1-9]\d{0,5}$/.test(s) && Number(s) <= max ? Number(s) : undefined;

export function parseReadingEdit(kind: Kind, id: string, fields: ReadonlyMap<string, unknown>,
  reading: ReadingTargets, today: string): ReadingEdit | null {
  const { view, books } = reading;
  if (view.day !== today || view.conflicts.length) return null;
  if (kind === 'remove_reading_book') {
    const book = books.get(id);
    return book && !fields.size ? { kind, reading, book, edit: { shelf: 'removed' }, title: readingBook(book).title, detail: c.removeUndo } : null;
  }
  if (!fields.size) return null;
  const get = (key: string) => {
    const text = fields.get(key);
    return typeof text === 'string' && !/[\r\n\0]/.test(text) ? text.trim() : '';
  };
  const only = (...keys: string[]) => [...fields.keys()].every(k => keys.includes(k) && !!get(k));
  if (kind === 'set_reading_goal') {
    if (id !== planId || !only('reading_target', 'reading_minimum', 'reading_first', 'ordered_ids')) return null;
    const target = integer(get('reading_target'), READING_LIMITS.books);
    const minimum = integer(get('reading_minimum'), READING_LIMITS.minimum);
    const first = get('reading_first');
    if ((!target && (!view.summary || fields.has('reading_target'))) || (!minimum && fields.has('reading_minimum'))
      || (first && (view.summary || !target || !['prorated', 'full'].includes(first)))) return null;
    const edit: ReadingPlanEdit = {};
    const lines: string[] = [];
    let prorate = false;
    if (target) {
      const { nextMonth, suggested } = firstReadingMonth(target, today);
      const scheduled = view.plans.find(p => p.month === nextMonth)?.target;
      prorate = first === 'prorated' && suggested < target;
      if (prorate && scheduled) return null;
      edit.target = target;
      lines.push(prorate ? c.goalChoice(suggested, target) : c.goalHint(target));
      if (scheduled?.head.value) lines.push(c.scheduled(scheduled.head.value));
    }
    if (minimum || !view.summary) {
      edit.minimum = minimum ?? DEFAULT_READING_MINIMUM;
      lines.push(c.aiMinimum(edit.minimum));
    }
    if (fields.has('ordered_ids')) {
      const ids = get('ordered_ids').split(',').map(x => x.trim());
      const ordered = ids.map(key => books.get(key));
      if (ids.length !== view.active.length || new Set(ids).size !== ids.length
        || ordered.some(b => !b || !view.active.includes(b))) return null;
      edit.order = ordered.map(b => b!.id);
      lines.push(c.aiOrder(ordered.map(b => b!.edition.head.value.title)));
    }
    return { kind, reading, edit, prorate, title: c.goalName, detail: lines.join(' · ') };
  }

  const total = integer(get('reading_total'), READING_LIMITS.pages);
  if (fields.has('reading_total') && (!total || total !== reading.explicitTotal)) return null;
  const ebookPages = integer(get('reading_ebook_total'), READING_LIMITS.pages);
  if (fields.has('reading_ebook_total') && (!ebookPages || !reading.ebooks || ebookPages !== reading.explicitEbookTotal)) return null;
  if (kind === 'add_reading_book') {
    if (id !== planId || !only('title', 'reading_author', 'reading_total', 'reading_ebook_total')) return null;
    const edition: ReadingEdition = {
      title: get('title'), author: get('reading_author') || null, totalPages: total ?? null,
      pageSource: total ? 'manual' : null, sourceId: null, publisher: null, isbn13: null,
    };
    if (!validReadingEdition(edition)) return null;
    return { kind, reading, edition, title: edition.title, ...(ebookPages && { ebook: { total: ebookPages } }),
      detail: [edition.author, total ? c.aiCount(total) : c.unknownPages, ebookPages && c.aiEbookCount(ebookPages)].filter(Boolean).join(' · ') };
  }

  const book = books.get(id);
  if (!book) return null;
  const info = readingBook(book);
  const edit: ReadingBookEdit = {};
  const lines: string[] = [];
  let ebook: EbookEdit | undefined;
  if (info.finishedOn) {
    // A finished book is only reopened here, as with 완독 취소 in the app.
    if (kind !== 'update_reading_book' || fields.size !== 1 || get('reading_shelf') !== 'active') return null;
    return { kind, reading, book, edit: { finishedOn: null, shelf: 'active' }, title: info.title, detail: c.reopenDetail };
  }
  if (kind === 'update_reading_book') {
    if (!only('reading_total', 'reading_ebook_total', 'reading_shelf')) return null;
    if (total) {
      if (total < info.currentPage || total === info.totalPages) return null;
      edit.edition = { ...book.edition.head.value, totalPages: total, pageSource: 'manual', sourceId: null };
      lines.push((info.totalPages ? c.marks(info.totalPages) : c.unknownPages) + ' → ' + c.aiCount(total));
    }
    if (ebookPages) {
      if (ebookPages === ebookTotal(ebookPage(reading.ebooks!, book.id))) return null;
      ebook = { total: ebookPages };
      lines.push(c.aiEbookCount(ebookPages));
    }
    const shelf = get('reading_shelf');
    if (shelf) {
      if ((shelf !== 'paused' && shelf !== 'active') || shelf === book.shelf.head.value) return null;
      edit.shelf = shelf;
      lines.push(shelf === 'paused' ? c.pause : c.resume);
    }
  } else {
    if (!only('date', 'reading_mode', 'reading_value', 'reading_finish', 'reading_ebook_total') || info.status === 'paused') return null;
    const day = get('date');
    if (!parseRecordDate(day) || day > today || day < (book.start.head.value.startedOn ?? day)) return null;
    const { atDate, lower, upper, next } = bookProgress(book, day);
    const mode = get('reading_mode');
    if (ebookPages && mode !== 'ebook') return null;
    lines.push(day);
    if (mode || fields.has('reading_value')) {
      let through: number | null;
      if (mode === 'ebook') {
        // Converted here from the page she named. Both pages show in the preview.
        const total = ebookPages ?? (reading.ebooks && ebookTotal(ebookPage(reading.ebooks, book.id)));
        const page = /^\d{1,6}$/.test(get('reading_value')) ? Number(get('reading_value')) : -1;
        through = total && info.totalPages ? toOriginalPage(page, total, info.totalPages) : null;
        if (!total || through === null) return null;
        ebook = { ...(ebookPages && { total }), format: 'ebook', mark: { day, page, total, through } };
        lines.push(c.ebookToPaper(page, total, through));
      } else if (mode === 'through' || mode === 'more' || mode === 'percent') {
        through = toReadingPage(mode, get('reading_value'), atDate, info.totalPages);
      } else return null;
      if (through === null || through < lower || through > (upper ?? READING_LIMITS.pages)) return null;
      if (through !== atDate) {
        if (!book.marks[day] && Object.keys(book.marks).length >= READING_LIMITS.marks) return null;
        edit.mark = { day, through };
        lines.push(c.aiMove(atDate, through));
        if (through < atDate) lines.push(c.correction);
        if (next) lines.push(c.laterLog);
      }
    }
    if (fields.has('reading_finish')) {
      if (next || get('reading_finish') !== 'true') return null;
      edit.finishedOn = day;
      lines.push(c.finished);
    }
    if (!edit.mark && !edit.finishedOn && !ebook) return null;
  }
  return { kind, reading, book, edit, title: info.title, ...(ebook && { ebook }), detail: lines.join(' · ') };
}

/** Books just removed, back as they were. Only the shelf carries a new stamp, so the return also wins on other devices. */
export function returnBooks(writes: readonly ReadingWrite[], stamp: ReadingStamp): ReadingWrite[] {
  return writes.flatMap(({ before, after }) => before?.kind === 'book' && after.kind === 'book' && after.shelf.head.value === 'removed'
    ? [{ before: after, after: { ...before, shelf: { ...before.shelf, head: { ...stamp, value: before.shelf.head.value } } } }] : []);
}

// All selected changes must come from the same request. Duplicate targets
// are ambiguous. Never apply a prefix of a rejected batch.
export function readingBatch(owner: string, edits: ReadingEdit[], stamp: ReadingStamp, uuid: () => string, now: number) {
  const targets = edits[0]?.reading;
  if (!targets || targets.owner !== owner || targets.view.day !== stamp.on
    || edits.some(op => op.reading !== targets)) throw new ReadingChanged();
  const { view } = targets;
  const writes: ReadingWrite[] = [];
  const notes: EbookNote[] = [];
  const seen = new Set<string>();
  let suppliedTotal = false, suppliedEbook = false;
  for (const op of edits) {
    const key = op.kind === 'set_reading_goal' ? planId
      : op.kind === 'add_reading_book' ? 'new:' + op.edition.title : op.book.id;
    const total = op.kind === 'add_reading_book' ? op.edition.totalPages
      : op.kind === 'update_reading_book' ? op.edit.edition?.totalPages : null;
    if (seen.has(key) || (total && suppliedTotal) || (op.ebook?.total && suppliedEbook)) throw new ReadingChanged();
    seen.add(key);
    if (total) suppliedTotal = true;
    if (op.ebook?.total) suppliedEbook = true;
    if (op.kind === 'set_reading_goal') {
      writes.push(...changesForPlans(view, readingGoalEdits(view.plans, stamp, op.edit, op.prorate)));
    } else if (op.kind === 'add_reading_book') {
      const id = uuid();
      writes.push({ after: newReadingBook(id, stamp, now + writes.length, op.edition) });
      if (op.ebook) notes.push({ id, edit: op.ebook });
    } else {
      if (op.ebook) notes.push({ id: op.book.id, edit: op.ebook });
      if (Object.keys(op.edit).length) writes.push({ before: op.book, after: editReadingBook(op.book, stamp, op.edit) });
    }
  }
  return { writes, notes, guard: view.pages };
}
