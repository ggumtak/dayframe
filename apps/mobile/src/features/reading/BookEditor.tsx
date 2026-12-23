import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, StyleSheet, View } from 'react-native';

import { Button, Divider, Icon, Row, Txt } from '@/components/ui';
import { runAiSearch } from '@/features/ai/client';
import { type AiErrorKind, isRetryable } from '@/features/ai/errors';
import { usageLine } from '@/features/ai/models';
import { AI_ROUTES } from '@/features/ai/routes';
import { BOOK_SEARCH_MODEL, WEB_SEARCH_DISABLED } from '@/features/ai/searchRequest';
import { Action, DayPicker, Field } from '@/features/growth/controls';
import { useSubmitShortcut } from '@/features/keyboard';
import { uuid } from '@/lib/ids';
import { radius, useTheme } from '@/theme';

import { type BookCandidate, type BookSearchResult, type BookStore, isStoreUrl, searchBooks } from './bookSearch';
import * as c from './copy';
import { ebookTotal, validEbookTotal } from './ebook';
import {
  editReadingBook, newReadingBook, type ReadingBookPage, type ReadingEdition, readingIsbn, readingLog, READING_LIMITS,
} from './model';
import { type CatalogEdition, type CatalogMatch, type CatalogResult, createOpenLibrary } from './openLibrary';
import { type EditorProps, Notice, s } from './parts';
import { ebookFor, newStamp, useReadingSave } from './useReading';

type Search = {
  matches?: CatalogMatch[]; choices?: CatalogEdition[]; work?: CatalogMatch; next?: number | null; message?: string;
  /** 책 찾기 candidates, with the cost line under them. */
  books?: BookCandidate[]; spent?: string;
  retry?: boolean; settings?: boolean;
};
/** Session-only note under 전체 쪽수 after a pick; the count itself is saved as `manual`. */
type Found = { kind: 'store'; store: BookStore; url: string | null } | { kind: 'missing' };
type Job = { controller: AbortController; timer?: ReturnType<typeof setTimeout>; timedOut: boolean };

const idle: Search = {};
/** Covers a `pause_turn` continuation on top of the 60 s per-request timeout. */
const DEADLINE_MS = 75_000;

function abortJob(job: Job | null) {
  if (!job) return;
  clearTimeout(job.timer);
  job.controller.abort();
}

function errorText(kind: AiErrorKind, detail: string | null): string {
  if (kind === 'bad_request' && detail?.startsWith(WEB_SEARCH_DISABLED)) return c.findErrors.web_search_disabled;
  if (kind === 'offline' || kind === 'timeout' || kind === 'no_key' || kind === 'bad_key' || kind === 'no_credit' || kind === 'server') {
    return c.findErrors[kind];
  }
  return kind === 'rate_limit' || kind === 'overloaded' ? c.findErrors.server : c.findErrors.default;
}
const failure = (kind: AiErrorKind, detail: string | null): Search => ({
  message: errorText(kind, detail), retry: isRetryable(kind), settings: kind === 'no_key' || kind === 'bad_key',
});

function openStore(url: string) {
  if (isStoreUrl(url)) Linking.openURL(url).catch(() => undefined);
}

function Cover({ uri }: { uri: string | null }) {
  const { colors } = useTheme();
  const [failed, setFailed] = useState(false);
  if (!uri || failed) {
    return <View style={[styles.cover, { backgroundColor: colors.surfaceMuted }]}><Icon name="book" color={colors.textMuted} /></View>;
  }
  return <Image source={{ uri }} style={[styles.cover, { backgroundColor: colors.surfaceMuted }]} resizeMode="cover"
    accessible={false} accessibilityIgnoresInvertColors onError={() => setFailed(true)} />;
}

