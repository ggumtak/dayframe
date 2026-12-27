import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Button, Chip, Icon, Txt } from '@/components/ui';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { parseTimeInput, timeInputText } from '@/features/tasks/timeInput';
import { formatTime } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { radius, space, type, useTheme } from '@/theme';

import {
  alertPreview, allDayLeadDays, allDayLeadLabel, allDayLeads, DAY_MINUTES, joinLead, type LeadParts, leadLabel,
  reminderSummary, splitLead, timedLeads,
} from './lead';
import { requestReminderPermission } from './notify';
import { setHabitReminder, setTaskReminder, type TaskReminder, useReminderOverrides } from './overrides';
import { alertTime } from './plan';
import { useReminderSettings } from './settings';

export const REMINDERS_SUPPORTED = Platform.OS === 'android';

/**
 * This task's alert: the default from settings, a lead time, a custom days/hours/minutes lead, or none.
 * `dueAt` is the occurrence the preview line is worked out from; `onPicked` runs after a choice is saved.
 */
export function TaskReminderPicker({ taskId, allDay, dueAt, timezone, repeats = false, onPicked, onOpenSettings }: {
  taskId: string;
  allDay: boolean;
  dueAt: string | null;
  timezone: string;
  repeats?: boolean;
  onPicked?: () => void;
  onOpenSettings?: () => void;
}) {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const settings = useReminderSettings();
  const overrides = useReminderOverrides();
  const own = overrides.tasks[taskId];
  // The custom editor's values while it is open; nothing is saved until 적용.
  const [draft, setDraft] = useState<LeadParts | null>(null);
  // "Already past" is judged against when the choices opened, which is close enough for a sheet held open briefly.
  const [openedAt] = useState(() => Date.now());
  if (!REMINDERS_SUPPORTED) return null;

  const pick = (value: TaskReminder | null) => {
    haptic.tap();
    setTaskReminder(taskId, value);
    setDraft(null);
    onPicked?.();
  };
  const openSettings = () => {
    if (onOpenSettings) onOpenSettings();
    else onPicked?.();
    router.push('/settings/reminders');
  };
  const isPreset = (value: number) => typeof own === 'number' && (allDay ? allDayLeadDays(own) === allDayLeadDays(value) : own === value);
  const customValue = typeof own === 'number'
    ? (allDay
      ? (!allDayLeads.some((preset) => allDayLeadDays(preset) === allDayLeadDays(own)) ? allDayLeadDays(own) * DAY_MINUTES : null)
      : (!timedLeads.includes(own) ? own : null))
    : null;
  const fallback = reminderSummary(undefined, settings, allDay, timeFormat).label;
  const allDayBlocked = allDay && settings.allDayHour === null;

  // The preview follows what is on screen: the draft while editing, else the saved choice.
  const shown = draft ? (allDay ? draft.days * DAY_MINUTES : joinLead(draft)) : own;
  const at = !settings.enabled || shown === 'off' || !dueAt ? null
    : alertTime({ all_day: allDay, timezone }, dueAt, settings, shown);
  const preview = alertPreview(at, timezone, openedAt, repeats, timeFormat);

  return (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={'기본 (' + fallback + ')'} selected={own === undefined && !draft} onPress={() => pick(null)} />
        {allDayBlocked ? null : (allDay ? allDayLeads : timedLeads).map((value) => (
          <Chip
            key={value} label={allDay ? allDayLeadLabel(value, settings.allDayHour!, timeFormat) : leadLabel(value)}
            selected={!draft && isPreset(value)} onPress={() => pick(value)} />
        ))}
        {allDayBlocked ? null : (
          <Chip
            icon="sliders"
            label={customValue !== null && !draft
              ? (allDay ? allDayLeadLabel(customValue, settings.allDayHour!, timeFormat) : leadLabel(customValue))
              : '직접 지정'}
            selected={customValue !== null || !!draft}
            onPress={() => {
              haptic.tap();
              setDraft((open) => {
                if (open) return null;
                if (allDay) {
                  const seedDays = customValue !== null
                    ? allDayLeadDays(customValue)
                    : typeof own === 'number'
                      ? allDayLeadDays(own)
                      : 3;
                  return { days: seedDays, hours: 0, minutes: 0 };
                }
                return splitLead(customValue ?? (typeof own === 'number' ? own : settings.leadMinutes));
              });
            }} />
        )}
        <Chip icon="bell-off" label="꺼짐" selected={own === 'off' && !draft} onPress={() => pick('off')} />
      </View>

      {draft ? (
        <View style={[styles.editor, { backgroundColor: colors.surfaceMuted }]}>
          {allDay ? (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
                <LeadStepper
                  unit="일 전" value={draft.days} max={30} step={1}
                  onChange={(days) => setDraft({ days, hours: 0, minutes: 0 })} />
              </View>
              <Button
                label={draft.days === 0
                  ? '당일로 적용'
                  : allDayLeadLabel(draft.days * DAY_MINUTES, settings.allDayHour!, timeFormat) + '으로 적용'}
                onPress={() => pick(draft.days * DAY_MINUTES)}
                style={{ minHeight: 42 }} />
            </>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <LeadStepper
                  unit="일" value={draft.days} max={30} step={1}
                  onChange={(days) => setDraft({
                    days,
                    hours: days >= 30 ? 0 : draft.hours,
                    minutes: days >= 30 ? 0 : draft.minutes,
                  })} />
                <LeadStepper
                  unit="시간" value={draft.hours} max={draft.days >= 30 ? 0 : 23} step={1}
                  onChange={(hours) => setDraft({ ...draft, hours })} />
                <LeadStepper
                  unit="분" value={draft.minutes} max={draft.days >= 30 ? 0 : 59} step={5}
                  onChange={(minutes) => setDraft({ ...draft, minutes })} />
              </View>
              <Button
                label={joinLead(draft) === 0 ? '정시로 적용' : leadLabel(joinLead(draft)) + '으로 적용'}
                onPress={() => pick(joinLead(draft))}
                style={{ minHeight: 42 }} />
            </>
          )}
        </View>
      ) : null}

      {preview ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="bell" size={13} color={colors.textMuted} />
          <Txt variant="small" tone="muted" style={{ flex: 1 }}>{preview}</Txt>
        </View>
      ) : null}
      {!settings.enabled
        ? <SettingsLine text="알림 꺼짐" onOpenSettings={openSettings} />
        : settings.enabled && allDayBlocked
          ? <SettingsLine text="종일 할 일 알림 꺼짐" onOpenSettings={openSettings} />
          : null}
    </View>
  );
}

