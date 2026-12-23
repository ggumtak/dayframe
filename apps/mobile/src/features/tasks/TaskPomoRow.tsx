import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Button, Chip, Icon, Sheet, Txt } from '@/components/ui';
import { useFocusSessions } from '@/data/focus';
import { useLogicalTodayKey } from '@/lib/clock';
import { metaStore } from '@/features/focus/meta';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import { DEFAULT_POMO, parseTaskPomo } from '../../../../../packages/shared/taskPomodoro.ts';
import { roundsToday } from './pomoRounds';
import { setTaskPomo, type TaskPomo, useTaskPomo } from './taskPomo';
import { pomoCopy as copy } from './taskPomoCopy';

const patterns = [{ focus: 25, rest: 5 }, { focus: 50, rest: 10 }];
const fields = ['focus', 'rest', 'rounds'] as const;

/** A task's own 뽀모도로 on its screen. Not mounted for a 체크만 task, which has no timer. */
export function TaskPomoRow({ taskId }: { taskId: string }) {
  const { colors } = useTheme();
  const plan = useTaskPomo(taskId);
  const { data: sessions } = useFocusSessions();
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const [editing, setEditing] = useState(false);
  const { cut } = metaStore.useValue();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new day starts the plan over, and a cut set is not done
  const done = useMemo(() => (plan && sessions ? roundsToday(plan, taskId, sessions) : 0), [plan, sessions, taskId, today, cut]);
  const value = plan ? copy.plan(plan) : copy.none;
  return (
    <View>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${copy.row}, ${value}`}
        onPress={() => {
          haptic.tap();
          setEditing(true);
        }}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
        <Icon name="repeat" size={20} color={plan ? colors.accentText : colors.textMuted} />
        <View style={styles.text}>
          <View style={styles.names}>
            <Txt>{copy.row}</Txt>
            <Txt variant="small" tone={plan ? 'accent' : 'muted'} tabular style={styles.value}>{value}</Txt>
          </View>
          {plan ? <Txt variant="caption" tone="muted">{done ? copy.today(done, plan.rounds) : copy.hint}</Txt> : null}
        </View>
        <Icon name="chevron-right" size={16} color={colors.textFaint} />
      </Pressable>
      <Sheet visible={editing} onClose={() => setEditing(false)} title={copy.sheet}>
        {editing ? <Editor plan={plan} save={(next) => {
          haptic.success();
          setTaskPomo(taskId, next);
          setEditing(false);
        }} /> : null}
      </Sheet>
    </View>
  );
}

function Editor({ plan, save }: { plan: TaskPomo | undefined; save: (plan: TaskPomo | undefined) => void }) {
  const { colors } = useTheme();
  const [text, setText] = useState(() => {
    const { focus, rest, rounds } = plan ?? DEFAULT_POMO;
    return { focus: String(focus), rest: String(rest), rounds: String(rounds) };
  });
  const number = (raw: string) => (/^\d+$/.test(raw.trim()) ? Number(raw) : NaN);
  const parsed = parseTaskPomo({ focus: number(text.focus), rest: number(text.rest), rounds: number(text.rounds) });
  return (
    <View style={{ gap: space.md }}>
      <View style={styles.chips}>
        {patterns.map(p => (
          <Chip key={p.focus} label={copy.lengths(p)} selected={parsed?.focus === p.focus && parsed.rest === p.rest}
            onPress={() => setText(old => ({ ...old, focus: String(p.focus), rest: String(p.rest) }))} />
        ))}
      </View>
      <View style={styles.fields}>
        {fields.map(key => (
          <View key={key} style={styles.field}>
            <Txt variant="metaStrong" tone="muted" numberOfLines={1}>{copy[key]}</Txt>
            <TextInput
              value={text[key]} onChangeText={value => setText(old => ({ ...old, [key]: value }))}
              accessibilityLabel={copy[key]} inputMode="numeric" keyboardType="number-pad" maxLength={3} selectTextOnFocus
              style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
          </View>
        ))}
      </View>
      {parsed ? null : <Txt variant="small" tone="danger">{copy.range}</Txt>}
      <Button label={copy.save} disabled={!parsed} onPress={() => { if (parsed) save(parsed); }} />
      {plan ? <Button label={copy.clear} kind="ghost" onPress={() => save(undefined)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48, borderRadius: radius.sm },
  text: { flex: 1, minWidth: 0, paddingVertical: space.xs },
  names: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.sm },
  value: { flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  fields: { flexDirection: 'row', gap: space.sm },
  field: { flex: 1, minWidth: 0, gap: space.xs },
  input: { minHeight: 48, borderRadius: radius.md, paddingHorizontal: space.md, fontSize: 16 },
});
