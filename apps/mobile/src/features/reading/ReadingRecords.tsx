import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { AileyCheer } from '@/components/AileyCheer';
import { Button, Divider, Row, Txt } from '@/components/ui';
import { Action } from '@/features/growth/controls';
import { BookNotes } from '@/features/notes/BookNotes';
import { writeReview } from '@/features/notes/copy';
import { bookNotes } from '@/features/notes/list';
import { openNewNote } from '@/features/notes/open';
import { useNotes } from '@/features/notes/useNotes';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { formatDate, Temporal } from '@/lib/dates';
import { uuid } from '@/lib/ids';

import * as c from './copy';
import { ebookTotal } from './ebook';
import {
  editReadingBook, newReadingBook, readingBook, type ReadingBookPage, type ReadingEdition, readingKey, readingLog,
  type ReadingShelf, type ReadingStart, type ReadingView, type ReadingWrite,
} from './model';
import { type EditorProps, Notice, s } from './parts';
import { readingChoices } from './review';
import { ebookFor, newStamp, useReadingSave } from './useReading';

export function BookActions({ owner, view, close, show, book, ebooks }: EditorProps & { book: ReadingBookPage }) {
  const { error, saving, save } = useReadingSave(owner, view.day, close);
  const [removing, remove] = useState(false);
  const info = readingBook(book);
  const update = (shelf: ReadingShelf) => save(() => [{
    before: book, after: editReadingBook(book, newStamp(view.day), { shelf }),
  }]);
  // A new reading of the same edition keeps the e-reader's page count.
  const reread = () => {
    const id = uuid(), total = ebookTotal(ebookFor(owner, ebooks, book.id) ?? undefined);
    void save(() => [{ after: newReadingBook(id, newStamp(view.day), Date.now(), book.edition.head.value) }], view.pages,
      total === null ? undefined : [{ id, edit: { total } }]);
  };
  return <>
    <View style={s.tight}>
      <Txt variant="heading">{info.title}</Txt>
      <Txt tone="muted" variant="small">{[info.author, info.publisher, info.isbn13].filter(Boolean).join(' · ')}</Txt>
      <Txt variant="bodyStrong" tabular>
        {info.totalPages ? c.amount(info.currentPage, info.totalPages) : c.bookmark(info.currentPage)}
      </Txt>
    </View>
    <Notice text={error} />
    {removing ? <>
      <Txt>{c.removeCheck}</Txt>
      <Button label={c.remove} loading={saving} onPress={() => update('removed')} />
      <Button kind="ghost" label={c.cancel} onPress={() => remove(false)} />
    </> : <View>
      {!info.finishedOn && <Row icon="bookmark" label={c.otherWays} onPress={() => show({ kind: 'log', bookId: book.id })} />}
      {info.status !== 'paused' && !info.finishedOn && view.active.length > 1
        ? <Row icon="list" label={c.reorder} onPress={() => show({ kind: 'order' })} /> : null}
      <Row icon="edit-2" label={c.editBook} onPress={() => show({ kind: 'edit', bookId: book.id })} />
      {info.finishedOn ? <>
        <Row icon="refresh-cw" label={c.reread} onPress={reread} />
        <Row icon="corner-up-left" label={c.unfinish} onPress={() => save(() => [{
          before: book, after: editReadingBook(book, newStamp(view.day), { finishedOn: null, shelf: 'active' }),
        }])} />
      </> : info.status === 'paused' ? <Row icon="play" label={c.resume} onPress={() => update('active')} />
        : <Row icon="pause" label={c.pause} onPress={() => update('paused')} />}
      <Divider />
      <BookNotes owner={owner} book={{ id: book.id, title: info.title }} leave={close} />
      <Divider />
      <Row icon="minus-circle" label={c.remove} onPress={() => remove(true)} />
    </View>}
  </>;
}

/** Stays open after 완독, so writing about the book is the next tap. */
export function FinishedBook({ owner, close, book, text }: EditorProps & { book: ReadingBookPage; text: string }) {
  const { completionEffect } = usePersonalPrefs();
  return <>
    <View style={s.row}>
      {completionEffect === 'ailey' ? <AileyCheer size={48} /> : null}
      <Txt variant="bodyStrong" style={s.flex} accessibilityLiveRegion="polite">{text}</Txt>
    </View>
    <BookNotes owner={owner} book={{ id: book.id, title: book.edition.head.value.title }} leave={close} />
  </>;
}

