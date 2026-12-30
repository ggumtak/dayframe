import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Button, Chip, Icon, Row, Sheet, Txt } from '@/components/ui';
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

/** A task's own 뽀모도로 on its screen, as a row of 추가 설정 or as a chip. Not mounted for a 체크만 task, which has no timer. */
export function TaskPomoRow({ taskId, chip }: { taskId: string; chip?: boolean }) {
  const { colors } = useTheme();
  const plan = useTaskPomo(taskId);
  const { data: sessions } = useFocusSessions();
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const [editing, setEditing] = useState(false);
  const { cut } = metaStore.useValue();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new day starts the plan over, and a cut set is not done
  const done = useMemo(() => (plan && sessions ? roundsToday(plan, taskId, sessions) : 0), [plan, sessions, taskId, today, cut]);
  const value = plan ? copy.plan(plan) : copy.none;
  const edit = () => setEditing(true);
  return (
    <View>
      {chip ? (
        <Chip
          icon="repeat" tone="set" label={plan ? copy.short(plan) + (done ? ' · ' + copy.today(done, plan.rounds) : '') : value}
          accessibilityLabel={`${copy.row}, ${value}`} onPress={edit} />
      ) : (
        <Row
          icon="repeat" label={copy.row} detail={plan ? copy.short(plan) : value}
          trailing={<Icon name="chevron-right" size={18} color={colors.textFaint} />}
          onPress={() => {
            haptic.tap();
            edit();
          }} />
      )}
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
      {plan ? <Txt variant="small" tone="muted">{copy.hint}</Txt> : null}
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  fields: { flexDirection: 'row', gap: space.sm },
  field: { flex: 1, minWidth: 0, gap: space.xs },
  input: { minHeight: 48, borderRadius: radius.md, paddingHorizontal: space.md, fontSize: 16 },
});
