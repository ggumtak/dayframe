import { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, TextInput, type TextInputInstance, View } from 'react-native';

import { Button, Divider, Icon, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import { Action, Link, Panel, Parts, styles } from './Controls';
import { setDefaultRest, useDefaultRest } from './defaultRest';
import { clean, common, type Entry, type Exercise } from './model';
import { NumberInput } from './NumberPad';
import type { ProgramView } from './program/view';
import { knownPlans, mostSets, type NewExercise, type Plan, planOf, restOf } from './register';

/** In a browser the press would take the focus from the name, and close the keyboard between two exercises. */
const keepFocus = (e: { preventDefault(): void }) => { if (Platform.OS === 'web') e.preventDefault(); };
const describe = (sets: number, rest: string) => [sets + '세트', rest];

function Step({ text, label, disabled, run }: { text: string; label: string; disabled?: boolean; run: () => void }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled}
    onPointerDown={keepFocus} onPress={run} style={({ pressed }) => [styles.action, { borderRadius: radius.md, opacity: disabled ? 0.4 : 1,
      backgroundColor: pressed ? colors.border : colors.surfaceMuted }]}>
    <Txt variant="bodyStrong" tabular numberOfLines={1}>{text}</Txt>
  </Pressable>;
}

/** 운동 추가: name, sets and rest together. It stays open for the next exercise until the owner closes it. */
export function AddExercise({ value, read, change, add, latest, undo, here, logs, recent, plans, view, program, large, resting, close }: {
  value: NewExercise; change: (next: NewExercise) => void;
  /** `value` as it is by now. */
  read: () => NewExercise;
  /** False when the workout has no room for it. */
  add: (name: string, plan: Plan) => boolean;
  /** The last one added since this opened. */
  latest?: Exercise; undo: () => void;
  here: Exercise[]; logs: Entry[]; plans: Entry[]; large: boolean;
  /** The workouts 지난번 looks through, the same way round. */
  recent: Entry[];
  view: ProgramView; program?: boolean;
  /** The number pad is open on the rest field. */
  resting: boolean; close: () => void;
}) {
  const { colors } = useTheme();
  const standard = useDefaultRest();
  const input = useRef<TextInputInstance>(null);
  const last = useRef<{ at: number; name?: string }>({ at: -Infinity });
  const { known, names } = useMemo(() => knownPlans(logs, plans, view.readable, program ? view.logs : undefined, recent),
    [logs, plans, view, program, recent]);
  // Names already in this workout come last, and nothing moves while exercises are added.
  const [present] = useState(() => here.map(e => e.name));
  const choices = useMemo(() => {
    const all = new Set([...names, ...common]);
    for (const name of present) all.delete(name);
    return [...all, ...new Set(present)];
  }, [names, present]);
  const plan = planOf(value, known, standard), planned = () => planOf(read(), known, standard);
  const rest = value.rest ?? String(plan.rest);
  const moreSets = (by: number) => change({ ...read(), sets: Math.min(mostSets, Math.max(1, planned().sets + by)) });
  const moreRest = (by: number) => change({ ...read(), rest: String(Math.min(86400, Math.max(0, planned().rest + by))) });
  const typed = clean(value.name);

  function submit(name: string, picked: boolean) {
    if (!name.trim()) return;
    // A second press this soon is the same press. After a choice the list is another one, so any name counts.
    const now = Date.now(), before = last.current, key = clean(name);
    if (now - before.at < 400 && (picked || before.name === key)) return;
    if (!add(name, planOf({ ...read(), name }, known, standard))) return;
    last.current = { at: now, name: key };
    change({ name: '' });
  }
  function press() {
    submit(read().name, false);
    input.current?.focus();
  }
  function undoOnce() {
    const now = Date.now();
    if (last.current.name === undefined && now - last.current.at < 400) return;
    // The next undo moves into the same place.
    last.current = { at: now };
    undo();
  }
  // The label beside its keys, or above them in large text.
  const field = large ? { gap: space.xs } : [styles.row, { gap: space.sm }];
  const keys = [styles.row, !large && { width: 168 }];
  const between = { minHeight: 48, justifyContent: 'space-between', alignContent: 'center' } as const;
  const undoLabel = latest && latest.name + ' 추가 되돌리기';
  // The last one stands in for the title. Below it nothing moves down, so 되돌리기 never comes under a second press.
  return <Panel close={close} title={!latest ? '운동 추가' : <View style={[styles.line, styles.fill]} accessibilityLiveRegion="polite">
    <Icon name="check" size={16} color={colors.accentText} />
    <View style={styles.fill}><Parts parts={large ? [latest.name] : [latest.name, ...describe(latest.sets.length, restOf(latest.sets))]} /></View>
    {large ? <Action icon="rotate-ccw" label={undoLabel!} run={undoOnce} /> : <Link text="되돌리기" label={undoLabel} run={undoOnce} />}
  </View>}>
    <TextInput ref={input} accessibilityLabel="운동 이름" autoFocus value={value.name}
      onChangeText={name => change({ ...read(), name })}
      placeholder="운동 이름" placeholderTextColor={colors.textFaint} returnKeyType="done"
      submitBehavior="submit" blurOnSubmit={Platform.OS === 'web' ? false : undefined}
      onSubmitEditing={e => submit(e?.nativeEvent.text ?? read().name, false)}
      style={[styles.input, { color: colors.text, backgroundColor: colors.surfaceMuted }]} />
    <View style={{ gap: space.sm }}>
      <View style={field}>
        <Txt variant="smallStrong" tone="muted" style={!large && styles.fill}>세트</Txt>
        <View style={keys}>
          <Step text="−" label="세트 수 줄이기" disabled={plan.sets <= 1} run={() => moreSets(-1)} />
          <View accessible accessibilityLabel={plan.sets + '세트'} style={styles.fill}>
            <Txt variant="heading" tabular numberOfLines={1} style={{ textAlign: 'center' }}>{plan.sets}</Txt>
          </View>
          <Step text="+" label="세트 수 늘리기" disabled={plan.sets >= mostSets} run={() => moreSets(1)} />
        </View>
      </View>
      <View style={field}>
        <View style={!large && styles.fill}>
          <Txt variant="smallStrong" tone="muted">휴식 (초)</Txt>
          <Txt variant="small" tone="muted" tabular>{'기본 휴식 ' + standard + '초'}</Txt>
        </View>
        <View style={keys}>
          <Step text="−5" label="새 운동 휴식 5초 줄이기" disabled={!plan.rest} run={() => moreRest(-5)} />
          <View style={styles.fill}>
            <NumberInput id="" field="seconds" label="새 운동 휴식 시간(초)" active={resting} value={rest} 
              read={() => read().rest ?? String(planned().rest)} change={rest => change({ ...read(), rest })} />
          </View>
          <Step text="+5" label="새 운동 휴식 5초 늘리기" disabled={plan.rest > 86395} run={() => moreRest(5)} />
        </View>
      </View>
    </View>
    {!!rest && plan.rest !== standard && <View style={{ alignItems: 'flex-end' }}>
      <Link text={plan.rest + '초를 기본으로 저장'} label={'기본 휴식, ' + plan.rest + '초를 기본으로 저장'} run={() => {
        // 추가 moves up into this place, so a second press of the same tap must not reach it.
        last.current = { at: Date.now(), name: typed };
        setDefaultRest(plan.rest);
      }} />
    </View>}
    <Button label="추가" disabled={!typed} onPointerDown={keepFocus} onPress={press} />
    <View>
      {choices.filter(name => clean(name).includes(typed)).slice(0, 18).map((name, i) => {
        const last = known.get(clean(name));
        return <View key={name}>
          {i > 0 && <Divider />}
          <Pressable accessibilityLabel={name} accessibilityRole="button" onPointerDown={keepFocus}
            accessibilityValue={last && { text: describe(last.sets, last.rest + '초').join(', ') }}
            style={[styles.wrap, between]} onPress={() => submit(name, true)}>
            <Txt style={{ flexShrink: 1 }}>{name}</Txt>
            {last && <Parts parts={describe(last.sets, last.rest + '초')} />}
          </Pressable>
        </View>;
      })}
    </View>
  </Panel>;
}