/** One short status line with an inline 설정 link (reminder settings live in 설정). */
function SettingsLine({ text, onOpenSettings }: { text: string; onOpenSettings: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <Txt variant="small" tone="muted">{text}</Txt>
      <Pressable accessibilityRole="link" accessibilityLabel="알림 설정 열기" hitSlop={8} onPress={onOpenSettings}>
        <Txt variant="smallStrong" tone="accent">설정</Txt>
      </Pressable>
    </View>
  );
}

/** One column of the custom lead: a unit with −, direct numeric input (`number-pad`), and +. */
function LeadStepper({ unit, value, max, step, onChange }: {
  unit: string; value: number; max: number; step: number; onChange: (value: number) => void;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const draftRef = useRef(String(value));
  const focusedRef = useRef(false);
  const latestRef = useRef({ max, value, onChange });

  useEffect(() => {
    latestRef.current = { max, value, onChange };
  });

  useEffect(() => () => {
    if (!focusedRef.current) return;
    focusedRef.current = false;
    const { max: hi, value: cur, onChange: emit } = latestRef.current;
    const digits = draftRef.current.replace(/[^0-9]/g, '');
    if (!digits) return;
    const next = Math.max(0, Math.min(hi, Math.round(Number(digits))));
    if (next !== cur) emit(next);
  }, []);

  const atMin = value <= 0;
  const atMax = value >= max;

  const commit = (raw: string) => {
    const digits = raw.replace(/[^0-9]/g, '');
    const next = digits ? Math.max(0, Math.min(max, Math.round(Number(digits)))) : value;
    draftRef.current = String(next);
    setDraft(String(next));
    if (next !== value) onChange(next);
  };

  const finishEdit = () => {
    if (!focusedRef.current) return;
    focusedRef.current = false;
    setFocused(false);
    commit(draftRef.current);
  };

  const change = (delta: number) => {
    haptic.tap();
    // Steps land on multiples of `step`, so a stored 7 goes to 10 or 5.
    const next = delta > 0 ? Math.floor(value / step) * step + step : Math.ceil(value / step) * step - step;
    const clamped = Math.max(0, Math.min(max, next));
    draftRef.current = String(clamped);
    setDraft(String(clamped));
    onChange(clamped);
  };

  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 6 }}>
      <Txt variant="caption" tone="muted">{unit}</Txt>
      <View style={styles.stepperRow}>
        <Pressable
          accessibilityRole="button" accessibilityLabel={unit + ' 줄이기'} accessibilityState={{ disabled: atMin }}
          disabled={atMin} hitSlop={4} onPress={() => change(-1)}
          style={({ pressed }) => [
            styles.stepBtn,
            { backgroundColor: colors.surface, opacity: atMin ? 0.35 : pressed ? 0.7 : 1 },
          ]}>
          <Icon name="minus" size={15} color={atMin ? colors.textFaint : colors.text} />
        </Pressable>
        <TextInput
          value={focused ? draft : String(value)}
          editable={max > 0}
          selectTextOnFocus
          keyboardType="number-pad"
          returnKeyType="done"
          maxLength={2}
          accessibilityLabel={unit}
          onFocus={() => {
            focusedRef.current = true;
            draftRef.current = String(value);
            setFocused(true);
            setDraft(String(value));
          }}
          onChangeText={(next) => {
            const digits = next.replace(/[^0-9]/g, '');
            draftRef.current = digits;
            setDraft(digits);
            if (digits) {
              const clamped = Math.max(0, Math.min(max, Number(digits)));
              onChange(clamped);
            }
          }}
          onSubmitEditing={() => commit(draftRef.current)}
          onEndEditing={finishEdit}
          onBlur={finishEdit}
          style={[
            type.bodyStrong,
            styles.stepInput,
            { backgroundColor: colors.surface, borderColor: focused ? colors.accent : colors.border, color: max > 0 ? colors.text : colors.textFaint },
          ]} />
        <Pressable
          accessibilityRole="button" accessibilityLabel={unit + ' 늘리기'} accessibilityState={{ disabled: atMax }}
          disabled={atMax} hitSlop={4} onPress={() => change(1)}
          style={({ pressed }) => [
            styles.stepBtn,
            { backgroundColor: colors.surface, opacity: atMax ? 0.35 : pressed ? 0.7 : 1 },
          ]}>
          <Icon name="plus" size={15} color={atMax ? colors.textFaint : colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

const times = ['07:00', '09:00', '12:00', '18:00', '21:00', '22:00'];

function parseHHMM(time: string | null | undefined): number | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

function toHHMM(minutes: number): string {
  const safe = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return String(Math.floor(safe / 60)).padStart(2, '0') + ':' + String(safe % 60).padStart(2, '0');
}

export const timeLabel = (time: string, timeFormat: TimeFormat = '12h') => {
  const mins = parseHHMM(time);
  if (mins === null) return time;
  const hour = Math.floor(mins / 60);
  const minute = mins % 60;
  if (timeFormat === '24h') return toHHMM(mins);
  if (hour === 12 && minute === 0) return '낮 12시';
  return (hour < 12 ? '오전 ' : '오후 ') + (hour % 12 || 12) + '시' + (minute === 0 ? '' : ' ' + minute + '분');
};

/** The chips for a habit's daily nudge: 끄기, presets, custom value badge, or inline direct input (`HH:MM`). Android only. */
export function HabitReminderTimeChips({ value, onChange, inputLabel = '습관 알림 시간 직접 입력' }: {
  value: string | null | undefined;
  onChange: (time: string | null) => void;
  inputLabel?: string;
}) {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const [customOpen, setCustomOpen] = useState(false);
  const [text, setText] = useState('');
  if (!REMINDERS_SUPPORTED) return null;

  const isCustom = !!value && !times.includes(value);
  const parsed = customOpen ? parseTimeInput(text) : null;

  const openCustom = () => {
    if (!customOpen) {
      const seed = parseHHMM(value) ?? 9 * 60;
      setText(timeInputText(seed, timeFormat));
    }
    setCustomOpen((open) => !open);
  };

  const applyCustom = () => {
    if (parsed === null) return;
    haptic.tap();
    onChange(toHHMM(parsed));
    setCustomOpen(false);
  };

  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip
          icon="bell-off" label="꺼짐" selected={!value && !customOpen}
          onPress={() => {
            setCustomOpen(false);
            onChange(null);
          }} />
        {isCustom ? (
          <Chip
            icon="clock" label={timeLabel(value, timeFormat)} selected={!customOpen}
            onPress={openCustom} />
        ) : null}
        {times.map((time) => (
          <Chip
            key={time} label={timeLabel(time, timeFormat)} selected={!customOpen && value === time}
            onPress={() => {
              setCustomOpen(false);
              onChange(time);
            }} />
        ))}
        <Chip icon="edit-2" label="직접 입력" selected={customOpen} onPress={openCustom} />
      </View>

      {customOpen ? (
        <View style={{ gap: space.xs }}>
          <View style={styles.customRow}>
            <TextInput
              value={text} onChangeText={setText} autoFocus selectTextOnFocus maxLength={16}
              autoCapitalize="none" autoCorrect={false} returnKeyType="done" onSubmitEditing={applyCustom}
              placeholder={timeFormat === '24h' ? '08:30, 18:30' : '오전 8시 반, 08:30'}
              placeholderTextColor={colors.textFaint}
              accessibilityLabel={inputLabel}
              style={[type.bodyStrong, styles.customInput, { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text }]} />
            <Button label="적용" kind="secondary" onPress={applyCustom} disabled={parsed === null} style={{ minHeight: 42, paddingHorizontal: space.md }} />
          </View>
          <Txt variant="caption" tone={parsed !== null ? 'accent' : text.trim() ? 'danger' : 'muted'} accessibilityLiveRegion="polite">
            {parsed !== null ? formatTime(parsed, timeFormat) : '예: 08:30, 오전 8시 반, 8:30pm'}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

/** Saves a habit's nudge; habit alerts work even with task alerts off, so choosing a time asks for permission itself. */
export function saveHabitReminder(habitId: string, time: string | null): void {
  setHabitReminder(habitId, time);
  if (time) void requestReminderPermission(true);
}

/** A daily nudge for a habit at a chosen time; it skips a day once the habit is done. */
export function HabitReminderChips({ habitId }: { habitId: string }) {
  const overrides = useReminderOverrides();
  return <HabitReminderTimeChips value={overrides.habits[habitId]} onChange={(time) => saveHabitReminder(habitId, time)} />;
}

const styles = StyleSheet.create({
  editor: { borderRadius: radius.md, padding: space.md, gap: space.md },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepBtn: { width: 30, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  stepInput: {
    minWidth: 32,
    height: 34,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 0,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  customInput: { flex: 1, minHeight: 42, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
});
