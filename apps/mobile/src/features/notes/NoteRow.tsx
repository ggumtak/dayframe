import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import { noteLines, type NotePage, noteTime } from '../../../../../packages/shared/notes';
import * as c from './copy';

/** `found`: the words around a search match, in place of the first ones. `detail`: in place of the date and book. */
export const NoteRow = memo(function NoteRow({ page, found, detail, children, onOpen }: {
  page: NotePage; found?: string; detail?: string; children?: ReactNode; onOpen: (id: string) => void;
}) {
  const { colors } = useTheme();
  const { heading, rest } = noteLines(page);
  const name = heading || c.blank, more = found ?? rest;
  const meta = detail ?? [c.date(noteTime(page)), page.book.value?.title].filter(Boolean).join(' · ');
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={[name, meta, page.copies.length ? c.others(page.copies.length) : ''].filter(Boolean).join(', ')}
        onPress={() => onOpen(page.id)} style={({ pressed }) => [noteRow, pressed && { backgroundColor: colors.surfaceMuted }]}>
        <Txt variant="bodyStrong" tone={heading ? 'default' : 'muted'} numberOfLines={1}>{name}</Txt>
        {more ? <Txt variant="small" tone="muted" numberOfLines={2}>{more}</Txt> : null}
        <Txt variant="meta" tone="muted" numberOfLines={1} tabular>{meta}</Txt>
        {page.copies.length ? (
          <View style={styles.mark}>
            <Icon name="smartphone" size={13} color={colors.accentText} />
            <Txt variant="metaStrong" tone="accent">{c.others(page.copies.length)}</Txt>
          </View>
        ) : null}
      </Pressable>
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 56, paddingHorizontal: space.sm, paddingVertical: space.md, gap: space.xs, borderRadius: radius.sm },
  mark: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
export const noteRow = styles.row;
