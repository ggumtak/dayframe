import { useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Button, Chip, Icon, Sheet, Txt } from '@/components/ui';
import type { HabitMeta } from '@/features/habits/habitMeta';
import { haptic } from '@/lib/haptics';
import { fontFamily, radius, space, useTheme } from '@/theme';

import { AppPickerSheet } from './AppPicker';
import {
  addDuration, durationChips, minutesLabel, normalizePomodoro, parseDurationInput, POMODORO_PATTERNS, POMODORO_ROUNDS,
  type PomodoroStep, removeDuration,
} from './durations';
import { routineDurations } from './store';

type RunSetup = Pick<HabitMeta, 'app' | 'appLabel' | 'minutes' | 'pomodoro'>;

/**
 * How a habit behaves in a routine run: the app it opens, and how it ends: when the owner marks it done, after a
 * length (25분, or one of the owner's own, which are kept for every habit), or as a 뽀모도로 of focus and break
 * rounds.
 */
export function RoutineRunSetup({ value, onChange }: { value: RunSetup; onChange: (patch: RunSetup) => void }) {
  const saved = routineDurations.useValue();
  const [picking, setPicking] = useState(false);
  const [entering, setEntering] = useState(false);
  const pomodoro = value.pomodoro ? normalizePomodoro(value.pomodoro) : null;
  const minutes = pomodoro ? undefined : value.minutes;
  const set = (patch: Partial<RunSetup>) => onChange({ ...value, ...patch });
  const setPomodoro = (next: PomodoroStep) => set({ minutes: undefined, pomodoro: next });

  const help = pomodoro
    ? `${minutesLabel(pomodoro.focus)} 집중과 ${minutesLabel(pomodoro.rest)} 휴식을 ` + (pomodoro.rounds
      ? `${pomodoro.rounds}번 하면 완료되고 다음 루틴으로 넘어가요.`
      : '완료할 때까지 이어 가요.')
    : '시간을 정하면 타이머가 끝날 때 자동으로 완료되고 다음 루틴으로 넘어가요.';

  return (
    <View style={{ gap: space.sm }}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header">루틴 실행</Txt>
      {Platform.OS === 'android' ? (
        <View style={styles.row}>
          <Chip icon="smartphone" label={value.app ? value.appLabel || value.app : '실행할 앱 고르기'} selected={!!value.app} onPress={() => setPicking(true)} />
          {value.app ? <Chip icon="x" label="앱 연결 해제" onPress={() => set({ app: undefined, appLabel: undefined })} /> : null}
        </View>
      ) : null}
      <View style={styles.row}>
        <Chip label="직접 완료" selected={!pomodoro && !minutes} onPress={() => set({ minutes: undefined, pomodoro: undefined })} />
        {durationChips(saved, minutes).map((chip) => chip.removable ? (
          <RemovableChip
            key={chip.minutes} label={minutesLabel(chip.minutes)} selected={minutes === chip.minutes}
            onPress={() => set({ minutes: chip.minutes, pomodoro: undefined })}
            // Only the saved list loses it: a habit using it keeps its length until another is picked.
            onRemove={() => routineDurations.set((list) => removeDuration(list, chip.minutes))} />
        ) : (
          <Chip
            key={chip.minutes} label={minutesLabel(chip.minutes)} selected={minutes === chip.minutes}
            onPress={() => set({ minutes: chip.minutes, pomodoro: undefined })} />
        ))}
        <Chip icon="plus" label="직접 입력" onPress={() => setEntering(true)} />
        <Chip
          icon="clock"
          label="뽀모도로"
          selected={!!pomodoro}
          onPress={() => (pomodoro ? set({ pomodoro: undefined }) : setPomodoro(POMODORO_PATTERNS[0]))}
        />
      </View>
      {pomodoro ? (
        <>
          <View style={styles.row}>
            {POMODORO_PATTERNS.map((pattern) => (
              <Chip
                key={`${pattern.focus}-${pattern.rest}`} label={`${minutesLabel(pattern.focus)} · ${minutesLabel(pattern.rest)} 휴식`}
                selected={pomodoro.focus === pattern.focus && pomodoro.rest === pattern.rest}
                onPress={() => setPomodoro({ ...pattern, ...(pomodoro.rounds ? { rounds: pomodoro.rounds } : {}) })} />
            ))}
          </View>
          <View style={styles.row}>
            {POMODORO_ROUNDS.map((rounds) => (
              <Chip
                key={rounds ?? 0} label={rounds ? `${rounds}회` : '계속'} selected={pomodoro.rounds === rounds}
                onPress={() => setPomodoro({ focus: pomodoro.focus, rest: pomodoro.rest, ...(rounds ? { rounds } : {}) })} />
            ))}
          </View>
        </>
      ) : null}
      <Txt variant="small" tone="muted">{help}</Txt>
      {Platform.OS === 'android' ? (
        <AppPickerSheet
          visible={picking} title="루틴을 시작하면 열 앱" selected={value.app ? [value.app] : []}
          onPick={(app) => {
            set({ app: app.package, appLabel: app.label });
            setPicking(false);
          }}
          onClose={() => setPicking(false)} />
      ) : null}
      <DurationEntrySheet
        visible={entering} onClose={() => setEntering(false)}
        onAdd={(entered) => {
          routineDurations.set((list) => addDuration(list, entered));
          set({ minutes: entered, pomodoro: undefined });
          setEntering(false);
        }} />
    </View>
  );
}

