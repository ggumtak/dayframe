import Feather from '@expo/vector-icons/Feather';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { dismissToast, getToastSnapshot, registerToastHost, subscribeToastStore, triggerActiveToastAction } from '@/lib/toast';
import { elevation, radius, space, type, useMotion, useTheme } from '@/theme';

/**
 * Renders the toast from `lib/toast` when this is the top-most mounted host (the root one, or the one inside the
 * open Sheet), so a toast is never hidden under a sheet and never shows twice.
 */
export function ToastHost({ bottomOffset = 0, rightInset = 0, leftInset = 0 }: { bottomOffset?: number; rightInset?: number; leftInset?: number }) {
  const { colors, isDark } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const [hostId, setHostId] = useState<number | null>(null);
  const snapshot = useSyncExternalStore(subscribeToastStore, getToastSnapshot, getToastSnapshot);

  useEffect(() => {
    const host = registerToastHost();
    setHostId(host.id);
    return host.unregister;
  }, []);

  const toast = hostId !== null && snapshot.hostId === hostId ? snapshot.toast : null;
  const isError = toast?.tone === 'error';
  // One neutral, inverted toast for every message; an error adds only a small red icon, never a red fill.
  const background = isDark ? colors.surfaceElevated : colors.text;
  const foreground = isDark ? colors.text : colors.background;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: insets.bottom + bottomOffset + space.lg, left: space.lg + leftInset, right: space.lg + rightInset }]}>
      {toast ? (
        <Animated.View
          key={toast.id}
          entering={reduced ? undefined : FadeInDown.duration(180)}
          exiting={reduced ? undefined : FadeOutDown.duration(160)}
          accessibilityLiveRegion="polite" accessibilityRole="alert"
          style={[
            styles.toast,
            { backgroundColor: background },
            isDark && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
            elevation(colors, 2),
          ]}>
          {isError ? <Feather name="alert-circle" size={18} color={colors.danger} /> : null}
          <Text style={[type.small as TextStyle, { color: foreground, flex: 1 }]} numberOfLines={2}>{toast.message}</Text>
          {toast.actionLabel ? (
            <Pressable
              accessibilityRole="button" accessibilityLabel={toast.actionLabel} hitSlop={8}
              onPress={() => { if (!triggerActiveToastAction()) dismissToast(); }}
              style={({ pressed }) => [
                styles.actionPill,
                isDark
                  ? { backgroundColor: pressed ? colors.border : colors.surfaceMuted }
                  : {
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.textMuted,
                    backgroundColor: pressed ? colors.textMuted : 'transparent',
                  },
              ]}>
              <Text style={[type.smallStrong as TextStyle, { color: isDark ? colors.accentText : colors.background }]}>
                {toast.actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space.lg, right: space.lg, alignItems: 'flex-start' },
  toast: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.md, paddingHorizontal: space.lg,
    minHeight: 58, paddingVertical: space.sm, maxWidth: 520, width: '100%',
  },
  actionPill: {
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.sm,
  },
});
