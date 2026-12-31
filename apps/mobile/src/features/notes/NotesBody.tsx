import { router } from 'expo-router';
import { type RefObject, useCallback, useDeferredValue, useLayoutEffect, useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Button, Divider, EmptyState, Icon, IconButton, ListSkeleton, Txt } from '@/components/ui';
import { useAddShortcut } from '@/features/keyboard';
import { fontFamily, radius, space, useTheme } from '@/theme';

import * as c from './copy';
import { findNotes, liveNotes, type NoteHit, removedNotes, searchWords } from './list';
import { NoteRow, noteRow } from './NoteRow';
import { openNewNote, openNote } from './open';
import { useNotes, usePurge } from './useNotes';
import { unsavedNotes } from './writer';

const write = () => openNewNote();
const row = ({ item }: { item: NoteHit }) => <NoteRow page={item.page} found={item.found} onOpen={openNote} />;

/** The tab owns the header and its add button. */
export function NotesBody({ owner, listRef, focused = true, onShowAdd, query, setQuery }: {
  owner: string; listRef?: RefObject<FlatList | null>; focused?: boolean; onShowAdd: (show: boolean) => void;
  query: string; setQuery: (text: string) => void;
}) {
  const { colors } = useTheme();
  const { book, failed, unreadable, retry } = useNotes(owner);
  usePurge(owner, !!book);
  useAddShortcut(write, { enabled: focused });
  const typed = useDeferredValue(query);
  const words = useMemo(() => searchWords(typed), [typed]);
  const pages = useMemo(() => book && liveNotes(book), [book]);
  const hits = useMemo(() => pages && findNotes(pages, words), [pages, words]);
  const removed = useMemo(() => book ? removedNotes(book).length : 0, [book]);
  const openTrash = useCallback(() => router.push('/deleted-notes'), []);
  // Writing whose screen is gone but that the disk has not taken yet. It is tried again by itself.
  const waiting = unsavedNotes(owner);
  const blank = pages?.length === 0 && !waiting.length && !unreadable?.size && !words.length;
  const empty = blank && !removed;
  const showAdd = !!pages && !empty;
  useLayoutEffect(() => {
    onShowAdd(showAdd);
    return () => onShowAdd(false);
  }, [onShowAdd, showAdd]);
  if (!pages) {
    return failed ? <EmptyState title={c.loadError} action={<Button kind="secondary" label={c.retry} onPress={retry} />} /> : <ListSkeleton />;
  }
  return (
    <FlatList ref={listRef} data={hits} keyExtractor={hit => hit.page.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      initialNumToRender={12} maxToRenderPerBatch={12} windowSize={7} contentContainerStyle={[styles.content, blank && styles.empty]}
      renderItem={row} ItemSeparatorComponent={Divider}
      ListHeaderComponent={(
        <View style={styles.head}>
          {waiting.map(writer => (
            <Pressable key={writer.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/note', params: { id: writer.id, fresh: '1' } })} style={noteRow}>
              <Txt variant="bodyStrong" numberOfLines={1}>{writer.draft.title.trim() || writer.draft.text.trim().slice(0, 80)}</Txt>
              <Txt variant="small" tone="danger">{c.unsaved}</Txt>
            </Pressable>
          ))}
          {unreadable?.size ? <Txt variant="small" tone="muted" style={styles.notice}>{c.unreadable(unreadable.size)}</Txt> : null}
          {pages.length || query ? (
            <View style={[styles.search, { backgroundColor: colors.surfaceMuted }]}>
              <Icon name="search" size={16} color={colors.textMuted} />
              <TextInput value={query} onChangeText={setQuery} placeholder={c.search} placeholderTextColor={colors.textMuted}
                accessibilityLabel={c.search} autoCorrect={false} returnKeyType="search" selectionColor={colors.accent}
                style={[styles.input, { color: colors.text }]} />
              {query ? <IconButton name="x" label={c.clearSearch} size={16} color={colors.textMuted} onPress={() => setQuery('')} /> : null}
            </View>
          ) : null}
          {removed && !query ? (
            <Pressable accessibilityRole="button" onPress={openTrash} style={({ pressed }) => [styles.trash, pressed && { opacity: 0.6 }]}>
              <Icon name="trash-2" size={15} color={colors.textMuted} />
              <Txt variant="small" tone="muted">{c.trashCount(removed)}</Txt>
              <Icon name="chevron-right" size={15} color={colors.textFaint} />
            </Pressable>
          ) : null}
        </View>
      )}
      ListEmptyComponent={words.length ? <EmptyState title={c.noMatch} message={removed ? c.noMatchHint : undefined} />
        : blank ? <EmptyState compact icon="edit-3" title={c.empty} action={empty ? <Button label={c.write} icon="plus" onPress={write} /> : undefined} /> : undefined} />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.sm, paddingBottom: space.xxl },
  empty: { paddingTop: space.xl - space.xs },
  head: { gap: space.xs },
  notice: { paddingHorizontal: space.sm, paddingVertical: space.sm },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44, borderRadius: radius.md, paddingLeft: space.md, marginHorizontal: space.sm },
  input: { flex: 1, minWidth: 0, fontFamily, fontSize: 15, paddingVertical: 8 },
  trash: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: space.sm, minHeight: 44, paddingHorizontal: space.md },
});
