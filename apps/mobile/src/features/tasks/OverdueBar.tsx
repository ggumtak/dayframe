import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated';

import { Icon, Txt, useOnCard } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, useMotion, useTheme } from '@/theme';

/**
 * The one look for overdue tasks above a day's list (오늘, Timeline, Upcoming), usually the header line of its card: a 44 px row, "지난 일 N" in red
 * and nothing else coloured. With `onOpen` the whole row is one button with a chevron (오늘: it opens 하루 계획, which
 * offers 모두 오늘로 and spreading). Without it, the row keeps two neutral pill actions on the right, and with
 * `open`/`onToggle` the label folds the overdue rows below it.
 */
export function OverdueBar({
  count, moveText, onOpen, openLabel, onSpread, onMoveToday, spreadLabel = '여러 날에 나누어 배정하기', moveTodayLabel = '모두 오늘로 옮기기',
  open, onToggle, separator = false, plain = false,
}: {
  /** 할 일: the screen's own two text sizes and outlined buttons. */
  plain?: boolean;
  count: number;
  moveText?: string;
  /** One tap target for the whole row (no inline actions). */
  onOpen?: () => void;
  openLabel?: string;
  /** Shown only when given. */
  onSpread?: () => void;
  /** The caller owns the haptic and the toast: moving is a success, not a tap. */
  onMoveToday?: () => void;
  spreadLabel?: string;
  moveTodayLabel?: string;
  open?: boolean;
  onToggle?: () => void;
  /** A hairline under the row, where the layout below has no edge of its own. */
  separator?: boolean;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const onCard = useOnCard();
  const foldable = !onOpen && open !== undefined && !!onToggle;
  const turn = useDerivedValue(() => withTiming(open ? 1 : 0, { duration: reduced ? 0 : 180 }));
  const arrow = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 180}deg` }] }));
  const edge = separator && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border };

  const label = (
    <>
      <Txt variant={plain ? 'smallStrong' : 'section'} tone="danger" tabular accessibilityRole="header">지난 일 {count}</Txt>
      {foldable ? <Animated.View style={arrow}><Icon name="chevron-down" size={16} color={colors.textFaint} /></Animated.View> : null}
    </>
  );

  if (onOpen) {
    return (
      <Pressable
        accessibilityRole="button" accessibilityLabel={openLabel ?? `기한 지난 할 일 ${count}개 정리`}
        onPress={() => {
          haptic.tap();
          onOpen();
        }}
        style={({ pressed }) => [styles.row, onCard ? styles.cardRow : styles.openRow, edge, { opacity: pressed ? 0.6 : 1 }]}>
        <Txt variant={plain ? 'smallStrong' : 'section'} tone="danger" tabular style={{ flex: 1 }}>지난 일 {count}</Txt>
        <Icon name="chevron-right" size={16} color={colors.textFaint} />
      </Pressable>
    );
  }

  return (
    <View style={[styles.row, onCard && styles.cardRow, edge]}>
      {foldable ? (
        <Pressable
          accessibilityRole="button" accessibilityLabel={`기한 지난 할 일 ${count}개 ${open ? '접기' : '펼치기'}`}
          accessibilityState={{ expanded: !!open }} hitSlop={LABEL_HIT}
          onPress={() => {
            haptic.tap();
            onToggle();
          }}
          style={({ pressed }) => [styles.label, { opacity: pressed ? 0.6 : 1 }]}>
          {label}
        </Pressable>
      ) : (
        <View style={styles.label}>{label}</View>
      )}
      {onSpread || onMoveToday ? (
        <View style={styles.actions}>
          {onSpread ? (
            <Pressable
              accessibilityRole="button" accessibilityLabel={spreadLabel} hitSlop={PILL_HIT}
              onPress={() => {
                haptic.tap();
                onSpread();
              }}
              style={({ pressed }) => [
                styles.actionPill,
                plain ? [styles.plainAction, { borderColor: colors.textMuted }] : null,
                { backgroundColor: pressed ? colors.border : plain ? 'transparent' : colors.surfaceMuted },
              ]}>
              <Txt variant={plain ? 'smallStrong' : 'caption'} tone={plain ? 'default' : 'muted'} style={plain ? null : styles.actionText}>일정 분산</Txt>
            </Pressable>
          ) : null}
          {onMoveToday ? (
            <Pressable
              accessibilityRole="button" accessibilityLabel={moveText ?? moveTodayLabel} hitSlop={PILL_HIT} onPress={onMoveToday}
              style={({ pressed }) => [
                styles.actionPill,
                plain ? [styles.plainAction, { borderColor: colors.textMuted }] : null,
                { backgroundColor: pressed ? colors.border : plain ? 'transparent' : colors.surfaceMuted },
              ]}>
              <Txt variant={plain ? 'smallStrong' : 'caption'} tone="default" style={plain ? null : styles.actionText}>{moveText ?? '모두 오늘로'}</Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Generous vertical touch targets (44dp+) on the compact 40dp card header line without horizontal overlap. */
const LABEL_HIT = { top: 10, bottom: 10, left: 8, right: 8 };
const PILL_HIT = { top: 8, bottom: 8, left: 4, right: 4 };

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 44, paddingHorizontal: space.lg },
  label: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
  // The header line of its card: shorter than a row, its buttons reaching 44dp+ with their hit slop.
  cardRow: { minHeight: 40 },
  // On the canvas (no card around it): inset like the list below it, so their hairlines line up.
  openRow: { marginHorizontal: space.lg, paddingHorizontal: 0 },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, flexShrink: 1 },
  actionPill: { flexShrink: 1, minHeight: 32, paddingHorizontal: 9, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  plainAction: { minHeight: 36, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.md },
  actionText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
});
