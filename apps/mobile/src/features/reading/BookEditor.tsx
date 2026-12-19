import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, Divider, Row, Txt } from '@/components/ui';
import { Action, DayPicker, Field } from '@/features/growth/controls';
import { uuid } from '@/lib/ids';

import * as c from './copy';
import {
  editReadingBook, newReadingBook, type ReadingBookPage, type ReadingEdition, readingIsbn, readingLog, READING_LIMITS,
} from './model';
import { type CatalogEdition, type CatalogMatch, type CatalogResult, createOpenLibrary } from './openLibrary';
import { type EditorProps, Notice, s } from './parts';
import { newStamp, useReadingSave } from './useReading';

type Search = { matches?: CatalogMatch[]; choices?: CatalogEdition[]; work?: CatalogMatch; next?: number | null; message?: string };

export function BookEditor({ owner, view, close, book }: EditorProps & { book?: ReadingBookPage }) {
  const original = book?.edition.head.value;
  const [title, setTitle] = useState(original?.title ?? '');
  const [author, setAuthor] = useState(original?.author ?? '');
  const [publisher, setPublisher] = useState(original?.publisher ?? '');
  const [isbn, setIsbn] = useState(original?.isbn13 ?? '');
  const [pages, setPages] = useState(original?.totalPages?.toString() ?? '');
  const [sourceId, setSourceId] = useState(original?.sourceId ?? null);
  const [initial, setInitial] = useState(book?.start.head.value.initialPage.toString() ?? '');
  const [startedOn, setStartedOn] = useState(book?.start.head.value.startedOn ?? undefined);
  const [extra, expand] = useState(false);
  const [catalog] = useState(() => createOpenLibrary());
  const [search, setSearch] = useState<Search>({});
  const [looking, setLooking] = useState(false);
  const request = useRef(0);
  const { saving, save, error, setError } = useReadingSave(owner, view.day, close);
  useEffect(() => () => { request.current++; catalog.clear(); }, [catalog]);

  function resetSearch() {
    request.current++;
    catalog.cancel();
    setLooking(false);
    setSearch({});
    setError('');
  }

  async function lookup<T>(promise: Promise<CatalogResult<T>>, show: (value: T) => Search) {
    const seq = ++request.current;
    setLooking(true);
    setSearch({});
    const result = await promise;
    if (request.current !== seq) return;
    setLooking(false);
    setSearch(result.status === 'ok' ? show(result.value) : { message: c.lookupErrors[result.status] });
  }

  function find() {
    if (isbn.trim()) void lookup(catalog.isbn(isbn), choice => ({ choices: [choice] }));
    else void lookup(catalog.search(title, author), matches => ({ matches }));
  }
  const list = (work: CatalogMatch, offset = 0) => lookup(catalog.editions(work.workId, offset),
    ({ choices, nextOffset }) => ({ work, choices, next: nextOffset }));
  function select(item: CatalogEdition) {
    const edition = item.book;
    setTitle(edition.title);
    setAuthor(edition.author ?? search.work?.author ?? author);
    setPublisher(edition.publisher ?? '');
    setIsbn(edition.isbn13 ?? '');
    setPages(edition.totalPages?.toString() ?? '');
    setSourceId(edition.sourceId);
    resetSearch();
  }

  function commit() {
    const totalPages = pages ? Number(pages) : null;
    const initialPage = Number(initial);
    const isbn13 = isbn.trim() ? readingIsbn(isbn) : null;
    if (!title.trim()) return setError(c.titleError);
    if (isbn.trim() && !isbn13) return setError(c.isbnError);
    if ((pages && (!/^\d+$/.test(pages) || !totalPages || totalPages > READING_LIMITS.pages))
      || (initial && (!/^\d+$/.test(initial) || initialPage > READING_LIMITS.pages))) return setError(c.pagesError);
    const history = book ? readingLog(book) : [];
    if (totalPages && (initialPage > totalPages || (history.at(-1)?.throughPage ?? 0) > totalPages)) {
      return setError(c.smallerTotal);
    }
    const edition: ReadingEdition = { title: title.trim(), author: author.trim() || null, publisher: publisher.trim() || null,
      isbn13, totalPages, pageSource: totalPages ? sourceId ? 'openlibrary' : 'manual' : null, sourceId: totalPages ? sourceId : null };
    const earliest = history[0]?.date ?? book?.finishedOn.head.value ?? view.day;
    const start = { initialPage, startedOn: startedOn ?? (initialPage ? earliest : null) };
    if ((start.startedOn && start.startedOn > earliest) || (history.length && initialPage > history[0].throughPage)) {
      expand(true);
      return setError(c.initialError);
    }
    const stamp = newStamp(view.day);
    void save(() => {
      if (!book) return [{ after: newReadingBook(uuid(), stamp, Date.now(), edition, start) }];
      const old = book.start.head.value;
      const changeStart = old.initialPage !== initialPage || old.startedOn !== start.startedOn;
      return [{ before: book, after: editReadingBook(book, stamp, { edition, ...(changeStart && { start }) }) }];
    });
  }

  return <>
    <Field titled label={c.bookTitle} value={title} maxLength={READING_LIMITS.title} onChangeText={v => {
      setTitle(v); resetSearch();
    }} />
    <Field titled label={c.author} value={author} placeholder={c.optional} maxLength={READING_LIMITS.author}
      onChangeText={v => { setAuthor(v); resetSearch(); }} />
    <View style={s.row}>
      <Field style={s.flex} label="ISBN" value={isbn} placeholder="ISBN" autoCapitalize="characters" maxLength={24}
        onChangeText={v => { setIsbn(v); setSourceId(null); resetSearch(); }} />
      <Button kind="secondary" icon="search" label={c.loadPages} loading={looking} disabled={!title.trim() && !isbn.trim()} onPress={find} />
    </View>
    <Txt variant="small" tone="muted">{c.searchHelp}</Txt>
    {looking ? <Txt variant="small" tone="muted">{c.lookupBusy}</Txt> : null}
    <Notice text={search.message} />
    {search.matches ? <View style={s.group}>
      {search.matches.map(work => <Row key={work.workId} icon="book" label={work.title} detail={work.author ?? c.searchEditions}
        detailBelow onPress={() => work.editionId ? lookup(catalog.edition(work.editionId), item => ({ work, choices: [item] })) : list(work)} />)}
    </View> : null}
    {search.choices ? <View style={s.group}>
      <Txt variant="smallStrong" tone="muted">{c.searchEditions}</Txt>
      {search.choices.map(item => <Row key={item.id} label={c.bookLine(item.book.title, item.book.totalPages)}
        detail={[item.book.publisher, item.published, c.editionLanguage(item.language), item.format, item.book.isbn13].filter(Boolean).join(' · ') || item.id}
        detailBelow onPress={() => select(item)} />)}
      {search.work && search.next !== null ? <Button kind="ghost" label={search.next ? c.nextEditions : c.otherEditions}
        onPress={() => list(search.work!, search.next ?? 0)} /> : null}
      <Divider />
    </View> : null}
    <Field titled label={c.total} value={pages} placeholder={c.optional} maxLength={6} keyboardType="number-pad"
      onChangeText={v => { setPages(v); setSourceId(null); resetSearch(); }} />
    <Txt tone="muted" variant="small">{sourceId ? c.catalog : c.manualHelp}</Txt>
    <Action label={c.extraFields} open={extra} onPress={() => expand(!extra)} />
    {extra ? <>
      <Field titled label={c.publisher} placeholder={c.optional} value={publisher} maxLength={READING_LIMITS.publisher}
        onChangeText={setPublisher} />
      <Field titled label={c.initial} placeholder="0" value={initial} keyboardType="number-pad" maxLength={6} onChangeText={setInitial} />
      <Txt tone="muted" variant="small">{c.initialHelp}</Txt>
      <DayPicker label={c.startDay} day={startedOn} today={view.day} past onSelect={setStartedOn} />
    </> : null}
    <Notice text={error} />
    <Button label={book ? c.save : c.addBook} loading={saving} disabled={!title.trim()} onPress={commit} />
  </>;
}