export function BookEditor({ owner, view, close, book, ebooks }: EditorProps & { book?: ReadingBookPage }) {
  const original = book?.edition.head.value;
  const [title, setTitle] = useState(original?.title ?? '');
  const [author, setAuthor] = useState(original?.author ?? '');
  const [publisher, setPublisher] = useState(original?.publisher ?? '');
  const [isbn, setIsbn] = useState(original?.isbn13 ?? '');
  // Only an ISBN she typed in this editor routes 책 찾기 to the free ISBN lookup. A saved or picked ISBN
  // (hidden under 판본과 시작 정보) never takes the button away from the AI search.
  const [isbnTyped, setIsbnTyped] = useState(false);
  const byIsbn = isbnTyped && !!isbn.trim();
  const [pages, setPages] = useState(original?.totalPages?.toString() ?? '');
  // The e-reader's own count, kept in a separate note. Null hides the field when that note can't be read here.
  const ebook = book ? ebookFor(owner, ebooks, book.id) : ebooks && undefined;
  const savedEbook = ebookTotal(ebook ?? undefined);
  const [ebookPages, setEbookPages] = useState(savedEbook?.toString() ?? '');
  const [sourceId, setSourceId] = useState(original?.sourceId ?? null);
  const [initial, setInitial] = useState(book?.start.head.value.initialPage.toString() ?? '');
  const [startedOn, setStartedOn] = useState(book?.start.head.value.startedOn ?? undefined);
  const [extra, expand] = useState(false);
  const [catalog] = useState(() => createOpenLibrary());
  const [search, setSearch] = useState<Search>(idle);
  const [looking, setLooking] = useState<false | 'ai' | 'catalog'>(false);
  const [found, setFound] = useState<Found | null>(null);
  const request = useRef(0);
  const ai = useRef<Job | null>(null);
  const { saving, save, error, setError } = useReadingSave(owner, view.day, close);
  useEffect(() => () => {
    request.current++;
    abortJob(ai.current);
    ai.current = null;
    catalog.clear();
  }, [catalog]);

  function resetSearch() {
    request.current++;
    abortJob(ai.current);
    ai.current = null;
    catalog.cancel();
    setLooking(false);
    setSearch(idle);
    setError('');
  }

  async function lookup<T>(promise: Promise<CatalogResult<T>>, show: (value: T) => Search) {
    const seq = ++request.current;
    setLooking('catalog');
    setSearch(idle);
    const result = await promise;
    if (request.current !== seq) return;
    setLooking(false);
    setSearch(result.status === 'ok' ? show(result.value) : { message: c.lookupErrors[result.status] });
  }

  // One paid request per tap. Any edit, cancel, close or unmount aborts it and bumps `request`, so a late
  // reply is dropped without touching state.
  async function findBooks(name: string, by: string) {
    const seq = ++request.current;
    abortJob(ai.current);
    catalog.cancel();
    const job: Job = { controller: new AbortController(), timedOut: false };
    job.timer = setTimeout(() => {
      job.timedOut = true;
      job.controller.abort();
    }, DEADLINE_MS);
    ai.current = job;
    setLooking('ai');
    setSearch(idle);
    let result: BookSearchResult;
    try {
      result = await searchBooks({ title: name, author: by }, runAiSearch, job.controller.signal);
    } catch {
      result = { status: 'error', kind: 'server', detail: null };
    } finally {
      clearTimeout(job.timer);
      if (ai.current === job) ai.current = null;
    }
    if (request.current !== seq) return;
    if (result.status === 'error' && result.kind === 'cancelled' && job.timedOut) result = { ...result, kind: 'timeout' };
    if (result.status === 'ok') {
      setLooking(false);
      setSearch({ books: result.candidates, spent: result.cached ? c.findCached : c.findUsage(usageLine(BOOK_SEARCH_MODEL, result.usage)) });
      return;
    }
    if (result.status === 'error' && (result.kind === 'cancelled' || result.kind === 'offline')) {
      setLooking(false);
      setSearch(result.kind === 'offline' ? failure(result.kind, result.detail) : idle);
      return;
    }
    // Silent fallback to the free catalogue (its own lists below). Only if it finds nothing either does
    // the AI outcome show.
    const fallback = await catalog.search(name, by);
    if (request.current !== seq) return;
    setLooking(false);
    if (fallback.status === 'ok') setSearch({ matches: fallback.value });
    else setSearch(result.status === 'none' ? { message: c.findNone } : failure(result.kind, result.detail));
  }

  function find() {
    if (looking) return;
    if (byIsbn) void lookup(catalog.isbn(isbn), choice => ({ choices: [choice] }));
    else if (title.trim()) void findBooks(title, author);
  }
  const canFind = !!title.trim() || byIsbn;
  // 책 추가: Ctrl+Enter taps 찾기, never 추가 (the owner's choice), so a book is not added without its details.
  // 책 편집 leaves the key alone.
  useSubmitShortcut(find, { canSubmit: canFind && !looking && !saving, enabled: !book });
  const list = (work: CatalogMatch, offset = 0) => lookup(catalog.editions(work.workId, offset),
    ({ choices, nextOffset }) => ({ work, choices, next: nextOffset }));
  function select(item: CatalogEdition) {
    const edition = item.book;
    setTitle(edition.title);
    setAuthor(edition.author ?? search.work?.author ?? author);
    setPublisher(edition.publisher ?? '');
    setIsbn(edition.isbn13 ?? '');
    setIsbnTyped(false);
    setPages(edition.totalPages?.toString() ?? '');
    setSourceId(edition.sourceId);
    setFound(null);
    resetSearch();
  }
  function pick(item: BookCandidate) {
    const keepPages = item.totalPages === null && !!pages.trim();
    setTitle(item.title);
    setAuthor(item.author ?? author);
    setPublisher(item.publisher ?? publisher);
    setIsbn(item.isbn13 ?? '');
    setIsbnTyped(false);
    if (!keepPages) setPages(item.totalPages?.toString() ?? '');
    setSourceId(null);
    resetSearch();
    setFound(item.totalPages !== null && item.store ? { kind: 'store', store: item.store, url: item.sourceUrl }
      : keepPages ? null : { kind: 'missing' });
    if (item.totalPages !== null || keepPages || !item.isbn13) return;
    // No proven count: ask the free catalogue for this exact ISBN in the background, silently.
    const seq = request.current;
    catalog.isbn(item.isbn13).then(result => {
      if (request.current !== seq || result.status !== 'ok' || !result.value.book.totalPages) return;
      setPages(result.value.book.totalPages.toString());
      setSourceId(result.value.book.sourceId);
      setFound(null);
    }).catch(() => undefined);
  }
  function openSettings() {
    close();
    router.push(AI_ROUTES.key);
  }

  function commit() {
    const totalPages = pages ? Number(pages) : null;
    const initialPage = Number(initial);
    const isbn13 = isbn.trim() ? readingIsbn(isbn) : null;
    if (!title.trim()) return setError(c.titleError);
    if (isbn.trim() && !isbn13) {
      expand(true);
      return setError(c.isbnError);
    }
    if ((pages && (!/^\d+$/.test(pages) || !totalPages || totalPages > READING_LIMITS.pages))
      || (initial && (!/^\d+$/.test(initial) || initialPage > READING_LIMITS.pages))) return setError(c.pagesError);
    const ebookCount = ebookPages.trim() ? Number(ebookPages) : null;
    if (ebookCount !== null && (!/^\d+$/.test(ebookPages.trim()) || !validEbookTotal(ebookCount))) return setError(c.ebookTotalError);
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
    const stamp = newStamp(view.day), id = book?.id ?? uuid();
    void save(() => {
      if (!book) return [{ after: newReadingBook(id, stamp, Date.now(), edition, start) }];
      const old = book.start.head.value;
      const changeStart = old.initialPage !== initialPage || old.startedOn !== start.startedOn;
      return [{ before: book, after: editReadingBook(book, stamp, { edition, ...(changeStart && { start }) }) }];
    }, undefined, ebookCount === savedEbook ? undefined : [{ id, edit: { total: ebookCount } }]);
  }

  return <>
    <Field titled label={c.bookTitle} value={title} maxLength={READING_LIMITS.title} onChangeText={v => {
      setTitle(v); resetSearch();
    }} />
    <Field titled label={c.author} value={author} placeholder={c.optional} maxLength={READING_LIMITS.author}
      onChangeText={v => { setAuthor(v); resetSearch(); }} />
    <Button kind="secondary" icon="search" label={c.findBook} loading={!!looking} disabled={!canFind} onPress={find} />
    {looking ? <View style={s.between}>
      <Txt variant="small" tone="muted" style={s.flex}>{looking === 'ai' ? c.findBusy : c.lookupBusy}</Txt>
      <Button kind="ghost" label={c.cancel} onPress={resetSearch} />
    </View> : !byIsbn && !search.books ? <Txt variant="small" tone="muted">{c.findCost}</Txt> : null}
    <Notice text={search.message} />
    {search.retry || search.settings ? <View style={s.wrap}>
      {search.retry ? <Button kind="ghost" icon="refresh-cw" label={c.retry} onPress={find} /> : null}
      {search.settings ? <Button kind="ghost" icon="settings" label={c.aiSettings} onPress={openSettings} /> : null}
    </View> : null}
    {search.books ? <View style={s.group}>
      <Txt variant="smallStrong" tone="muted">{c.pickEdition}</Txt>
      {search.books.map((item, i) => <Row key={i} leading={<Cover uri={item.coverUrl} />}
        label={c.bookLine(item.title, item.totalPages)}
        detail={[item.author, item.publisher, item.store && c.storeNames[item.store]].filter(Boolean).join(' · ') || undefined}
        detailBelow onPress={() => pick(item)} />)}
      {search.spent ? <Txt variant="small" tone="muted">{search.spent}</Txt> : null}
      <Button kind="ghost" label={c.notHere} onPress={resetSearch} />
      <Divider />
    </View> : null}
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
      onChangeText={v => { setPages(v); setSourceId(null); setFound(null); resetSearch(); }} />
    <Txt tone="muted" variant="small">
      {sourceId ? c.catalog : found?.kind === 'store' ? c.foundAt(c.storeNames[found.store]) : found ? c.pagesMissing : c.manualHelp}
    </Txt>
    {found?.kind === 'store' && found.url ? <Button kind="ghost" icon="external-link" label={c.openStore}
      onPress={() => openStore(found.url!)} /> : null}
    {ebook !== null ? <>
      <Field titled label={c.ebookTotal} value={ebookPages} placeholder={c.optional} maxLength={6} keyboardType="number-pad"
        onChangeText={v => { setEbookPages(v); setError(''); }} />
      <Txt tone="muted" variant="small">{c.ebookTotalHelp}</Txt>
    </> : null}
    <Action label={c.extraFields} open={extra} onPress={() => expand(!extra)} />
    {extra ? <>
      <Field titled label="ISBN" value={isbn} placeholder={c.optional} autoCapitalize="characters" maxLength={24}
        onChangeText={v => { setIsbn(v); setIsbnTyped(true); setSourceId(null); resetSearch(); }} />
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

const styles = StyleSheet.create({
  cover: { width: 40, height: 58, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
