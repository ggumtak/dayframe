import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { Icon, Txt } from '@/components/ui';
import { dayProgress } from '@/features/tasks/todayList';
import { formatDurationMinutes } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

import { type TodayView, VIEW_LABELS } from './TodayMenu';

const CIRCUMFERENCE = 2 * Math.PI * 18;

/** A whole-day total stays stable while filtering time slots. The matrix has its own multi-day scope. */
export function DayOverview({ view, views, onView, dayLabel, remaining, done, estimatedMinutes, previews, onOverview, narrow, overdue }: {
  view: TodayView;
  views: readonly TodayView[];
  onView: (view: TodayView) => void;
  dayLabel: string;
  remaining: number;
  done: number;
  estimatedMinutes: number;
  previews: number;
  onOverview?: () => void;
  /** Phones: one line, the views as icons at its end. */
  narrow?: boolean;
  /** 지난 일 beside the count. In the list it unfolds the rows; the timeline and matrix have none, so there it opens their planning. */
  overdue?: { count: number; onPress: () => void; opensSheet?: boolean };
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const compact = width / Math.max(1, fontScale) < 370;
  const small = width / Math.max(1, fontScale) < 345;
  const progress = dayProgress(remaining, done);
  const percent = progress === 1 ? 100 : Math.min(99, Math.round((progress ?? 0) * 100));
  const title = remaining ? `${remaining}개 남음` : done ? '모두 완료' : previews ? `반복 예정 ${previews}개` : '할 일 없음';
  const visibleTitle = small && remaining ? '남음 ' + remaining : title;
  const estimate = estimatedMinutes > 0 ? ' · 예상 ' + formatDurationMinutes(estimatedMinutes) : '';
  const detail = progress === null ? dayLabel : `${done}개 완료` + estimate;
  const summaryLabel = progress === null ? `${dayLabel}, ${title}` : `${dayLabel} 진행, ${title}, ${detail}`;
  const summaryValue = progress === null ? undefined : { min: 0, max: 100, now: percent };
  if (narrow) {
    return (
      <View style={styles.compactRow}>
        {view === 'matrix' ? <View style={styles.compactSummary} /> : (
          <Pressable accessible accessibilityRole={onOverview ? 'button' : 'text'} disabled={!onOverview}
            onPress={onOverview} accessibilityHint={onOverview ? '하루 한눈에 열기' : undefined}
            accessibilityLabel={summaryLabel} accessibilityValue={summaryValue}
            style={({ pressed }) => [styles.compactSummary, pressed && styles.pressed]}>
            <Txt variant="smallStrong" numberOfLines={1} adjustsFontSizeToFit tabular style={styles.compactText}>
              {progress === null ? title : `${done}/${remaining + done}${small && overdue ? '' : ' 완료'}`}
            </Txt>
            {onOverview && !small ? <Icon name="chevron-down" size={14} color={colors.textMuted} /> : null}
            {progress !== null && !small ? (
              <View accessible={false} importantForAccessibility="no"
                style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                <View style={[styles.progressFill, { width: `${progress * 100}%`, backgroundColor: colors.accent }]} />
              </View>
            ) : null}
          </Pressable>
        )}
        {overdue ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`기한 지난 할 일 ${overdue.count}개 ${overdue.opensSheet ? '정리' : '펼치기'}`}
            aria-expanded={overdue.opensSheet ? undefined : false} onPress={() => { haptic.tap(); overdue.onPress(); }}
            style={({ pressed }) => [styles.viewPicker, styles.past, pressed && styles.pressed]}>
            <Txt variant="smallStrong" numberOfLines={1} adjustsFontSizeToFit tone="danger" tabular style={styles.compactText}>
              지난 일 {overdue.count}
            </Txt>
            {small ? null : <Icon name={overdue.opensSheet ? 'chevron-right' : 'chevron-down'} size={14} color={colors.textMuted} />}
          </Pressable>
        ) : null}
        <View accessibilityRole="tablist" accessibilityLabel="할 일 보기" style={styles.compactViews}>
          {views.map((key) => {
            const active = key === view;
            return (
              <Pressable key={key} accessibilityRole="tab" accessibilityLabel={VIEW_LABELS[key].label + ' 보기'} aria-selected={active}
                onPress={() => {
                  if (active) return;
                  haptic.tap();
                  onView(key);
                }}
                style={({ pressed }) => [styles.compactView, pressed && styles.pressed]}>
                <View style={[styles.compactIcon, active && { backgroundColor: colors.accentSoft }]}>
                  <Icon name={VIEW_LABELS[key].icon} size={17} color={active ? colors.accentText : colors.textMuted} />
                </View>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.row}>
      {view === 'matrix' ? (
        <Txt variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>매트릭스</Txt>
      ) : (
        <Pressable accessible accessibilityRole={onOverview ? 'button' : 'text'} disabled={!onOverview}
          onPress={onOverview} accessibilityHint={onOverview ? '하루 한눈에 열기' : undefined}
          accessibilityLabel={summaryLabel} accessibilityValue={summaryValue}
          style={({ pressed }) => [styles.summary, small && { gap: 3 }, pressed && { opacity: 0.65 }]}>
          <View style={[styles.ring, small && { transform: [{ scale: 0.9 }] }]}>
            {progress === null ? <Icon name="calendar" size={23} color={colors.textMuted} /> : (
              <>
                <Svg width={40} height={40} style={StyleSheet.absoluteFill}>
                  <Circle cx={20} cy={20} r={18} fill="none" stroke={colors.border} strokeWidth={4} />
                  {progress > 0 ? (
                    <Circle cx={20} cy={20} r={18} fill="none" stroke={colors.accent} strokeWidth={4}
                      strokeDasharray={`${CIRCUMFERENCE * progress} ${CIRCUMFERENCE}`} strokeLinecap="round"
                      transform="rotate(-90 20 20)" />
                  ) : null}
                </Svg>
                {progress === 1 ? <Icon name="check" size={21} color={colors.accentText} /> : (
                  <Txt variant="caption" maxFontSizeMultiplier={1.1} tabular style={styles.percent}>{percent}%</Txt>
                )}
              </>
            )}
          </View>
          <View style={styles.totals}>
            <View style={styles.title}>
              <Txt variant={small ? 'section' : 'bodyStrong'} numberOfLines={small ? 2 : 1} adjustsFontSizeToFit tabular style={{ flexShrink: 1 }} maxFontSizeMultiplier={small ? 1.15 : 1.4}>
                {progress !== null && dayLabel.length <= 2 && !compact ? dayLabel + ' ' : ''}{visibleTitle}
              </Txt>
              {onOverview ? <Icon name="chevron-down" color={colors.textMuted} size={15} /> : null}
            </View>
            <Txt variant="meta" tone="muted" numberOfLines={1} tabular>
              {compact && progress !== null ? (small ? `완료 ${done}` : `${dayLabel} ${done}개 완료`) : detail}
            </Txt>
          </View>
        </Pressable>
      )}
      <View accessibilityRole="tablist" accessibilityLabel="할 일 보기" style={styles.views}>
        {views.map((key) => {
          const active = key === view;
          const { icon, label } = VIEW_LABELS[key];
          return (
            <Pressable key={key} accessibilityRole="tab" accessibilityLabel={label + ' 보기'}
              aria-selected={active}
              onPress={() => {
                if (active) return;
                haptic.tap();
                onView(key);
              }}
              style={({ pressed }) => [styles.view, { width: compact ? 52 : 56 },
                active && { backgroundColor: colors.accentSoft }, pressed && { opacity: 0.65 }]}>
              <Icon name={icon} size={17} color={active ? colors.accentText : colors.textMuted} />
              <Txt variant="caption" tone={active ? 'accent' : 'muted'} numberOfLines={1}
                maxFontSizeMultiplier={1.15} adjustsFontSizeToFit style={[styles.viewLabel, active && styles.active]}>{label}</Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingLeft: space.lg,
    paddingRight: CARD_INSET, paddingVertical: space.sm,
  },
  compactRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  compactSummary: { minHeight: 44, minWidth: 0, flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5 },
  compactText: { flexShrink: 1 },
  past: { maxWidth: '33%' },
  // Give the count first claim on space when the text is large.
  progressTrack: { flex: 1, maxWidth: 48, height: 3, marginLeft: 3, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 3, borderRadius: 2 },
  compactViews: { flexDirection: 'row' },
  compactView: { width: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  compactIcon: { width: 36, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  viewPicker: { flexDirection: 'row', alignItems: 'center', minHeight: 44, maxWidth: '50%', paddingHorizontal: 4, gap: 5 },
  pressed: { opacity: 0.65 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  summary: { minHeight: 46, flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 0 },
  ring: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  percent: { fontWeight: '700', letterSpacing: -0.4 },
  totals: { flex: 1, gap: 1 },
  views: { flexDirection: 'row', gap: 2 },
  view: { minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, gap: 3 },
  viewLabel: { letterSpacing: -0.35 },
  active: { fontWeight: '700' },
});
