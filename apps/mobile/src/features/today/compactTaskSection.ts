import { StyleSheet } from 'react-native';

import { space } from '@/theme';

// One borderless surface per section. Rows keep their own inset dividers and touch geometry;
// the reclaimed space comes from the section frame, not from the checkboxes or the text.
const styles = StyleSheet.create({
  list: { marginHorizontal: space.xs, borderWidth: 0, borderRadius: 0, paddingVertical: space.xs },
});

export const compactTaskSection = styles.list;