/** A saved length: the chip picks it, the × beside its label takes it off the saved list. */
function RemovableChip({ label, selected, onPress, onRemove }: {
  label: string; selected: boolean; onPress: () => void; onRemove: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <Chip label={label} selected={selected} onPress={onPress} style={styles.removableChip} />
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${label} 지우기`} hitSlop={REMOVE_HIT_SLOP}
        onPress={() => { haptic.tap(); onRemove(); }}
        style={({ pressed }) => [styles.remove, { opacity: pressed ? 0.5 : 1 }]}>
        <Icon name="x" size={13} color={selected ? colors.accentText : colors.textFaint} />
      </Pressable>
    </View>
  );
}

/** A length of one's own, typed as minutes ("90") or hours and minutes ("1:30", "1시간 30분"). */
function DurationEntrySheet({ visible, onClose, onAdd }: { visible: boolean; onClose: () => void; onAdd: (minutes: number) => void }) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const minutes = parseDurationInput(text);
  const close = () => {
    setText('');
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={close} title="루틴 시간">
      <TextInput
        value={text} onChangeText={setText} placeholder="예: 45, 1:30" placeholderTextColor={colors.textFaint}
        accessibilityLabel="루틴 시간 (분)" autoFocus inputMode="text" autoCorrect={false}
        onSubmitEditing={() => { if (minutes !== null) { onAdd(minutes); setText(''); } }}
        style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
      <Txt variant="small" tone={minutes === null && text.trim() ? 'danger' : 'muted'}>
        {minutes !== null ? minutesLabel(minutes) : text.trim() ? '1분부터 8시간까지 넣을 수 있어요.' : '분으로 넣거나 1:30처럼 넣어요.'}
      </Txt>
      <Button
        label="추가" kind="secondary" disabled={minutes === null} style={{ marginTop: space.sm }}
        onPress={() => { if (minutes !== null) { onAdd(minutes); setText(''); } }} />
    </Sheet>
  );
}

/** With the × box (32 wide) this makes a target of at least 44 × 44. */
const REMOVE_HIT_SLOP = { top: 8, bottom: 8, left: 0, right: 12 };

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  removableChip: { paddingRight: 32 },
  remove: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 32, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 44, borderRadius: radius.md, paddingHorizontal: space.md, marginBottom: space.sm, fontFamily, fontSize: 16 },
});
