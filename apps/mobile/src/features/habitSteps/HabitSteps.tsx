import { onlineManager } from '@tanstack/react-query';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, type TextInputInstance, View, type ViewInstance } from 'react-native';

import { CheckMark } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { useSortableRow } from '@/components/SortableList';
import { Button, Divider, Icon, IconButton, Txt } from '@/components/ui';
import { useRevealInput } from '@/components/useRevealInput';
import { claimedAccountId } from '@/data/client';
import { habitHistory, requireHabitDay, useHabitActions, useHabitLogs } from '@/data/habits';
import { checkInLabel, checkInMessage, habitDateLabel, nextCheckIn } from '@/features/habits/checkIn';
import { showHabitUndoToast } from '@/features/habits/undo';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { accessSteps, onRecordChange, retrySteps, stepProtection, stepSnapshot } from '@/features/sync/storage';
import { haptic } from '@/lib/haptics';
import { uuid } from '@/lib/ids';
import type { Habit } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import { catalogKey, checksKey, projectSteps, shouldCheckIn, type Step, type StepAction, stepTitle } from '../../../../../packages/shared/habitSteps';
import { commitStep, stepToday, tapStep, undoDelete } from './actions';
import { stepCopy as c } from './copy';
import { checkboxIntent, currentPage, stepPrefix, type Tap } from './state';

type Props = {
  habit: Habit; date: string; cap?: number; circle?: boolean; full?: boolean; readOnly?: boolean;
  dated?: boolean; checksOnly?: boolean; divider?: boolean; indented?: boolean; header?: boolean;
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

/** How far today's items of a habit are, for a row that only says so. */
export function useStepCount(habit: string, date: string): { done: number; total: number } {
  const { steps } = useSteps(claimedAccountId() ?? '', habit, date);
  return useMemo(() => ({ done: steps?.filter((step) => step.checked).length ?? 0, total: steps?.length ?? 0 }), [steps]);
}

function notify(error: unknown) {
  showToast(error instanceof Error && [c.date, c.load, c.missing, c.stale].includes(error.message) ? error.message : c.save, { tone: 'error' });
}

export function StepDraft({ habit, date, original, close, current, count }: {
  habit: Habit; date: string; original?: Step; close: () => void; current?: Step; count?: number;
}) {
  const owner = claimedAccountId() ?? '';
  const { colors } = useTheme();
  const [text, setText] = useState(original?.title ?? '');
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ title: string; op: string; step: string } | null>(null);
  const input = useRef<TextInputInstance>(null);
  const actions = useRef<ViewInstance>(null);
  const keyboard = useRevealInput(input, actions, count);
  const typed = useRef(text);
  const [baseline, refresh] = useState(original?.title);
  const conflict = original && baseline !== current?.title;
  // Adding keeps the input open for the next item; an empty submit or leaving it empty closes it.
  const adding = !original;
  const change = (next: string) => { typed.current = next; setText(next); };
  const save = async () => {
    const title = text.trim();
    if (busy || !owner) return;
    if (conflict && current) {
      refresh(current.title);
      return;
    }
    if (adding && !title) return close();
    if (!stepTitle(title)) return showToast(c.invalid, { tone: 'error' });
    if (attempt.current?.title !== title || (original && !current && attempt.current.step === original.id)) attempt.current = { title, op: uuid(), step: current?.id ?? uuid() };
    const { step, op } = attempt.current;
    setBusy(true);
    try {
      await commitStep(owner, habit, date, current ? { kind: 'rename', step, title }
        : { kind: 'add', step, title, name: habit.name }, { op, originalTitle: current?.title });
      if (!adding) return close();
      // Only after success: a retry of a failed save must reuse its op and step ids.
      attempt.current = null;
      setText(prior => {
        const next = prior.trim() === title ? '' : prior;
        typed.current = next;
        return next;
      });
      input.current?.focus();
    } catch (error) { notify(error); }
    finally { setBusy(false); }
  };
  return <View style={{ paddingHorizontal: space.sm }}>
    {conflict ? <Txt variant="meta">{c.stale} {current?.title}</Txt> : null}
    <TextInput ref={input} autoFocus value={text} onChangeText={change} editable={adding || !busy} placeholder={c.title}
      accessibilityLabel={c.title} placeholderTextColor={colors.textMuted} onSubmitEditing={save}
      submitBehavior={adding ? 'submit' : undefined} blurOnSubmit={Platform.OS === 'web' ? !adding : undefined}
      onFocus={keyboard.onFocus} onBlur={() => { keyboard.onBlur(); if (adding && !typed.current.trim()) close(); }}
      style={{ minHeight: 44, color: colors.text, borderBottomColor: colors.control, borderBottomWidth: 1 }} />
    <View ref={actions} style={styles.actions}>
      <Button kind="ghost" label={c.cancel} disabled={busy} onPress={close} />
      <Button kind="ghost" label={conflict ? current ? c.retry : c.asNew : c.submit} disabled={busy} onPress={save} />
    </View>
  </View>;
}

/**
 * Every item is done but the habit is not, as after a last tick made offline. Says so and offers the habit's own
 * check. Nothing is written until it is tapped.
 */
