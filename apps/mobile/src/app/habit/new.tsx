import { useLocalSearchParams } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Chip, Divider, Header, Icon, IconButton, safeBack, Screen, Segmented, Sheet, Txt } from '@/components/ui';
import { useHabitActions, useHabits } from '@/data/habits';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { type HabitLook, HabitLookPicker, QuoteField } from '@/features/habits/HabitLookPicker';
import { type HabitMeta, type HabitTimeOfDay, setHabitMeta } from '@/features/habits/habitMeta';
import { isHabitColor } from '@/features/habits/palette';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { HabitDaysPicker, HabitWeekdaysPicker, StartCondition } from '@/features/habits/StartCondition';
import { KEY_PRIORITY, matchesCombo, useKeyboard, useKeyHandler, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { HabitReminderTimeChips, saveHabitReminder } from '@/features/reminders/ReminderChips';
import { RoutineRunSetup } from '@/features/routineRun/RoutineRunSetup';
import { deviceTimeZone } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { HabitCadence, Priority } from '@/lib/shared';
import { CARD_INSET, radius, space, type, useTheme } from '@/theme';

const ideas = ['물 2L 마시기', '30분 걷기', '독서 20쪽', '스트레칭', '일기 쓰기'];

/** What the gallery passes in when a preset is tapped; every field is optional and checked before use. */
type Prefill = { name?: string; emoji?: string; color?: string; quote?: string; cadence?: string; target?: string; timeOfDay?: string };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const isTimeOfDay = (value: string | undefined): value is HabitTimeOfDay =>
  value === 'morning' || value === 'afternoon' || value === 'evening' || value === 'anytime';

export default function NewHabit() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useScreenFocused();
  useScreenContext('habit-new', isFocused);
  const { blurActiveInput } = useKeyboard();
  const actions = useHabitActions();
  const params = useLocalSearchParams<Prefill>();
  const initialCadence: HabitCadence = one(params.cadence) === 'weekly' ? 'weekly' : 'daily';
  const initialTarget = Math.max(1, Math.min(initialCadence === 'weekly' ? 7 : 20, Math.floor(Number(one(params.target)) || 1)));
  const [name, setName] = useState(() => one(params.name)?.slice(0, 120) ?? '');
  const [cadence, setCadence] = useState<HabitCadence>(initialCadence);
  const [target, setTarget] = useState(initialTarget);
  const [timeOfDay, setTimeOfDay] = useState<HabitTimeOfDay>(() => {
    const paramTime = one(params.timeOfDay);
    return isTimeOfDay(paramTime) ? paramTime : 'anytime';
  });
  const [after, setAfter] = useState<string>();
  const [days, setDays] = useState<HabitMeta['days']>();
  const [priority, setPriority] = useState<Priority>(4);
  const [weekdays, setWeekdays] = useState<number[]>();
  const [run, setRun] = useState<Pick<HabitMeta, 'app' | 'appLabel' | 'minutes' | 'pomodoro'>>({});
  const [look, setLook] = useState<HabitLook>(() => {
    const color = one(params.color);
    return { emoji: one(params.emoji) || undefined, color: isHabitColor(color) ? color : undefined };
  });
  const [quote, setQuote] = useState(() => one(params.quote)?.slice(0, 40) ?? '');
  // Saved beside the habit once it exists, like 습관 상세's 알림.
  const [reminder, setReminder] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [sameName, setSameName] = useState(false);
  const nameInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const saved = useRef(false);
  const { data: habits } = useHabits();
  const fromGallery = !!one(params.name);
  const max = cadence === 'weekly' ? 7 : 20;
  const ready = name.trim().length > 0;

  const save = (sameNameOk = false) => {
    // One habit per save: a second tap (or Enter) while the screen closes must not make a second habit.
    if (!ready || saved.current) return;
    const trimmed = name.trim();
    if (!sameNameOk && (habits ?? []).some((habit) => !habit.archived_at && habit.name.trim() === trimmed)) {
      setSameName(true);
      return;
    }
    saved.current = true;
    const id = actions.create({ name: name.trim(), cadence, target_count: Math.min(target, max), timezone: deviceTimeZone() });
    const meta = {
      priority: priority === 4 ? undefined : priority,
      after, days, weekdays, app: run.app, appLabel: run.appLabel, minutes: run.minutes, pomodoro: run.pomodoro, timeOfDay: timeOfDay !== 'anytime' ? timeOfDay : undefined, emoji: look.emoji, color: look.color, quote: quote.trim() || undefined,
    };
    if (Object.values(meta).some(Boolean)) setHabitMeta(id, meta);
    if (reminder) saveHabitReminder(id, reminder);
    haptic.success();
    safeBack();
  };

  useKeyHandler(
    (event) => {
      if (event.modal) return false;
      if (matchesCombo(event, 'mod+enter')) {
        if (ready && !event.repeat) save();
        return true;
      }
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) {
          if (event.editing) blurActiveInput();
          else safeBack();
        }
        return true;
      }
      if (event.editing) return false;
      if (matchesCombo(event, '+') || matchesCombo(event, '=') || matchesCombo(event, 'arrowright')) {
        const next = Math.min(max, target + 1);
        if (next !== target) {
          haptic.tap();
          setTarget(next);
        }
        return true;
      }
      if (matchesCombo(event, '-') || matchesCombo(event, 'arrowleft')) {
        const next = Math.max(1, target - 1);
        if (next !== target) {
          haptic.tap();
          setTarget(next);
        }
        return true;
      }
      if (matchesCombo(event, 'tab') || matchesCombo(event, 'shift+tab')) {
        if (!event.repeat) {
          const nextCadence: HabitCadence = cadence === 'daily' ? 'weekly' : 'daily';
          haptic.tap();
          setCadence(nextCadence);
          setTarget((current) => Math.min(current, nextCadence === 'weekly' ? 7 : 20));
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused && !picking && !sameName },
  );

  return (
    <Screen>
      <Header title="새 습관" right={<IconButton name="x" label="닫기" onPress={safeBack} color={colors.textMuted} />} />
      <ScreenKeyboardAvoid>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: CARD_INSET, paddingTop: space.xs, paddingBottom: space.xl, gap: space.md }}
          keyboardShouldPersistTaps="handled">
          <Card style={{ gap: space.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <Pressable
                accessibilityRole="button" accessibilityLabel="아이콘 고르기" hitSlop={4} onPress={() => setPicking(true)}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
                <HabitAvatar name={name || '습관'} emoji={look.emoji} size={52} />
                <View style={[styles.avatarBadge, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <Icon name="edit-2" size={10} color={colors.textMuted} />
                </View>
              </Pressable>
              <TextInput
                ref={nameInputRef}
                value={name} onChangeText={setName} placeholder="습관 이름" placeholderTextColor={colors.textFaint} autoFocus={!fromGallery} maxLength={120}
                returnKeyType="done" blurOnSubmit onSubmitEditing={() => nameInputRef.current?.blur()} accessibilityLabel="습관 이름"
                style={[type.body, styles.nameInput, { borderColor: colors.border, backgroundColor: colors.background, color: colors.text }]} />
            </View>
            {fromGallery ? null : (
              <View style={styles.chipRow}>
                {ideas.map((idea) => (
                  <Chip key={idea} label={idea} onPress={() => setName(idea)} />
                ))}
              </View>
            )}
            <Divider />
            <PriorityPicker value={priority} onChange={setPriority} />
            <View style={{ gap: space.sm }}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">주기</Txt>
              <Segmented
                value={cadence} onChange={(value) => {
                  setCadence(value);
                  setTarget((current) => Math.min(current, value === 'weekly' ? 7 : 20));
                }}
                options={[{ value: 'daily', label: '매일' }, { value: 'weekly', label: '매주' }]} />
            </View>
            <View style={styles.targetRow}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ flex: 1 }}>목표</Txt>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                <IconButton name="minus" label="목표 줄이기" onPress={() => setTarget(Math.max(1, target - 1))} style={{ backgroundColor: colors.surfaceMuted }} />
                <Txt variant="heading" tabular style={{ minWidth: 52, textAlign: 'center' }} accessibilityLiveRegion="polite">
                  {target}회
                </Txt>
                <IconButton name="plus" label="목표 늘리기" onPress={() => setTarget(Math.min(max, target + 1))} style={{ backgroundColor: colors.surfaceMuted }} />
              </View>
            </View>
          </Card>

          <Card style={{ gap: space.md }}>
            <HabitDaysPicker value={days} onChange={setDays} />
            <Divider />
            <HabitWeekdaysPicker
              value={weekdays}
              days={days}
              cadence={cadence}
              target={target}
              onChange={setWeekdays}
            />
            <Divider />
            <StartCondition time={timeOfDay} after={after} days={days} onChange={(time, parent) => {
              setTimeOfDay(time);
              setAfter(parent);
            }} />
            {Platform.OS === 'android' ? (
              <>
                <Divider />
                <View style={{ gap: space.sm }}>
                  <Txt variant="eyebrow" tone="muted" accessibilityRole="header">알림</Txt>
                  <HabitReminderTimeChips value={reminder} onChange={setReminder} />
                </View>
              </>
            ) : null}
          </Card>

          <Card style={{ gap: space.md }}>
            <RoutineRunSetup value={run} onChange={setRun} habitName={name} />
            <Divider />
            <View style={{ gap: space.sm }}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">응원 문구</Txt>
              <QuoteField value={quote} onChange={setQuote} />
            </View>
          </Card>
        </ScrollView>

        <View
          style={[
            styles.footer,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
              paddingBottom: Math.max(insets.bottom, space.md),
            },
          ]}>
          <Button label="습관 만들기" onPress={() => save()} disabled={!ready} />
        </View>
      </ScreenKeyboardAvoid>

      <Sheet visible={sameName} onClose={() => setSameName(false)} title={`‘${name.trim()}’ 습관이 이미 있습니다`}>
        <View style={{ gap: space.sm }}>
          <Button label="하나 더 만들기" kind="secondary" onPress={() => {
            setSameName(false);
            save(true);
          }} />
          <Button label="취소" kind="ghost" onPress={() => setSameName(false)} />
        </View>
      </Sheet>

      <Sheet visible={picking} onClose={() => setPicking(false)} title="아이콘">
        <View style={{ gap: space.lg }}>
          <HabitLookPicker name={name} look={look} onChange={setLook} />
          <Button label="완료" kind="secondary" onPress={() => setPicking(false)} />
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatarBadge: {
    position: 'absolute', right: -2, bottom: -2, width: 20, height: 20, borderRadius: 10,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
  nameInput: {
    flex: 1, minHeight: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.lg,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  targetRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  footer: {
    paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth,
  },
});
