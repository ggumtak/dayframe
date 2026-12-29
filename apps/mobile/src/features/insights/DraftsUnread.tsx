import { StyleSheet, View } from 'react-native';

import { Button, Txt } from '@/components/ui';
import { retryDrafts, useDraftsUnread } from '@/lib/draftStore';
import { space } from '@/theme';

import { unread } from './copy';

/** By a box that waits for writing left unsaved, while the phone cannot read it. */
export function DraftsUnread() {
  if (!useDraftsUnread()) return null;
  return (
    <View style={styles.block}>
      <Txt variant="small" tone="muted" accessibilityLiveRegion="polite">{unread}</Txt>
      <Button label="다시 시도" kind="secondary" onPress={retryDrafts} style={styles.retry} />
    </View>
  );
}

const styles = StyleSheet.create({ block: { gap: space.sm }, retry: { alignSelf: 'flex-start', minHeight: 40 } });
