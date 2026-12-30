import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Chip, Divider, Header, Icon, IconButton, safeBack, Screen, SectionCard, Sheet } from '@/components/ui';
import { useHabitActions, useHabits } from '@/data/habits';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { GoalFields, HabitSettingFolds, SettingFold, SettingLine, useHabitSettingWords } from '@/features/habits/HabitForm';
import { type HabitLook, HabitLookPicker, QuoteField } from '@/features/habits/HabitLookPicker';
import { type HabitMeta, type HabitTimeOfDay, setHabitMeta } from '@/features/habits/habitMeta';
import { isHabitColor } from '@/features/habits/palette';
import { KEY_PRIORITY, matchesCombo, useKeyboard, useKeyHandler, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { saveHabitReminder, timeLabel } from '@/features/reminders/ReminderChips';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { priorityLabel } from '@/features/tasks/priority';
import { deviceTimeZone } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { HabitCadence } from '@/lib/shared';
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
  const { timeFormat } = usePersonalPrefs();
  const actions = useHabitActions();
  const params = useLocalSearchParams<Prefill>();
  const initialCadence: HabitCadence = one(params.cadence) === 'weekly' ? 'weekly' : 'daily';
  const initialTarget = Math.max(1, Math.min(initialCadence === 'weekly' ? 7 : 20, Math.floor(Number(one(params.target)) || 1)));
  const [name, setName] = useState(() => one(params.name)?.slice(0, 120) ?? '');
  const [cadence, setCadence] = useState<HabitCadence>(initialCadence);
  const [target, setTarget] = useState(initialTarget);
  const [meta, setMeta] = useState<HabitMeta>(() => {
    const paramTime = one(params.timeOfDay);
    return { timeOfDay: isTimeOfDay(paramTime) ? paramTime : undefined };
  });
  const change = (patch: Partial<HabitMeta>) => setMeta((current) => ({ ...current, ...patch }));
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
  const extrasOpened = useRef(false);
  const { data: habits } = useHabits();
  const fromGallery = !!one(params.name);
  const max = cadence === 'weekly' ? 7 : 20;
  const ready = name.trim().length > 0;
  const words = useHabitSettingWords(meta);
  const extras = [
    words.days, words.time, reminder ? timeLabel(reminder, timeFormat) : '', words.runs, meta.priority && meta.priority !== 4 ? `우선순위 ${priorityLabel(meta.priority)}` : '',
  ].filter(Boolean).join(' · ');

  const openGallery = () => {
    // Nothing chosen yet: the gallery takes this page's place. Otherwise what was typed waits under it.
    // 추가 설정 can hold something half typed that this page does not see, such as a reminder's time.
    const touched = extrasOpened.current || !!(name.trim() || quote.trim() || reminder || look.emoji || look.color || Object.values(meta).some(Boolean))
      || cadence !== initialCadence || target !== initialTarget;
    if (touched) router.push('/routines');
    else router.replace('/routines');
  };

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
    const chosen: HabitMeta = {
      ...meta, priority: meta.priority === 4 ? undefined : meta.priority, timeOfDay: meta.timeOfDay === 'anytime' ? undefined : meta.timeOfDay,
      emoji: look.emoji, color: look.color, quote: quote.trim() || undefined,
    };
    if (Object.values(chosen).some(Boolean)) setHabitMeta(id, chosen);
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
            <GoalFields
              cadence={cadence} target={target} max={max} onTarget={setTarget}
              onCadence={(value) => {
                setCadence(value);
                setTarget((current) => Math.min(current, value === 'weekly' ? 7 : 20));
              }} />
          </Card>

          <SectionCard flush>
            {fromGallery ? null : (
              <>
                <SettingFold title="이름 예시" first>
                  <View style={styles.chipRow}>
                    {ideas.map((idea) => <Chip key={idea} label={idea} onPress={() => setName(idea)} />)}
                  </View>
                </SettingFold>
                <Divider inset={space.lg} />
                <SettingLine title="추천 습관" value="목표 · 시간 포함" onPress={openGallery} />
              </>
            )}
            <SettingFold title="추가 설정" value={extras} first={fromGallery} flush onOpen={() => { extrasOpened.current = true; }}>
              <HabitSettingFolds
                name={name} meta={meta} cadence={cadence} target={target} reminder={reminder}
                onChange={change} onReminder={setReminder} />
              <SettingFold title="응원 문구" value={quote.trim() || '없음'}>
                <QuoteField value={quote} onChange={setQuote} />
              </SettingFold>
            </SettingFold>
          </SectionCard>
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

      <Sheet visible={sameName} onClose={() => setSameName(false)} title={`‘${name.trim()}’ 습관이 이미 있어요.`}>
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
    flex: 1, minWidth: 0, minHeight: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.lg,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  footer: {
    paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth,
  },
});