export function StepsUnrecorded({ habit, date }: { habit: Habit; date: string }) {
  const { data } = useHabitLogs(habit.id, false);
  const { setLog } = useHabitActions();
  const { pressBlocked } = useSortableRow();
  const logs = data && habitHistory(habit.id, date);
  if (!logs || !shouldCheckIn(true, habit, logs.find(log => log.log_date === date))) return null;
  const press = () => {
    if (pressBlocked()) return;
    const day = requireHabitDay(habit, date);
    // A second tap can land before the first one is drawn. It must not undo it.
    if (!day || day.todayLog) return;
    const { status, count, reaches } = nextCheckIn(habit, day.todayCount, day.progress);
    if (reaches) haptic.success();
    else haptic.light();
    setLog({ habitId: habit.id, date, status, count });
    showHabitUndoToast(checkInMessage(habit, day.progress, count, habitDateLabel(date, stepToday(habit))),
      () => { setLog({ habitId: habit.id, date, status: null, count: 0 }); }, reaches);
  };
  return <Pressable accessibilityRole="button" accessibilityLabel={`${c.unrecorded} ${checkInLabel(habit, false)}`}
    onPress={press} style={styles.line}>
    <Txt variant="small" tone="muted" style={{ flexShrink: 1 }}>{c.unrecorded}</Txt>
    <Txt variant="smallStrong" tone="accent">{c.record}</Txt>
  </Pressable>;
}

function Checklist({ habit, date, cap = 2, circle, full, readOnly, checksOnly, indented, steps, owner, header, dated }: Props & {
  steps: Step[]; owner: string;
}) {
  const { colors } = useTheme();
  const { pressBlocked } = useSortableRow();
  const attempts = useRef(new Map<string, Tap>());
  const [open, expand] = useState(false);
  const [menu, setMenu] = useState('');
  // An online last tick sends its own check-in (tapStep). Do not call it missing while that is on its way.
  const [sent, setSent] = useState(false);
  const newest = useRef<Tap>(null);
  const applying = useRef(false);
  const [draft, edit] = useState<{ step?: Step } | null>(null);
  const [confirm, remove] = useState<{ step: Step; rows: Step[] } | null>(null);
  const today = stepToday(habit);
  const disabled = !!(readOnly || habit.archived_at || date < habit.start_date || date > today);
  const editable = !disabled && !checksOnly && date === today;
  const pending = steps.filter(s => !s.checked);
  const expanded = full || open || !!draft;
  const shown = expanded ? steps : pending.slice(0, cap);
  const check = async (row: Step) => {
    if (pressBlocked()) return;
    const prior = attempts.current.get(row.id);
    const tap = checkboxIntent(prior, row, dated ? date : stepToday(habit), uuid);
    attempts.current.set(row.id, tap);
    newest.current = tap;
    setSent(tap.checked && onlineManager.isOnline() && steps.every(s => s.checked || s.id === row.id));
    try {
      const result = await tapStep(owner, habit, tap, prior === tap);
      if (attempts.current.get(row.id) === tap) attempts.current.delete(row.id);
      if (result.last && !draft) expand(false);
      setMenu('');
      if (!await result.checkIn && newest.current === tap) setSent(false);
    } catch (error) { notify(error); }
  };
  const apply = async (action: StepAction, expected?: Step[]) => {
    if (pressBlocked() || applying.current) return;
    applying.current = true;
    try {
      const { op } = await commitStep(owner, habit, date, action, { expected });
      if (action.kind === 'delete') {
        const undo = undoDelete(owner, habit, op);
        showToast(c.deleted, { actionLabel: c.undo, onAction: () => { haptic.light(); void undo().catch(notify); } });
      }
      // The menu is keyed by step id, so it follows a moved row for the next 위로/아래로 tap.
      if (action.kind !== 'move') setMenu('');
      remove(null);
    } catch (error) { notify(error); }
    finally { applying.current = false; }
  };
  const start = (step?: Step) => {
    if (pressBlocked()) return;
    edit({ step });
    setMenu('');
  };
  if (!steps.length && !full && !draft) return null;
  return <View style={[styles.rail, { borderColor: colors.border, marginLeft: full || circle ? space.xs : indented ? 56 : 32 }]}>
    {full ? <Txt variant="metaStrong" tone="muted">{c.list}</Txt> :
      <Pressable accessibilityRole="button" accessibilityLabel={c.fold(habit.name, !!expanded)}
        aria-expanded={!!expanded} style={styles.line}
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
          <Pressable accessibilityRole="checkbox" aria-checked={step.checked} aria-disabled={disabled} disabled={disabled}
            accessibilityLabel={c.check(date, habit.name, step.title)} style={[styles.line, { flex: 1 }]}
            onPress={() => check(step)}>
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
    {!disabled && !checksOnly && !sent && steps.length && !pending.length ? <StepsUnrecorded habit={habit} date={date} /> : null}
    {editable && draft ? <StepDraft habit={habit} date={date} original={draft.step} current={steps.find(s => s.id === draft.step?.id)} close={() => edit(null)} count={steps.length} />
      : editable && (expanded || !header) ? <Pressable accessibilityRole="button" onPress={() => start()} style={styles.line}>
        <Txt variant="small" tone="accent">{c.add}</Txt>
      </Pressable> : null}
    {confirm ? <ConfirmSheet visible title={c.confirm(confirm.step.title)} message={c.retained}
      onClose={() => remove(null)} onConfirm={() => apply({ kind: 'delete', step: confirm.step.id }, confirm.rows)} /> : null}
  </View>;
}

export const HabitSteps = memo(function HabitSteps(props: Props) {
  const owner = claimedAccountId() ?? '';
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour, props.habit.timezone);
  const date = props.dated ? props.date : today;
  const { steps, retry } = useSteps(owner, props.habit.id, date);
  return <>
    {!steps ? <Button kind="ghost" label={c.load + ' ' + c.retry} onPress={retry} />
      : <Checklist key={owner + props.habit.id + date} {...props} date={date} owner={owner} steps={steps} />}
    {props.divider ? <Divider inset={44} /> : null}
  </>;
});

const styles = StyleSheet.create({
  rail: { borderLeftWidth: 1.5, paddingLeft: space.md, marginRight: space.sm, marginBottom: space.sm },
  line: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' },
});
