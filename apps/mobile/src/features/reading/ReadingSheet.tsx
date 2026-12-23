import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { Loading, Row, Sheet } from '@/components/ui';

import { BookEditor } from './BookEditor';
import * as c from './copy';
import { GoalEditor, ReorderEditor } from './GoalEditor';
import type { ReadingView } from './model';
import { type Panel, ReadingState, s } from './parts';
import { ProgressEditor } from './ProgressEditor';
import { BookActions, FinishedBook, ReadingHistory, ReadingReview } from './ReadingRecords';
import { useEbooks, useReading } from './useReading';

const titles = {
  goal: c.goalName, order: c.reorder, history: c.history, review: c.review,
  log: c.progress, add: c.addBook, edit: c.editBook, manage: c.manage, finished: c.finished,
};

// Freeze the editor's input until close. An incoming sync updates the
// dashboard behind it, never the draft or the expected revision of a save.
export function ReadingSheet({ owner, initial, view, close, fromToday }: {
  owner: string; initial: Panel; view: ReadingView; close: () => void; fromToday?: boolean;
}) {
  const [panel, show] = useState(initial);
  const [visible, setVisible] = useState(true);
  const ebooks = useEbooks(owner);
  const props = { owner, view, show, close: () => setVisible(false), ebooks: ebooks ?? null };
  const book = 'bookId' in panel ? view.books.get(panel.bookId) : undefined;
  // Only an offline first open has to wait, for one small local read.
  const ready = ebooks !== undefined;
  const link = fromToday ? <Row icon="book-open" label={c.open} onPress={() => {
    props.close();
    router.push('/reading');
  }} /> : null;
  return <Sheet visible={visible} title={panel.kind === 'log' && panel.date ? c.editLog : titles[panel.kind]}
    onClose={props.close} onExited={close}>
    <ScrollView key={panel.kind} style={{ flexShrink: 1 }} contentContainerStyle={s.sheet} keyboardShouldPersistTaps="handled">
      {panel.kind === 'goal' ? <GoalEditor {...props} /> : null}
      {panel.kind === 'order' ? <ReorderEditor {...props} /> : null}
      {!ready ? <Loading /> : null}
      {ready && (panel.kind === 'add' || panel.kind === 'edit') ? <BookEditor {...props} book={book} /> : null}
      {ready && panel.kind === 'manage' && book ? <BookActions {...props} book={book} /> : null}
      {ready && panel.kind === 'log' && book ? <ProgressEditor {...props} book={book} date={panel.date} link={link} /> : null}
      {panel.kind === 'finished' && book ? <FinishedBook {...props} book={book} text={panel.text} /> : null}
      {panel.kind === 'history' ? <ReadingHistory {...props} /> : null}
      {panel.kind === 'review' && view.conflicts.length ? <ReadingReview {...props} /> : null}
      {/* Leaving drops what was typed: not beside the new-book form, and ProgressEditor hides it once a page is typed. */}
      {panel.kind !== 'add' && panel.kind !== 'log' ? link : null}
    </ScrollView>
  </Sheet>;
}

function TodayEditor({ owner, view, close }: { owner: string; view: ReadingView; close: () => void }) {
  const [first] = useState(view);
  const initial: Panel = first.conflicts.length ? { kind: 'review' } : first.recent
    ? { kind: 'log', bookId: first.recent.id } : { kind: 'add' };
  return <ReadingSheet owner={owner} view={first} initial={initial} close={close} fromToday />;
}

// Loaded only in response to the strip tap. No route change or calendar task.
export function TodayReadingSheet({ owner, day, close }: { owner: string; day: string; close: () => void }) {
  const state = useReading(owner, day);
  if (!state.view) return <Sheet visible title={c.title} onClose={close}><ReadingState state={state} /></Sheet>;
  return <TodayEditor owner={owner} view={state.view} close={close} />;
}
