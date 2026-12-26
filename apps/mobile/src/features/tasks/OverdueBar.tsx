import { useState } from 'react';
import { Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated';

import { Icon, Txt, useOnCard } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, useMotion, useTheme } from '@/theme';

import { heldPress } from './overdueDelete';
import { overdueDeleteCopy } from './overdueDeleteCopy';

/**
 * The one look for overdue tasks above a day's list (오늘, Timeline, Upcoming), usually the header line of its card: a 44 px row, "지난 일 N" in red
 * and nothing else coloured. With `onOpen` the whole row is one button with a chevron (오늘: it opens 하루 계획, which
 * offers 모두 오늘로 and spreading). Without it, the row keeps two neutral pill actions on the right with the deletes on
 * a line of their own, and with `open`/`onToggle` the label folds the overdue rows below it.
 */
export function OverdueBar({
  count, moveText, onOpen, openLabel, onSpread, onMoveToday, onDeleteAll, onPickDelete, spreadLabel = '여러 날에 나누어 배정하기', moveTodayLabel = '모두 오늘로 옮기기',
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
  /** Shown together: 모두 삭제 acts at once, 선택 삭제 opens 지난 할 일 삭제. */
  onDeleteAll?: () => void;
  onPickDelete?: () => void;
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
    <View style={[styles.bar, edge]}>
      <View style={[styles.line, onCard && styles.cardRow]}>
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
        {onMoveToday ? (
          <BarAction plain={plain} label={moveText ?? '모두 오늘로'} accessibilityLabel={moveText ?? moveTodayLabel} onPress={onMoveToday} />
        ) : null}
        {/* Last, so it is the one that wraps where the line is too short. */}
        {onSpread ? (
          <BarAction quiet plain={plain} label="일정 분산" accessibilityLabel={spreadLabel}
            onPress={() => {
              haptic.tap();
              onSpread();
            }} />
        ) : null}
      </View>
      {onDeleteAll && onPickDelete ? (
        <OverdueDeleteActions plain={plain} count={count} onDeleteAll={onDeleteAll} onPick={onPickDelete} style={styles.deletes} />
      ) : null}
    </View>
  );
}

/**
 * 선택 삭제 and, under the right thumb, 모두 삭제: the largest target of the bar, alone on its line when large text leaves no
 * room beside it. Its red is an outline, never a fill.
 */
export function OverdueDeleteActions({ plain = false, count, onDeleteAll, onPick, style }: {
  plain?: boolean; count: number;
  /** The caller owns the haptic and the toast, as for 모두 오늘로. */
  onDeleteAll: () => void;
  onPick: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  // `onDeleteAll` holds the list it was drawn with: the one the finger came down on counts, not one that grew meanwhile.
  const [press] = useState(() => heldPress<() => void>());
  return (
    <View style={[styles.deleteLine, style]}>
      <BarAction quiet plain={plain} label={overdueDeleteCopy.pick} accessibilityLabel={overdueDeleteCopy.pickLabel}
        onPress={() => {
          haptic.tap();
          onPick();
        }} />
      <Pressable
        accessibilityRole="button" accessibilityLabel={overdueDeleteCopy.allLabel(count)}
        onPressIn={() => press.down(onDeleteAll)} onPressOut={press.up} onPress={() => press.take(onDeleteAll)()}
        style={({ pressed }) => [styles.deleteAll, { borderColor: colors.danger, backgroundColor: pressed ? colors.dangerSoft : 'transparent' }]}>
        <Txt variant="bodyStrong" tone="danger" style={{ textAlign: 'center' }}>{overdueDeleteCopy.all}</Txt>
      </Pressable>
    </View>
  );
}

function BarAction({ plain, quiet, label, accessibilityLabel, onPress }: {
  plain: boolean; quiet?: boolean; label: string; accessibilityLabel: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel} hitSlop={PILL_HIT} onPress={onPress}
      style={({ pressed }) => [
        styles.actionPill,
        plain ? [styles.plainAction, { borderColor: colors.textMuted }] : null,
        { backgroundColor: pressed ? colors.border : plain ? 'transparent' : colors.surfaceMuted },
      ]}>
      <Txt variant={plain ? 'smallStrong' : 'caption'} tone={quiet && !plain ? 'muted' : 'default'} style={plain ? styles.plainText : styles.actionText}>{label}</Txt>
    </Pressable>
  );
}

/** Generous vertical touch targets (44dp+) on the compact 40dp card header line without horizontal overlap. */
const LABEL_HIT = { top: 10, bottom: 10, left: 8, right: 8 };
// Less below: 모두 삭제 must stay clear of 모두 오늘로 above it (16dp between them, 12 between their touch areas).
const PILL_HIT = { top: 10, bottom: 4, left: 4, right: 4 };

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 44, paddingHorizontal: space.lg },
  bar: { paddingHorizontal: space.lg },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 14, minHeight: 44 },
  label: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, marginRight: 'auto' },
  // The header line of its card: shorter than a row, its buttons reaching 44dp+ with their hit slop.
  cardRow: { minHeight: 40 },
  // On the canvas (no card around it): inset like the list below it, so their hairlines line up.
  openRow: { marginHorizontal: space.lg, paddingHorizontal: 0 },
  deletes: { marginTop: space.lg, marginBottom: space.sm },
  deleteLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, width: '100%', maxWidth: 480, alignSelf: 'flex-end' },
  // Two thirds of the line at least: with large text it takes a whole one, below 선택 삭제.
  deleteAll: {
    flexGrow: 1, minWidth: '67%', minHeight: 52, paddingHorizontal: space.lg, paddingVertical: space.md, borderWidth: 1, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  // A long 모두 오늘로 (with appointments) breaks its text rather than outgrow 모두 삭제.
  actionPill: { flexShrink: 1, maxWidth: '66%', minHeight: 34, paddingHorizontal: 9, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  plainAction: { minHeight: 36, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.md },
  plainText: { textAlign: 'center' },
  actionText: { textAlign: 'center', fontSize: 12, lineHeight: 16, fontWeight: '600' },
});
