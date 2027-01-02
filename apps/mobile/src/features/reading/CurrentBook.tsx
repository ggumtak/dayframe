import { type ReactNode, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, ProgressBar, Txt } from '@/components/ui';
import { Action } from '@/features/growth/controls';
import { showToast } from '@/lib/toast';

import * as c from './copy';
import { ebookFormat } from './ebook';
import { bookProgress, editReadingBook, type ReadingBookPage, type ReadingView } from './model';
import { PageSteps } from './PageSteps';
import { Notice, type Panel, s } from './parts';
import { ReadingChanged } from './state';
import { ebookFor, moveReading, newStamp, persistReading, useEbooks } from './useReading';

/** What today still asks of one book. Today's share is one number for every book of the month's plan. */
export function bookToday({ summary, day }: ReadingView, book: ReadingBookPage) {
  const { atDate, totalPages, next } = bookProgress(book, day);
  const planned = !!summary && summary.status !== 'complete' && summary.queue.includes(book.id);
  const left = planned ? summary.left : 0;
  // Without its page count a book cannot count towards a measured month.
  const measured = totalPages !== null || !summary?.pace;
  const atEnd = totalPages !== null && atDate >= totalPages;
  const through = Math.min(atDate + left, totalPages ?? atDate + left);
  return { atDate, totalPages, planned, left, through, atEnd, canFinish: atEnd && !next,
    canReach: measured && left > 0 && !atEnd };
}

/** The book being read, with its bookmark to move in place. Shared by 독서 계획 and the card of 성장. */
export function CurrentBook({ owner, view, book, onUse, children }: {
  owner: string; view: ReadingView; book: ReadingBookPage; onUse: () => void; children?: ReactNode;
}) {
  const { summary, day } = view;
  const { atDate, totalPages, planned, left, through, atEnd, canReach } = bookToday(view, book);
  const more = canReach ? left - (through - atDate) : 0;
  const target = planned ? summary!.target : 0;
  return <>
    <View style={s.tight}>
      {atEnd || planned ? <Txt variant="title" tabular>
        {atEnd ? c.status.confirmFinish : left ? c.toGo(left) : c.todayDone}
      </Txt> : null}
      <Txt tone="muted" variant="small" tabular>
        {[totalPages ? c.wholeBook(totalPages) : c.unknownPages, canReach ? c.todayUntil(through) : ''].filter(Boolean).join(' · ')}
      </Txt>
    </View>
    <ProgressBar value={target ? summary!.creditedPages / target : totalPages ? atDate / totalPages : 0} height={4} />
    <PageSteps key={book.id} owner={owner} day={day} book={book} onUse={onUse}>
      {more > 0 ? <Txt variant="small" tone="muted">{c.split(more)}</Txt> : null}
      {children}
    </PageSteps>
  </>;
}

/** The one button under the steps: today's share in one tap, then finishing the book. E-book readers type their own page. */
export function BookAction({ owner, view, book, open, onUse }: {
  owner: string; view: ReadingView; book: ReadingBookPage; open: (panel: Panel) => void; onUse: () => void;
}) {
  const { day } = view;
  const { id } = book;
  const { atDate, totalPages, through, canReach, canFinish } = bookToday(view, book);
  const ebooks = useEbooks(owner);
  const onReader = !!totalPages && ebookFormat(ebookFor(owner, ebooks ?? null, id) ?? undefined) === 'ebook';
  const busy = useRef(false);
  const [error, setError] = useState('');
  const run = (work: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setError('');
    onUse();
    work().catch(e => setError(e instanceof RangeError ? c.limitError : e instanceof ReadingChanged ? c.stepStale : c.saveError))
      .finally(() => { busy.current = false; });
  };
  const reach = () => run(async () => {
    await moveReading(owner, day, id, () => through);
    showToast(c.reached(through), { actionLabel: c.undo, onAction: () => {
      // Only what this button did: a page moved since then stays.
      moveReading(owner, day, id, now => now === through ? atDate : now)
        .catch(() => showToast(c.saveError, { tone: 'error' }));
    } });
  });
  const finish = () => run(async () => {
    const text = await persistReading(owner, day, [{ before: book, after: editReadingBook(book, newStamp(day), { finishedOn: day }) }],
      undefined, undefined, true);
    if (text) open({ kind: 'finished', bookId: id, text });
  });
  return <>
    {canFinish ? <Button kind="secondary" icon="check-circle" label={c.finishNow} onPress={finish} />
      : onReader ? <Button kind="secondary" icon="bookmark" label={c.ebookLog} onPress={() => open({ kind: 'log', bookId: id })} />
        : canReach ? <Button kind="secondary" icon="check" label={through === totalPages ? c.reachEnd(through) : c.reach(through)} onPress={reach} /> : null}
    {!totalPages ? <Action label={c.fillTotal} onPress={() => open({ kind: 'edit', bookId: id })} /> : null}
    <Notice text={error} />
  </>;
}
