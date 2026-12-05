import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';

import { Icon, IconButton, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';

import { useOtaPending, useOtaPendingId } from './ota';
import { releaseQuery, useUpdate } from './useUpdate';
import { resolveUpdateMode, updateBannerKey } from './version';

/** A quiet one-line notice that a newer release or OTA update exists. Tapping it opens the app-update screen. */
export function UpdateBanner() {
  const { colors } = useTheme();
  const { available, required, release, ota, checkOtaSilently } = useUpdate();
  const otaPendingId = useOtaPendingId();
  const otaReady = useOtaPending() || ota === 'ready';
  const mode = resolveUpdateMode({ available, required, otaReady });
  const client = useQueryClient();
  useFocusEffect(useCallback(() => {
    void client.fetchQuery(releaseQuery).catch(() => {});
    checkOtaSilently();
  }, [client, checkOtaSilently]));
  const [dismissed, setDismissed] = useState<string | null>(null);
  const key = updateBannerKey(mode, release?.version, otaPendingId);
  if (!key || (!required && dismissed === key)) return null;
  const showOta = mode === 'ota';
  const title = showOta ? '새 업데이트 준비됨' : required ? '업데이트 필요' : `새 버전 ${release?.version}`;
  return (
    <Animated.View entering={FadeInUp.duration(200)} exiting={FadeOutUp.duration(160)} style={styles.wrap}>
      <Pressable
        accessibilityRole="button" accessibilityLabel={title}
        onPress={() => router.push('/app-update')}
        style={({ pressed }) => [styles.banner, { opacity: pressed ? 0.6 : 1 }]}>
        <Icon name="download" size={15} color={required ? colors.danger : showOta ? colors.accentText : colors.textMuted} />
        <View style={{ flex: 1 }}>
          <Txt variant="small" tone={required ? 'danger' : 'muted'} numberOfLines={1}>
            {title}
          </Txt>
        </View>
        <Txt variant="smallStrong" tone={required ? 'danger' : 'accent'}>업데이트</Txt>
      </Pressable>
      {required ? null : (
        <IconButton
          name="x" label="업데이트 알림 닫기" size={16} color={colors.textMuted} style={{ width: 36, height: 36 }}
          onPress={() => setDismissed(key)} />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm },
  banner: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 40 },
});
