import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { CARD_GAP, CARD_INSET, radius, space, useTheme } from '@/theme';

import {
  clearItemClipboard,
  type ClipboardPayload,
  clipboardSummaryLabel,
  countBarInView,
  pasteAutoHint,
  useItemClipboard,
} from './itemClipboard';

const DISMISS_HIT_SLOP = { top: 6, bottom: 6, left: 4, right: 6 } as const;

export interface PasteBannerProps {
  /** Which clipboard payload kind(s) this screen accepts. Defaults to `'both'`. */
  accept?: 'tasks' | 'habits' | 'both';
  /** Explicit muted auto-placement hint (e.g. `'오후로 자동 설정'`, `'업무 목록에 추가'`). */
  hint?: string;
  /** Destination label (from `pasteLocationLabel`) used to derive a natural Korean hint when `hint` is omitted. */
  locationLabel?: string;
  /** Invoked when the user taps the banner to paste the current clipboard payload. */
  onPaste: (payload: ClipboardPayload) => void;
  /** It sits above the scrolled list, so a copy made on this screen always shows here and needs no toast. */
  inView?: boolean;
  /** Omits default `CARD_INSET` / `CARD_GAP` margins when placed inside an already padded container. */
  flush?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Compact, calm, dismissible paste bar matching `RoutineBar` proportions.
 * Appears only when the in-app clipboard holds items compatible with `accept`, keeping the screen's one
 * filled button rule intact by using the surface card style with an accent icon and label.
 */
export function PasteBanner({
  accept = 'both',
  hint,
  locationLabel,
  onPaste,
  inView = false,
  flush = false,
  style,
}: PasteBannerProps) {
  const { colors } = useTheme();
  const payload = useItemClipboard();
  useFocusEffect(useCallback(() => (inView ? countBarInView() : undefined), [inView]));

  if (!payload || payload.items.length === 0) return null;
  if (accept !== 'both' && payload.kind !== accept) return null;

  const summary = clipboardSummaryLabel(payload);
  const resolvedHint = hint?.trim() || (locationLabel ? pasteAutoHint(locationLabel) : '');
  const pasteA11y = resolvedHint ? `${summary} 붙여넣기, ${resolvedHint}` : `${summary} 붙여넣기`;

  return (
    <View
      style={[
        styles.bar,
        !flush && styles.inset,
        { backgroundColor: colors.surface, borderColor: colors.border },
        style,
      ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pasteA11y}
        onPress={() => onPaste(payload)}
        style={({ pressed }) => [styles.main, pressed && { backgroundColor: colors.surfaceMuted }]}>
        <Icon name="clipboard" size={16} color={colors.accentText} />
        <View style={styles.textColumn}>
          <View style={styles.titleRow}>
            <Txt variant="smallStrong" numberOfLines={1} style={styles.summary}>
              {summary}
            </Txt>
            <Txt variant="smallStrong" tone="accent" numberOfLines={1} style={styles.verb}>
              붙여넣기
            </Txt>
          </View>
          {resolvedHint ? (
            <Txt variant="meta" tone="muted" numberOfLines={1}>
              {resolvedHint}
            </Txt>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="복사한 항목 지우기"
        hitSlop={DISMISS_HIT_SLOP}
        onPress={() => {
          haptic.tap();
          clearItemClipboard();
        }}
        style={({ pressed }) => [styles.dismiss, pressed && { backgroundColor: colors.surfaceMuted }]}>
        <Icon name="x" size={16} color={colors.textFaint} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 42,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  inset: {
    marginHorizontal: CARD_INSET,
    marginBottom: CARD_GAP,
  },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.md,
    paddingRight: space.xs,
    paddingVertical: 6,
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minWidth: 0,
  },
  summary: {
    flexShrink: 1,
  },
  verb: {
    flexShrink: 0,
  },
  dismiss: {
    minWidth: 36,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    flexShrink: 0,
  },
});
