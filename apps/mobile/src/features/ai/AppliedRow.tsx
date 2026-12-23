import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import type { AppliedChange } from './useLaterUndo';

/** Under the message of the newest change: 실행 취소, and the tasks and habits it made or changed. */
export function AppliedRow({ change, busy, onUndo }: { change: AppliedChange; busy: boolean; onUndo: () => void }) {
  const { colors } = useTheme();
  if (!change.undo && !change.places.length) return null;
  const chip = (dimmed: boolean) => [styles.chip, { borderColor: colors.border, opacity: dimmed ? 0.6 : 1 }];
  const look = ({ pressed }: { pressed: boolean }) => chip(pressed);
  return (
    <View style={styles.row}>
      {change.places.map(({ kind, id, title }) => (
        <Pressable key={id} accessibilityRole="button" accessibilityLabel={title + ' 열기'} style={look}
          onPress={() => router.push(kind === 'task' ? { pathname: '/task/[id]', params: { id } } : { pathname: '/habit/[id]', params: { id } })}>
          <Icon name={kind === 'task' ? 'check-square' : 'repeat'} size={15} color={colors.accentText} />
          <Txt variant="smallStrong" numberOfLines={1} style={styles.title}>{title}</Txt>
          <Icon name="chevron-right" size={15} color={colors.textMuted} />
        </Pressable>
      ))}
      {change.undo ? (
        <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onUndo}
          style={({ pressed }) => chip(busy || pressed)}>
          <Icon name="rotate-ccw" size={15} color={colors.textMuted} />
          <Txt variant="smallStrong" tone="muted">실행 취소</Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { marginTop: space.sm, flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignSelf: 'flex-start', maxWidth: '100%' },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 40, maxWidth: '100%',
    paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth,
  },
  title: { flexShrink: 1 },
});
