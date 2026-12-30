import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { Icon } from '@/components/ui';
import type { Priority } from '@/lib/shared';
import { type Colors, priorityMarkStyle, priorityTone, radius, space, type, useTheme } from '@/theme';

import { PRIORITY_ORDER, priorityA11y, priorityLabel, priorityMark } from './priority';

/** The flag's colour for a priority: its own colour, or the quiet `textFaint` for 없음. */
function flagColor(colors: Colors, priority: Priority): string {
  return priority < 4 ? priorityTone(colors, priority).mark : colors.textFaint;
}

/**
 * The one priority picker (DESIGN.md "우선순위 4색"): a flag in the priority's colour and 높음 · 중간 · 낮음 · 없음, always in
 * that order, so task detail, quick add, the batch bar, the task menu, triage, the timeline sheet and AI 정리 can never
 * drift apart. The colours mark meaning; the picker never draws a filled button.
 *
 * - `row`: four equal options side by side (menus, quick add, sheets with other controls).
 * - `list`: one full-width row per option with the `!!!` mark and a check on the current one (a sheet of its own).
 *
 * `value` null means nothing is current (a batch of tasks with mixed priorities). `onChange` gives its own haptic.
 */
export function PriorityPicker({ value, onChange, layout = 'row' }: {
  value: Priority | null; onChange: (priority: Priority) => void; layout?: 'row' | 'list';
}) {
  const { colors } = useTheme();

  if (layout === 'list') {
    return (
      <View accessibilityRole="radiogroup">
        {PRIORITY_ORDER.map((priority) => {
          const active = value === priority;
          const tone = priorityTone(colors, priority);
          return (
            <Pressable
              key={priority} accessibilityRole="radio" accessibilityLabel={priorityA11y(priority)}
              accessibilityState={{ selected: active, checked: active }}
              onPress={() => onChange(priority)}
              style={({ pressed }) => [
                styles.listRow,
                { backgroundColor: active && priority < 4 ? tone.soft : pressed ? colors.surfaceMuted : 'transparent' },
              ]}>
              <Icon name="flag" size={19} color={flagColor(colors, priority)} />
              <Text style={[type.body as TextStyle, { color: colors.text, flex: 1 }, active && styles.activeLabel]} numberOfLines={1}>
                {priorityLabel(priority)}
              </Text>
              {priority < 4 ? <Text style={[type.small as TextStyle, priorityMarkStyle, { color: tone.text }]}>{priorityMark(priority)}</Text> : null}
              <View style={styles.checkCell}>
                {active ? <Icon name="check" size={18} color={colors.accentText} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    );
  }

  return (
    <View style={styles.row} accessibilityRole="radiogroup">
      {PRIORITY_ORDER.map((priority) => {
        const active = value === priority;
        const tone = priorityTone(colors, priority);
        const border = active ? (priority < 4 ? tone.mark : colors.control) : colors.border;
        return (
          <Pressable
            key={priority} accessibilityRole="radio" accessibilityLabel={priorityA11y(priority)}
            accessibilityState={{ selected: active, checked: active }}
            hitSlop={{ top: 3, bottom: 3 }}
            onPress={() => onChange(priority)}
            style={({ pressed }) => [
              styles.option,
              {
                borderColor: border,
                backgroundColor: active ? (priority < 4 ? tone.soft : colors.surfaceMuted) : pressed ? colors.surfaceMuted : 'transparent',
              },
            ]}>
            <Icon name="flag" size={14} color={flagColor(colors, priority)} />
            <Text
              numberOfLines={1} maxFontSizeMultiplier={1.25}
              style={[type.smallStrong as TextStyle, { color: priority < 4 ? tone.text : colors.textMuted, flexShrink: 1 }, active && styles.activeLabel]}>
              {priorityLabel(priority)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6 },
  option: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3, minHeight: 38, paddingHorizontal: 1,
    borderRadius: radius.md, borderWidth: 1,
  },
  activeLabel: { fontWeight: '700' },
  listRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48, paddingHorizontal: space.sm, borderRadius: radius.md,
  },
  checkCell: { width: 18, alignItems: 'center' },
});
