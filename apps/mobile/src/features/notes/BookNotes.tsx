import { useMemo } from 'react';
import { View } from 'react-native';

import { Row, Txt } from '@/components/ui';

import { noteLines, noteTime } from '../../../../../packages/shared/notes';
import * as c from './copy';
import { bookNotes } from './list';
import { openNewNote, openNote } from './open';
import { useNotes } from './useNotes';

/** On a book's own sheet: write about it, and what was written before. `leave` closes the sheet first. */
export function BookNotes({ owner, book, leave }: { owner: string; book: { id: string; title: string }; leave: () => void }) {
  const notes = useNotes(owner).book;
  const pages = useMemo(() => notes ? bookNotes(notes, book.id) : [], [notes, book.id]);
  return (
    <View>
      <Row icon="edit-3" label={c.writeReview} onPress={() => { leave(); openNewNote(book); }} />
      {pages.length ? <Txt variant="smallStrong" tone="muted" accessibilityRole="header">{c.bookNotes}</Txt> : null}
      {pages.map(page => <Row key={page.id} label={noteLines(page).heading || c.blank} detail={c.date(noteTime(page))} detailBelow
        onPress={() => { leave(); openNote(page.id); }} />)}
    </View>
  );
}
