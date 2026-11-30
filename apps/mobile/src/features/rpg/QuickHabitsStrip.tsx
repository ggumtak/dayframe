// Habitica-style instant +/- Quick Habits strip for rapid micro-dopamine habits alongside Dayframe's daily habits.
import { memo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, type TextStyle, TextInput, View } from 'react-native';

import { Button, Chip, Icon, Sheet, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, type, useTheme } from '@/theme';

import { rpgAddQuickHabit, rpgRemoveQuickHabit, triggerQuickHabitMinus, triggerQuickHabitPlus, useRpgState } from './store';

const EMOJI_CHOICES = ['💧', '🧘', '📖', '🏃', '🧠', '🥗', '📱', '🍔', '☕', '⚡'] as const;

export const QuickHabitsStrip = memo(function QuickHabitsStrip() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [emoji, setEmoji] = useState<string>('💧');
  const [mode, setMode] = useState<'plus' | 'minus' | 'both'>('plus');

  const valueTone = (value: number) => {
    if (value < 0) return colors.hp;
    if (value >= 5) return colors.mp;
    if (value >= 2) return colors.success;
    return colors.xp;
  };

  const handleSave = () => {
    if (!title.trim()) return;
    rpgAddQuickHabit({
      title: title.trim(),
      emoji,
      positive: mode === 'plus' || mode === 'both',
      negative: mode === 'minus' || mode === 'both',
    });
    setTitle('');
    setAdding(false);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Txt variant="eyebrow" tone="muted" accessibilityRole="header">즉시 습관 ±</Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="즉시 습관 추가"
          hitSlop={8}
          onPress={() => {
            haptic.tap();
            setAdding(true);
          }}
          style={({ pressed }) => [styles.addChip, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.7 : 1 }]}>
          <Icon name="plus" size={12} color={colors.accentText} />
          <Txt variant="caption" tone="accent" style={{ fontWeight: '700' }}>추가</Txt>
        </Pressable>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {rpg.quickHabits.map((h) => {
          const stripColor = valueTone(h.value);
          return (
            <View
              key={h.id}
              style={[styles.pillCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <View style={[styles.valueStrip, { backgroundColor: stripColor }]} />
              {h.positive ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${h.title} 긍정 기록`}
                  onPress={() => triggerQuickHabitPlus(h.id)}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { backgroundColor: colors.successSoft, opacity: pressed ? 0.72 : 1 },
                  ]}>
                  <Icon name="plus" size={15} color={colors.success} />
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={h.title}
                onPress={() => {
                  if (h.positive) triggerQuickHabitPlus(h.id);
                  else if (h.negative) triggerQuickHabitMinus(h.id);
                }}
                onLongPress={() => {
                  haptic.medium();
                  rpgRemoveQuickHabit(h.id);
                }}
                delayLongPress={500}
                style={styles.center}>
                <Text style={[type.smallStrong as TextStyle, { color: colors.text }]} numberOfLines={1}>
                  {h.emoji} {h.title}
                </Text>
                <Txt variant="caption" tone="faint" tabular>
                  {h.positive ? `+${h.upCount}` : ''}{h.positive && h.negative ? ' · ' : ''}{h.negative ? `-${h.downCount}` : ''}
                </Txt>
              </Pressable>

              {h.negative ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${h.title} 부정 기록`}
                  onPress={() => triggerQuickHabitMinus(h.id)}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    { backgroundColor: colors.hpSoft, opacity: pressed ? 0.72 : 1 },
                  ]}>
                  <Icon name="minus" size={15} color={colors.hp} />
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      <Sheet visible={adding} onClose={() => setAdding(false)} title="즉시 습관 추가">
        <View style={{ gap: space.md }}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="예: 물 한 잔, 계단 이용, 쇼츠 참기"
            placeholderTextColor={colors.textFaint}
            autoFocus
            style={[
              type.body as TextStyle,
              styles.input,
              { backgroundColor: colors.surfaceMuted, color: colors.text, borderColor: colors.border },
            ]}
          />
          <View style={styles.emojiRow}>
            {EMOJI_CHOICES.map((e) => (
              <Pressable
                key={e}
                onPress={() => setEmoji(e)}
                style={[
                  styles.emojiBtn,
                  {
                    backgroundColor: emoji === e ? colors.accentSoft : colors.surfaceMuted,
                    borderColor: emoji === e ? colors.accent : 'transparent',
                  },
                ]}>
                <Text style={{ fontSize: 18 }}>{e}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.modeRow}>
            <Chip label="좋은 습관 (+)" selected={mode === 'plus'} onPress={() => setMode('plus')} />
            <Chip label="나쁜 습관 (-)" selected={mode === 'minus'} onPress={() => setMode('minus')} />
            <Chip label="둘 다 (±)" selected={mode === 'both'} onPress={() => setMode('both')} />
          </View>
          <Button label="추가하기" icon="plus" onPress={handleSave} disabled={!title.trim()} />
        </View>
      </Sheet>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    paddingTop: space.sm,
    paddingBottom: 2,
    gap: 6,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
  },
  addChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  row: {
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  pillCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    minHeight: 40,
  },
  valueStrip: {
    width: 4,
    alignSelf: 'stretch',
  },
  actionBtn: {
    width: 32,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    maxWidth: 160,
  },
  input: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  emojiRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
  },
  emojiBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeRow: {
    flexDirection: 'row',
    gap: space.xs,
    flexWrap: 'wrap',
  },
});
