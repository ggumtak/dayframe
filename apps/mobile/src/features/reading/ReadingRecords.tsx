import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Button, Divider, Row, Txt } from '@/components/ui';
import { BookNotes } from '@/features/notes/BookNotes';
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
      {!info.finishedOn && <Row icon="bookmark" label={c.log} onPress={() => show({ kind: 'log', bookId: book.id })} />}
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

export function ReadingHistory({ view, show }: EditorProps) {
  const [shown, setShown] = useState(16);
  const rows = useMemo(() => [...view.books.values()].flatMap(book => {
    if (book.shelf.head.value === 'removed') return [];
    const end = book.finishedOn.head.value;
    return [
      ...(end ? [{ date: end, book, label: c.finished, finish: true }] : []),
      ...readingLog(book).map(log => ({ date: log.date, book, label: c.logDelta(log.pages, log.throughPage), finish: false })),
    ];
  }).sort((a, b) => b.date.localeCompare(a.date)), [view]);
  return <View>
    {!rows.length ? <Txt tone="muted">{c.noHistory}</Txt> : null}
    {rows.slice(0, shown).map(({ book, date, label, finish }) => <Row
      key={book.id + date + finish} label={book.edition.head.value.title} icon={finish ? 'check-circle' : 'bookmark'}
      labelA11y={finish ? c.manageBook(book.edition.head.value.title) : c.recordLabel(book.edition.head.value.title, date)}
      detail={date + ' · ' + label} detailBelow onPress={() => show(finish
        ? { kind: 'manage', bookId: book.id } : { kind: 'log', bookId: book.id, date })} />)}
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
    return [start.startedOn, c.marks(start.initialPage)].filter(Boolean).join(' · ');
  }
  if (field === 'target') return c.bookCount(value as number);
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
