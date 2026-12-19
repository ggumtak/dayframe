import { useState } from 'react';
import { View } from 'react-native';

import { Button, Divider, IconButton, Txt } from '@/components/ui';
import { Field } from '@/features/growth/controls';
import { useTheme } from '@/theme';

import * as c from './copy';
import { changesForPlans, DEFAULT_READING_MINIMUM, firstReadingMonth, readingGoalEdits, READING_LIMITS } from './model';
import { type EditorProps, Notice, s } from './parts';
import { newStamp, useReadingSave } from './useReading';

export function GoalEditor({ owner, view, close }: EditorProps) {
  const { summary, day, plans } = view;
  const { error, saving, save } = useReadingSave(owner, day, close);
  const [target, setTarget] = useState(String(summary?.goal.targetBooks ?? 1));
  const [minimum, setMinimum] = useState(String(summary?.goal.minimumPages ?? DEFAULT_READING_MINIMUM));
  const [stopping, stop] = useState(false);
  const valid = (v: string, max: number) => /^\d{1,2}$/.test(v) && Number(v) > 0 && Number(v) <= max;
  const ready = valid(target, READING_LIMITS.books) && valid(minimum, READING_LIMITS.minimum);
  const { suggested, nextMonth } = firstReadingMonth(ready ? Number(target) : 1, day);
  const next = plans.find(p => p.month === nextMonth);
  const offer = ready && !summary && !next?.target && suggested < Number(target);
  const targetChanged = summary?.goal.targetBooks !== Number(target);
  const minimumChanged = summary?.goal.minimumPages !== Number(minimum);
  function commit(prorate: boolean) {
    const stamp = newStamp(day);
    const edit = stopping ? { target: null } : {
      ...(targetChanged && { target: Number(target) }),
      ...(minimumChanged && { minimum: Number(minimum) }),
    };
    void save(() => changesForPlans(view, readingGoalEdits(plans, stamp, edit, prorate)), view.pages);
  }

  if (stopping) return <>
    <Txt>{c.pauseConfirm}</Txt>
    {next?.target?.head.value ? <Txt tone="muted">{c.scheduled(next.target.head.value)}</Txt> : null}
    <Notice text={error} />
    <Button label={c.stop} loading={saving} onPress={() => commit(false)} />
    <Button label={c.cancel} kind="ghost" onPress={() => stop(false)} />
  </>;
  return <>
    <View style={s.row}>
      <Field style={s.flex} label={c.target} titled value={target} onChangeText={setTarget} maxLength={2}
        keyboardType="number-pad" selectTextOnFocus />
      <Field style={s.flex} label={c.minimum} titled value={minimum} onChangeText={setMinimum} maxLength={2}
        keyboardType="number-pad" selectTextOnFocus />
    </View>
    <Txt variant="small" tone="muted">{c.minNote}</Txt>
    {next?.target?.head.value ? <Txt variant="small" tone="muted">{c.scheduled(next.target.head.value)}</Txt> : null}
    <Notice text={error || (!ready ? c.goalError : '')} />
    {offer ? <>
      <Divider />
      <Txt variant="bodyStrong">{c.firstMonth}</Txt>
      <Button loading={saving} label={c.goalChoice(suggested, Number(target))} onPress={() => commit(true)} />
      <Button kind="secondary" disabled={saving} label={c.fullChoice(Number(target))} onPress={() => commit(false)} />
    </> : <Button label={c.save} loading={saving} disabled={!ready || (!targetChanged && !minimumChanged)}
      onPress={() => commit(false)} />}
    {summary ? <Button kind="ghost" label={c.pausePlan} onPress={() => stop(true)} /> : null}
  </>;
}

export function ReorderEditor({ owner, view, close }: EditorProps) {
  const { colors } = useTheme();
  const { error, saving, save } = useReadingSave(owner, view.day, close);
  const [queue, setQueue] = useState(() => view.active.slice(0, READING_LIMITS.order));
  const move = (from: number, to: number) => {
    const next = [...queue];
    next.splice(to, 0, ...next.splice(from, 1));
    setQueue(next);
  };
  return <>
    {queue.map((page, i) => {
      const name = page.edition.head.value.title;
      return <View key={page.id} style={[s.row, s.line]}>
        <Txt variant="small" tabular tone="muted">{i + 1}</Txt>
        <Txt style={s.flex} variant="bodyStrong">{name}</Txt>
        {i > 0 ? <IconButton name="arrow-up" color={colors.textMuted} label={c.up(name)} onPress={() => move(i, i - 1)} /> : null}
        {i < queue.length - 1 ? <IconButton name="arrow-down" color={colors.textMuted} label={c.down(name)} onPress={() => move(i, i + 1)} /> : null}
      </View>;
    })}
    <Notice text={error} />
    <Button label={c.reorderDone} loading={saving} disabled={queue.every((b, i) => view.active[i] === b)}
      onPress={() => save(() => changesForPlans(view,
        readingGoalEdits(view.plans, newStamp(view.day), { order: queue.map(b => b.id) }, false)), view.pages)} />
  </>;
}
