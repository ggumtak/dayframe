import { Pressable, StyleSheet, View } from 'react-native';

import { Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import * as copy from './copy';
import type { ResolutionTarget } from './resolutionDraft';
import { saying } from './saying';
import { chooseResolution } from './store';

/** One ready sentence for a day without a 다짐. Only a tap takes it. */
export function Suggestion({ target, onChosen }: { target: ResolutionTarget; onChosen?: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={styles.block}>
      <Txt variant="small" tone="muted">{copy.suggest}</Txt>
      <Pressable accessibilityRole="button" onPress={() => { haptic.light(); chooseResolution(copy.suggestion, target); onChosen?.(); }}
        style={({ pressed }) => [styles.offered, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
        <Txt style={saying}>{copy.suggestion}</Txt>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  offered: { padding: space.lg, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
});
