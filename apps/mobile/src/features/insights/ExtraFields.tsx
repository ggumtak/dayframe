import type { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';

import { Txt } from '@/components/ui';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import * as copy from './copy';
import { DraftBox } from './DraftBox';
import type { NoteDraft } from './writingDraftsModel';

export const hasNotes = ({ moment, meaning }: NoteDraft): boolean => !!(moment.trim() || meaning.trim());

/** 그때의 나 and 내 말로 푼 뜻: both optional. */
export function ExtraFields({ value, round, onChange, editable, box }: {
  value: NoteDraft; round: number; onChange: (patch: Partial<NoteDraft>) => void; editable: boolean;
  box?: (name: 'moment' | 'meaning') => Pick<ComponentProps<typeof DraftBox>, 'ref' | 'onFocus' | 'late'>;
}) {
  const { colors } = useTheme();
  return (['moment', 'meaning'] as const).map((name) => (
    <View key={name} style={styles.block}>
      <View style={styles.label}>
        <Txt variant="smallStrong" tone="muted">{copy.extraLabel[name]}</Txt>
        <Txt variant="small" tone="faint">{copy.optional}</Txt>
      </View>
      <DraftBox {...box?.(name)} value={value[name]} round={round} onText={(text) => onChange({ [name]: text })}
        textAlignVertical="top" editable={editable} accessibilityLabel={copy.extraLabel[name]}
        placeholder={copy.extraHint[name]} placeholderTextColor={colors.textFaint}
        style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
    </View>
  ));
}

const styles = StyleSheet.create({
  block: { gap: space.xs },
  label: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: {
    ...(type.body as object), fontFamily, fontSize: 15, lineHeight: 22, minHeight: 64,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm,
  },
});
