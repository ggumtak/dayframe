import { StyleSheet } from 'react-native';

// One surface per section from edge to edge. Rows keep their own inset dividers and touch geometry;
// the reclaimed space comes from the section frame, not from the checkboxes or the text.
const styles = StyleSheet.create({
  list: { marginHorizontal: 0, borderWidth: 0, borderRadius: 0, paddingVertical: 0 },
});

export const compactTaskSection = styles.list;
