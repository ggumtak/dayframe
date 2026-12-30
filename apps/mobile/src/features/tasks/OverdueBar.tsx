import { type ReactNode, useState } from 'react';
import { Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, useMotion, useTheme } from '@/theme';

import { overdueDeleteCopy } from './overdueDeleteCopy';
import { heldPress } from './taskRemoval';

/**
 * 지난 일 above a day's list (할 일, 예정, the timetable). Two things look like buttons, the two that act on everything at
 * once: 모두 오늘로 and 모두 삭제, equal halves of one line. The two that open a sheet, 여러 날로 and 선택 삭제, are plain words on
 * the title's line. Without the deletes (multi-select) the halves are 모두 오늘로 and 여러 날로; `slim` (the timetable) is
 * the title's line alone.
 */
export function OverdueBar({
  count, moveCount = count, onSpread, onMoveToday, onDeleteAll, onPickDelete, spreadLabel = '여러 날로 나누기', moveTodayLabel = '모두 오늘로 옮기기',
  open, onToggle, plain = false, slim = false,
}: {
  /** 할 일: the title in the smaller of the screen's own two text sizes. */
  plain?: boolean;
  slim?: boolean;
  count: number;
  /** How many 모두 오늘로 takes, where that is not what the title counts (appointments in a card of their own). */
  moveCount?: number;
  onSpread: () => void;
  /** The caller owns the haptic and the toast: moving is a success, not a tap. */
  onMoveToday: () => void;
  /** Shown together: 모두 삭제 acts at once, 선택 삭제 opens 지난 할 일 삭제. */
  onDeleteAll?: () => void;
  onPickDelete?: () => void;
  spreadLabel?: string;
  moveTodayLabel?: string;
  open?: boolean;
  /** Folds the overdue rows below. */
  onToggle?: () => void;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const turn = useDerivedValue(() => withTiming(open ? 1 : 0, { duration: reduced ? 0 : 180 }));
  const arrow = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 180}deg` }] }));
  const title = <Txt variant={plain ? 'smallStrong' : 'section'} tone="danger" tabular accessibilityRole="header">지난 일 {count}</Txt>;
  const moveText = moveCount === count ? '모두 오늘로' : `${moveCount}개 모두 오늘로`;
  const spread = () => {
    haptic.tap();
    onSpread();
  };
  const deletes = !!onDeleteAll && !!onPickDelete;

  return (
    <View style={[styles.bar, slim && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
      <View style={styles.line}>
        {onToggle ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel={`지난 할 일 ${count}개 ${open ? '접기' : '펼치기'}`}
            accessibilityState={{ expanded: !!open }}
            onPress={() => {
              haptic.tap();
              onToggle();
            }}
            style={({ pressed }) => [styles.title, { opacity: pressed ? 0.6 : 1 }]}>
            {title}
            <Animated.View style={arrow}><Icon name="chevron-down" size={16} color={colors.textFaint} /></Animated.View>
          </Pressable>
        ) : <View style={styles.title}>{title}</View>}
        {slim || deletes ? (
          <View style={styles.words}>
            {slim ? <Word label={moveText} accessibilityLabel={moveTodayLabel} onPress={onMoveToday} /> : null}
            <Word label="여러 날로" accessibilityLabel={spreadLabel} onPress={spread} />
            {deletes ? (
              <Word label={overdueDeleteCopy.pick} accessibilityLabel={overdueDeleteCopy.pickLabel}
                onPress={() => {
                  haptic.tap();
                  onPickDelete();
                }} />
            ) : null}
          </View>
        ) : null}
      </View>
      {slim ? null : (
        <Halves style={styles.halves}>
          <Half label={moveText} beside={deletes ? overdueDeleteCopy.all : '여러 날로'} accessibilityLabel={moveTodayLabel} onPress={onMoveToday} />
          {deletes ? <DeleteAll beside={moveText} count={count} onDeleteAll={onDeleteAll} />
            : <Half label="여러 날로" beside={moveText} accessibilityLabel={spreadLabel} onPress={spread} />}
        </Halves>
      )}
    </View>
  );
}

/** 선택 삭제 and 모두 삭제 as a pair of their own, where moving has its buttons elsewhere (여러 날로 나누기). */
export function OverdueDeleteActions({ count, onDeleteAll, onPick, style }: {
  count: number;
  onDeleteAll: () => void;
  onPick: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Halves style={style}>
      <Half label={overdueDeleteCopy.pick} beside={overdueDeleteCopy.all} accessibilityLabel={overdueDeleteCopy.pickLabel}
        onPress={() => {
          haptic.tap();
          onPick();
        }} />
      <DeleteAll beside={overdueDeleteCopy.pick} count={count} onDeleteAll={onDeleteAll} />
    </Halves>
  );
}

/** Two equal halves of a line, or one under the other where large text leaves a label no room. */
function Halves({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.pair, style]}>{children}</View>;
}

/** The other half's label, without height: both halves are as wide as the longer of the two, so they stay equal and wrap together. */
function Beside({ label }: { label: string }) {
  return <View style={styles.beside}><Txt variant="bodyStrong" tabular>{label}</Txt></View>;
}

function Half({ label, beside, accessibilityLabel, onPress }: {
  label: string; beside: string; accessibilityLabel: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress}
      style={({ pressed }) => [styles.half, { backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
      <Txt variant="bodyStrong" tabular style={styles.center}>{label}</Txt>
      <Beside label={beside} />
    </Pressable>
  );
}

/** The right half, under the thumb. It takes the rows that were there when the finger went down. */
function DeleteAll({ beside, count, onDeleteAll }: { beside: string; count: number; onDeleteAll: () => void }) {
  const { colors } = useTheme();
  const [held] = useState(heldPress);
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={overdueDeleteCopy.allLabel(count)}
      {...held(onDeleteAll)}
      style={({ pressed }) => [styles.half, { backgroundColor: pressed ? colors.dangerSoft : colors.surfaceMuted }]}>
      <Txt variant="bodyStrong" tone="danger" style={styles.center}>{overdueDeleteCopy.all}</Txt>
      <Beside label={beside} />
    </Pressable>
  );
}

function Word({ label, accessibilityLabel, onPress }: { label: string; accessibilityLabel: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress}
      style={({ pressed }) => [styles.word, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}>
      <Txt variant="smallStrong" tone="muted" tabular>{label}</Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: space.lg },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  title: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginRight: 'auto', paddingRight: space.sm },
  // The last word ends where the button below it ends.
  words: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', marginLeft: 'auto', marginRight: -space.sm },
  word: { minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.md, justifyContent: 'center' },
  // Above 모두 삭제 a gap that answers nothing, for the finger that slips off a word.
  halves: { marginTop: space.sm, marginBottom: space.md },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  beside: { height: 0, overflow: 'hidden', opacity: 0 },
  half: {
    flexGrow: 1, minHeight: 52, paddingHorizontal: space.xs, paddingVertical: space.sm, borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center',
  },
  center: { textAlign: 'center' },
});
