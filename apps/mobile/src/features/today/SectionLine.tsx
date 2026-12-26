import { StyleSheet, View } from 'react-native';

import { Txt } from '@/components/ui';
import { space } from '@/theme';

/** The one heading of 할 일's list: a small muted name, with a count where the rows below can be many. */
export function SectionLine({ title, count }: { title: string; count?: number }) {
  return (
    <View style={styles.line}>
      <Txt variant="smallStrong" tone="muted" accessibilityRole="header">{title}</Txt>
      {count ? <Txt variant="small" tone="muted" tabular>{count}</Txt> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.xs },
});