export function ReadingHistory({ owner, view, show, close }: EditorProps) {
  const [shown, setShown] = useState(16);
  const [books, showBooks] = useState(5);
  const notes = useNotes(owner).book;
  const finished = useMemo(() => view.finished.slice(0, books).map(book => ({ id: book.id, title: book.edition.head.value.title, on: book.finishedOn.head.value!, written: !notes || !!bookNotes(notes, book.id).length })),
    [view, books, notes]);
  const { rows, months } = useMemo(() => {
    const rows = [...view.books.values()].flatMap(book => book.shelf.head.value === 'removed' ? []
      : readingLog(book).map(log => ({ ...log, title: book.edition.head.value.title })))
      .sort((a, b) => b.date.localeCompare(a.date));
    const months = new Map<string, number>();
    for (const { date, pages } of rows) months.set(date.slice(0, 7), (months.get(date.slice(0, 7)) ?? 0) + pages);
    return { rows, months };
  }, [view]);
  const today = Temporal.PlainDate.from(view.day);
  const day = (date: string) => formatDate(Temporal.PlainDate.from(date), today);
  return <View>
    {!rows.length && !finished.length ? <Txt tone="muted">{c.noHistory}</Txt> : null}
    {finished.length ? <Txt variant="smallStrong" tone="muted" accessibilityRole="header">
      {c.finished + ' ' + c.bookCount(view.finished.length)}</Txt> : null}
    {finished.map(({ id, title, on, written }) => <View key={id} style={[s.wrap, { justifyContent: 'flex-end' }]}>
      <View style={[s.own, { flexBasis: 190 }]}><Row icon="check-circle" label={title} labelA11y={c.manageBook(title)} detail={day(on)} detailBelow
        onPress={() => show({ kind: 'manage', bookId: id })} /></View>
      {written ? null : <Action label={writeReview} onPress={() => { close(); openNewNote({ id, title }); }} />}
    </View>)}
    {view.finished.length > books ? <Button kind="ghost" label={c.moreBooks} onPress={() => showBooks(n => n + 10)} /> : null}
    {rows.slice(0, shown).map(({ bookId, title, date, pages, throughPage }, i) => {
      const month = date.slice(0, 7);
      return <View key={bookId + date}>
        {month !== rows[i - 1]?.date.slice(0, 7) ? <View style={[s.between, s.line]}>
          <Txt variant="smallStrong" tone="muted" accessibilityRole="header">
            {(month.slice(0, 4) === view.day.slice(0, 4) ? '' : month.slice(0, 4) + '년 ') + c.month(date)}</Txt>
          <Txt variant="smallStrong" tabular>{c.monthPages(months.get(month)!)}</Txt>
        </View> : null}
        <Row label={title} icon="bookmark" labelA11y={c.recordLabel(title, date)}
          detail={day(date) + ' · ' + c.logDelta(pages, throughPage)} detailBelow
          onPress={() => show({ kind: 'log', bookId, date })} />
      </View>;
    })}
    {rows.length > shown ? <Button kind="ghost" label={c.moreHistory} onPress={() => setShown(n => n + 16)} /> : null}
  </View>;
}

function describe(view: ReadingView, field: string, value: unknown): string {
  if (value === null) return c.none;
  if (field === 'edition') {
    const edition = value as ReadingEdition;
    return [c.bookLine(edition.title, edition.totalPages), edition.author, edition.publisher, edition.isbn13].filter(Boolean).join(' · ');
  }
  if (field === 'shelf') return c.shelves[value as ReadingShelf];
  if (field === 'order') return (value as string[]).map(id => view.books.get(id)?.edition.head.value.title ?? c.none).join(' → ') || c.none;
  if (field === 'start') {
    const start = value as ReadingStart;
    return [start.startedOn && formatDate(Temporal.PlainDate.from(start.startedOn), Temporal.PlainDate.from(view.day)), c.marks(start.initialPage)].filter(Boolean).join(' · ');
  }
  if (field === 'target') return c.bookCount(value as number);
  if (field === 'finishedOn') return formatDate(Temporal.PlainDate.from(value as string), Temporal.PlainDate.from(view.day));
  return typeof value === 'number' ? c.marks(value) : String(value);
}

export function ReadingReview({ view, owner, close }: EditorProps) {
  const { saving, save, error, setError } = useReadingSave(owner, view.day, close);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number>();
  const { page, field } = view.conflicts[index];
  const choices = readingChoices(page, field);
  const name = (item: typeof view.conflicts[number]) => (item.page.kind === 'plan'
    ? c.month(item.page.month) : item.page.edition.head.value.title) + ' · ' + (c.conflictNames[item.field] ?? item.field);
  function resolve() {
    if (selected === undefined) return;
    let write: ReadingWrite;
    try { write = choices[selected].select(newStamp(view.day)); }
    catch { setError(c.conflictInvalid); return; }
    void save(() => [write]);
  }
  return <>
    <Txt variant="small" tone="muted">{c.compare}</Txt>
    {view.conflicts.length > 1 ? view.conflicts.map((item, i) => (
      <Row key={readingKey(item.page) + item.field} label={name(item)} radioChecked={i === index}
        onPress={() => { setIndex(i); setSelected(undefined); setError(''); }} />
    )) : <Txt variant="heading">{name(view.conflicts[index])}</Txt>}
    <Divider />
    {choices.map((item, i) => <Row key={i} label={describe(view, field, item.value)}
      detail={(i === 0 ? c.current : c.alternative) + ' · ' + item.on} detailBelow
      radioChecked={i === selected} onPress={() => { setSelected(i); setError(''); }} />)}
    <Notice text={error} />
    <Button label={c.keep} onPress={resolve} loading={saving} disabled={selected === undefined} />
  </>;
}
