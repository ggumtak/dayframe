import { router } from 'expo-router';
import { memo, type RefObject, useCallback, useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { Button, Divider, EmptyState, Icon, ListSkeleton, Txt } from '@/components/ui';
import { useAddShortcut } from '@/features/keyboard';
import { uuid } from '@/lib/ids';
import { radius, space, useTheme } from '@/theme';

import { noteLines, type NotePage, noteTime } from '../../../../../packages/shared/notes';
import * as c from './copy';
import { liveNotes } from './list';
import { useNotes } from './useNotes';
import { unsavedNotes } from './writer';

export const openNote = (id: string) => router.push({ pathname: '/note', params: { id } });
/** The note is stored only once something is written in it. */
export const openNewNote = () => router.push({ pathname: '/note', params: { id: uuid(), fresh: '1' } });

const NoteRow = memo(function NoteRow({ page, onOpen }: { page: NotePage; onOpen: (id: string) => void }) {
  const { colors } = useTheme();
  const { heading, rest } = noteLines(page);
  const name = heading || c.blank;
  const meta = [c.date(noteTime(page)), page.book.value?.title].filter(Boolean).join(' · ');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[name, meta, page.copies.length ? c.others(page.copies.length) : ''].filter(Boolean).join(', ')}
      onPress={() => onOpen(page.id)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Txt variant="bodyStrong" tone={heading ? 'default' : 'muted'} numberOfLines={1}>{name}</Txt>
      {rest ? <Txt variant="small" tone="muted" numberOfLines={2}>{rest}</Txt> : null}
      <Txt variant="meta" tone="faint" numberOfLines={1} tabular>{meta}</Txt>
      {page.copies.length ? (
        <View style={styles.mark}>
          <Icon name="copy" size={13} color={colors.accentText} />
          <Txt variant="metaStrong" tone="accent">{c.others(page.copies.length)}</Txt>
        </View>
      ) : null}
    </Pressable>
  );
});

/** 기록 → 자유노트. The screen around it owns the header and its + button, so any layout can hold this list. */
export function NotesBody({ owner, listRef, focused = true }: {
  owner: string; listRef?: RefObject<FlatList | null>; focused?: boolean;
}) {
  const { book, failed, unreadable, retry } = useNotes(owner);
  useAddShortcut(openNewNote, { enabled: focused });
  const pages = useMemo(() => book && liveNotes(book), [book]);
  const open = useCallback((id: string) => { openNote(id); }, []);
  if (!pages) {
    return failed ? <EmptyState title={c.loadError} action={<Button kind="secondary" label={c.retry} onPress={retry} />} /> : <ListSkeleton />;
  }
  // Writing whose screen is gone but that the disk has not taken yet. It is tried again by itself.
  const waiting = unsavedNotes(owner);
  return (
    <FlatList ref={listRef} data={pages} keyExtractor={page => page.id} keyboardShouldPersistTaps="handled"
      initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} contentContainerStyle={styles.content}
      renderItem={({ item }) => <NoteRow page={item} onOpen={open} />} ItemSeparatorComponent={Divider}
      ListHeaderComponent={waiting.length || unreadable?.size ? (
        <View style={styles.notices}>
          {waiting.map(writer => (
            <Pressable key={writer.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/note', params: { id: writer.id, fresh: '1' } })} style={styles.row}>
              <Txt variant="bodyStrong" numberOfLines={1}>{writer.draft.title.trim() || writer.draft.text.trim().slice(0, 80)}</Txt>
              <Txt variant="small" tone="danger">{c.unsaved}</Txt>
            </Pressable>
          ))}
          {unreadable?.size ? <Txt variant="small" tone="muted" style={styles.notice}>{c.unreadable(unreadable.size)}</Txt> : null}
        </View>
      ) : undefined}
      ListEmptyComponent={<EmptyState title={c.empty} action={<Button label={c.write} icon="plus" onPress={openNewNote} />} />} />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.sm, paddingBottom: space.xxl },
  row: { minHeight: 56, paddingHorizontal: space.sm, paddingVertical: space.md, gap: space.xs, borderRadius: radius.sm },
  mark: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  notices: { gap: space.xs },
  notice: { paddingHorizontal: space.sm, paddingVertical: space.sm },
});
