import { useNavigation } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Divider, EmptyState, Header, IconButton, ListSkeleton, safeBack, Screen, Txt } from '@/components/ui';
import { space } from '@/theme';

import { noteDaysLeft, type NotePage } from '../../../../../packages/shared/notes';
import * as c from './copy';
import { removedNotes } from './list';
import { NoteRow } from './NoteRow';
import { openNote } from './open';
import { purgeById, restoreById, useNotes, usePurge } from './useNotes';

/** 최근 지운 글. The only place where writing is removed for good before its 30 days are over. */
export function DeletedNotes({ owner }: { owner: string }) {
  const { book, failed, retry } = useNotes(owner);
  usePurge(owner, !!book);
  const pages = useMemo(() => book && removedNotes(book), [book]);
  const [now] = useState(() => Date.now());
  const [asking, ask] = useState<string>();
  const navigation = useNavigation();
  const last = pages?.length === 1;
  const row = useCallback(({ item: page }: { item: NotePage }) => (
    <NoteRow page={page} detail={c.daysLeft(noteDaysLeft(page.removed.value!, now))} onOpen={openNote}>
      <View style={styles.actions}>
        <Button kind="secondary" label={c.restore} onPress={() => {
          // Nothing is left to do here after the last one: back to the list it returned to.
          void restoreById(owner, page.id).then(done => { if (done && last && navigation.isFocused()) safeBack(); });
        }} />
        <Button kind="danger" label={c.purge} onPress={() => ask(page.id)} />
      </View>
    </NoteRow>
  ), [owner, now, last, navigation]);
  return (
    <Screen>
      <Header title={c.trash} left={<IconButton name="arrow-left" label={c.back} onPress={safeBack} />} />
      {pages ? (
        <FlatList data={pages} keyExtractor={page => page.id} renderItem={row} ItemSeparatorComponent={Divider}
          initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5} contentContainerStyle={styles.content}
          ListHeaderComponent={pages.length ? <Txt variant="small" tone="muted" style={styles.hint}>{c.trashHint}</Txt> : undefined}
          ListEmptyComponent={<EmptyState title={c.trashEmpty} />} />
      ) : failed ? <EmptyState title={c.loadError} action={<Button kind="secondary" label={c.retry} onPress={retry} />} /> : <ListSkeleton />}
      <ConfirmSheet visible={!!asking} title={c.purgeTitle} message={c.purgeBody} confirmLabel={c.purge} onClose={() => ask(undefined)}
        onConfirm={() => { if (asking) void purgeById(owner, asking); }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.sm, paddingBottom: space.xxl },
  hint: { paddingHorizontal: space.sm, paddingVertical: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingHorizontal: space.sm, paddingBottom: space.md },
});
