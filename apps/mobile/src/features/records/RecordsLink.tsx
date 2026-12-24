import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import * as c from './copy';

/** Under the field of the task search, whatever is below: the same words in every kind of writing. */
export function RecordsLink({ query, onOpen }: { query: string; onOpen: () => void }) {
  const { colors } = useTheme();
  const words = query.trim();
  return (
    <Pressable accessibilityRole="button" onPress={() => {
      onOpen();
      router.push({ pathname: '/records-search', params: words ? { q: words } : {} });
    }} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name="book-open" size={18} color={colors.accentText} />
      <Txt variant="smallStrong" tone="accent" numberOfLines={2} style={styles.text}>{words ? c.linkWith(words) : c.link}</Txt>
      <Icon name="chevron-right" size={16} color={colors.accentText} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, marginHorizontal: space.md, paddingHorizontal: space.md,
    marginBottom: space.xs, borderRadius: radius.md },
  text: { flex: 1 },
});
