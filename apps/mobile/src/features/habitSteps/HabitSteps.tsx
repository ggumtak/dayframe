import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { CheckMark } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { useSortableRow } from '@/components/SortableList';
import { Button, Divider, Icon, IconButton, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { useHabitActions } from '@/data/habits';
import { accessSteps, onRecordChange, retrySteps, stepProtection, stepSnapshot } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';
import type { Habit } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import { catalogKey, checksKey, projectSteps, type Step, type StepAction, stepTitle } from '../../../../../packages/shared/habitSteps';
import { commitStep, stepToday } from './actions';
import { stepCopy as c } from './copy';
import { currentPage, stepPrefix } from './state';

type Props = {
  habit: Habit; date: string; cap?: number; circle?: boolean; full?: boolean; readOnly?: boolean;
  checksOnly?: boolean; divider?: boolean; indented?: boolean; header?: boolean;
};

const noSteps: Step[] = [];
const loading = new Map<string, Promise<unknown>>();
function hydrate(owner: string) {
  if (!loading.has(owner)) loading.set(owner, accessSteps(owner).finally(() => loading.delete(owner)));
  return loading.get(owner)!;
}

function stepSelector(owner: string, habit: string, date: string) {
  let catalog: ReturnType<typeof currentPage> | undefined, day: typeof catalog;
  let previous: Step[] = noSteps;
  const key = checksKey(date);
  return () => {
    const book = stepSnapshot(owner), blocked = stepProtection(owner);
    if (book === null || blocked?.has(catalogKey) || blocked?.has(key)) return null;
    if (!book) return noSteps;
    const a = currentPage(book, catalogKey), b = currentPage(book, key);
    if (a !== catalog || b !== day) {
      catalog = a;
      day = b;
      const next = projectSteps(a, b, habit, date);
      if (next.length !== previous.length || next.some((s, i) => s.id !== previous[i].id
        || s.title !== previous[i].title || s.checked !== previous[i].checked)) previous = next;
    }
    return previous;
  };
}

function useSteps(owner: string, habit: string, date: string) {
  const [failed, setFailed] = useState(false);
  const retry = useCallback(() => {
    retrySteps(owner);
    void hydrate(owner).then(() => setFailed(false), () => setFailed(true));
  }, [owner]);
  useEffect(() => {
    if (owner && !stepSnapshot(owner)) void hydrate(owner).catch(() => setFailed(true));
  }, [owner]);
  const subscribe = useCallback((notify: () => void) => onRecordChange(stepPrefix(owner), notify), [owner]);
  const read = useMemo(() => stepSelector(owner, habit, date), [owner, habit, date]);
  const steps = useSyncExternalStore(subscribe, read, read);
  return { steps: failed ? null : steps, retry };
}

function notify(error: unknown) {
  showToast(error instanceof Error && [c.date, c.load, c.missing, c.stale].includes(error.message) ? error.message : c.save, { tone: 'error' });
}

export function StepDraft({ habit, date, original, close, expected }: {
  habit: Habit; date: string; original?: Step; close: () => void; expected?: Step[];
}) {
  const owner = claimedAccountId() ?? '';
  const { colors } = useTheme();
  const [text, setText] = useState(original?.title ?? '');
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ title: string; op: string; step: string } | null>(null);
  const save = async () => {
    const title = text.trim();
    if (busy || !owner) return;
    if (!stepTitle(title)) return showToast(c.invalid, { tone: 'error' });
    if (attempt.current?.title !== title) attempt.current = { title, op: uuid(), step: original?.id ?? uuid() };
    const { step, op } = attempt.current;
    setBusy(true);
    try {
      await commitStep(owner, habit, date, original ? { kind: 'rename', step, title }
        : { kind: 'add', step, title, name: habit.name }, undefined, expected, op);
      close();
    } catch (error) { notify(error); }
    finally { setBusy(false); }
  };
  return <View style={{ paddingHorizontal: space.sm }}>
    <TextInput autoFocus value={text} onChangeText={setText} editable={!busy} placeholder={c.title}
      accessibilityLabel={c.title} placeholderTextColor={colors.textMuted} onSubmitEditing={save}
      style={{ minHeight: 44, color: colors.text, borderBottomColor: colors.control, borderBottomWidth: 1 }} />
    <View style={styles.actions}>
      <Button kind="ghost" label={c.cancel} disabled={busy} onPress={close} />
      <Button kind="ghost" label={c.submit} disabled={busy} onPress={save} />
    </View>
  </View>;
}

