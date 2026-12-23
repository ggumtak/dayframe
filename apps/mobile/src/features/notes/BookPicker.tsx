import { useMemo } from 'react';
import { FlatList } from 'react-native';

import { EmptyState, Row } from '@/components/ui';
import { readingBook } from '@/features/reading/model';
import { ReadingState } from '@/features/reading/parts';
import { useReading } from '@/features/reading/useReading';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';

import { noteBook, type NoteBookLink } from '../../../../../packages/shared/notes';
import * as c from './copy';

/** Mounted only while its sheet is open, so an ordinary note never loads the reading records. */
export function BookPicker({ owner, link, onPick }: { owner: string; link: NoteBookLink | null; onPick: (link: NoteBookLink | null) => void }) {
  const day = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const state = useReading(owner, day);
  const books = useMemo(() => [...state.view?.books.values() ?? []].map(readingBook).filter(book => book.status !== 'removed')
    .sort((a, b) => a.title.localeCompare(b.title, 'ko')), [state.view]);
  if (!state.view) return <ReadingState state={state} />;
  return (
    <FlatList data={books} keyExtractor={book => book.id} style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={link ? <Row icon="x" label={c.unlinkBook} onPress={() => onPick(null)} /> : undefined}
      ListEmptyComponent={<EmptyState title={c.noBooks} />}
      renderItem={({ item }) => <Row label={item.title} detail={item.author || undefined} detailBelow radioChecked={item.id === link?.id}
        onPress={() => onPick(noteBook(item.id, item.title))} />} />
  );
}
