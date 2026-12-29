import { router } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';

import { lineText, type ResolutionLine } from '../../../../../packages/shared/resolutionLines';

/** One written evening, all of it. A tap opens it to change. */
export function LineRow({ when, day, line, onOpen }: { when: string; day: string; line: ResolutionLine; onOpen?: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${when}, ${lineText(line)}`}
      onPress={() => { onOpen?.(); router.push({ pathname: '/resolution/evening', params: { day } }); }}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Txt variant="small" tone="muted" tabular style={styles.when}>{when}</Txt>
      <Txt style={styles.text}>{lineText(line)}</Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.md, minHeight: 44, paddingHorizontal: space.lg, paddingVertical: space.md },
  when: { lineHeight: 22 },
  text: { flex: 1 },
});