function Checklist({ habit, date, cap = 2, circle, full, readOnly, checksOnly, indented, steps, owner, header }: Props & {
  steps: Step[]; owner: string;
}) {
  const { colors } = useTheme();
  const { pressBlocked } = useSortableRow();
  const { setLog } = useHabitActions();
  const [open, expand] = useState(false);
  const [menu, setMenu] = useState('');
  const [draft, edit] = useState<{ step?: Step; rows: Step[] } | null>(null);
  const [confirm, remove] = useState<{ step: Step; rows: Step[] } | null>(null);
  const today = stepToday(habit);
  const disabled = !!(readOnly || habit.archived_at || date < habit.start_date || date > today);
  const editable = !disabled && !checksOnly && date === today;
  const pending = steps.filter(s => !s.checked);
  const expanded = full || open || !!draft;
  const shown = expanded ? steps : pending.slice(0, cap);
  const apply = async (action: StepAction | { kind: 'toggle'; step: string }, expected?: Step[]) => {
    if (pressBlocked()) return;
    try {
      const result = await commitStep(owner, habit, date, action, setLog, expected);
      if (result.last && !draft) expand(false);
      if (action.kind === 'delete') showToast(c.deleted);
      setMenu('');
      remove(null);
    } catch (error) { notify(error); }
  };
  const start = (step?: Step) => {
    if (pressBlocked()) return;
    edit({ step, rows: steps });
    setMenu('');
  };
  return <View style={[styles.rail, { borderColor: colors.border, marginLeft: full || circle ? space.xs : indented ? 56 : 32 }]}>
    {full ? <Txt variant="metaStrong" tone="muted">{c.list}</Txt> :
      <Pressable accessibilityRole="button" accessibilityLabel={c.fold(habit.name, !!expanded)}
        accessibilityState={{ expanded: !!expanded }} style={styles.line}
        onPress={() => { if (!pressBlocked() && !draft) { expand(!open); setMenu(''); } }}>
        <Txt style={{ flexShrink: 1 }} variant="metaStrong" tone={circle ? 'default' : 'muted'}>{circle ? habit.name : c.list}</Txt>
        <Txt variant="meta" tone={pending.length < steps.length ? 'accent' : 'muted'} tabular>{steps.length - pending.length}/{steps.length}</Txt>
        {!expanded && pending.length > cap ? <Txt variant="meta" tone="muted" style={{ flexShrink: 1 }}>{c.more(pending.length - cap)}</Txt> : null}
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textMuted} />
      </Pressable>}
    {shown.map(step => {
      const index = steps.indexOf(step);
      return <View key={step.id}>
        <View style={styles.line}>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: step.checked, disabled }} disabled={disabled}
            accessibilityLabel={c.check(date, habit.name, step.title)} style={[styles.line, { flex: 1 }]}
            onPress={() => apply({ kind: 'toggle', step: step.id })}>
            <CheckMark size={16} checked={step.checked} done={step.checked} />
            <Txt variant="small" tone={step.checked || disabled ? 'muted' : 'default'} style={{ flex: 1 }}>{step.title}</Txt>
          </Pressable>
          {editable && !draft ? <IconButton name="more-horizontal" size={18} label={c.menu(step.title)}
            onPress={() => { if (!pressBlocked()) setMenu(menu === step.id ? '' : step.id); }} /> : null}
        </View>
        {editable && menu === step.id ? <View style={styles.actions}>
          <Button kind="ghost" label={c.rename} onPress={() => start(step)} />
          <Button kind="ghost" label={c.up} disabled={!index}
            onPress={() => apply({ kind: 'move', step: step.id, after: steps[index - 2]?.id ?? null }, steps)} />
          <Button kind="ghost" label={c.down} disabled={index === steps.length - 1}
            onPress={() => apply({ kind: 'move', step: step.id, after: steps[index + 1].id }, steps)} />
          <Button kind="ghost" label={c.delete} onPress={() => { if (!pressBlocked()) remove({ step, rows: steps }); }} />
        </View> : null}
      </View>;
    })}
    {editable && draft ? <StepDraft habit={habit} date={date} original={draft.step} expected={draft.rows} close={() => edit(null)} />
      : editable && (expanded || !header) ? <Pressable accessibilityRole="button" onPress={() => start()} style={styles.line}>
        <Txt variant="small" tone="accent">{c.add}</Txt>
      </Pressable> : null}
    {confirm ? <ConfirmSheet visible title={c.confirm(confirm.step.title)} message={c.retained}
      onClose={() => remove(null)} onConfirm={() => apply({ kind: 'delete', step: confirm.step.id }, confirm.rows)} /> : null}
  </View>;
}

export const HabitSteps = memo(function HabitSteps(props: Props) {
  const owner = claimedAccountId() ?? '';
  const { steps, retry } = useSteps(owner, props.habit.id, props.date);
  return <>
    {!steps ? <Button kind="ghost" label={c.load + ' ' + c.retry} onPress={retry} />
      : steps.length || props.full ? <Checklist key={owner + props.habit.id + props.date} {...props} owner={owner} steps={steps} /> : null}
    {props.divider ? <Divider inset={44} /> : null}
  </>;
});

const styles = StyleSheet.create({
  rail: { borderLeftWidth: 1.5, paddingLeft: space.md, marginRight: space.sm, marginBottom: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' },
});
