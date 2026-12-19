import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Divider, Header, Icon, IconButton, safeBack, Screen, Txt } from '@/components/ui';
import { bySchedule, useSubtaskProgress, useTaskIndex } from '@/data/tasks';
import { applyDayKindWithUndo } from '@/features/dayType/DayKindChip';
import { dayTypes, useDayKind, useDayKinds } from '@/features/dayType/store';
import * as copy from '@/features/planning/copy';
import { finishPlanning, type PlanningOutcome } from '@/features/planning/native';
import { reviewTasks } from '@/features/planning/review';
import { usePlanning } from '@/features/planning/usePlanning';
import { usePlanningDevice } from '@/features/planning/usePlanningDevice';
import { useFinishPlanningRole } from '@/features/planning/useFinishPlanningRole';
import { usePlanningRoles } from '@/features/planning/usePlanningRoles';
import { TodayPlans } from '@/features/reading/TodayPlans';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { MAX_MIT_COUNT } from '@/features/tasks/mit';
import { useDailyFocus } from '@/features/tasks/mitStore';
import { PlanDaySheet } from '@/features/tasks/PlanDaySheet';
import { deviceTimeZone, dueMinutes, formatTime, logicalDayStart, Temporal } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { CARD_INSET, space, useTheme } from '@/theme';

const openSettings = () => router.push('/settings/planning');

export default function MorningPlan() {
  const plan = usePlanning();
  const { date, owner, day, settings, error, retry } = plan;
  const { device, refresh } = usePlanningDevice(plan);
  // A bound morning habit owns achievement: done/skip write its log, then settle as before.
  const { morning } = usePlanningRoles();
  const habit = morning.availability === 'live';
  const finishRole = useFinishPlanningRole();
  const achieved = habit ? morning.status : day?.status;
  const [busy, setBusy] = useState<PlanningOutcome>();
  const saving = useRef(false);
  const pending = device?.status === 'RELEASE_PENDING';
  const release = pending || device?.status === 'ACTIVE' || device?.status === 'WAITING';
  async function finish(outcome: PlanningOutcome) {
    if (saving.current) return;
    saving.current = true;
    setBusy(outcome);
    try {
      if (habit && outcome !== 'release') {
        // Failures already explained by a toast with their recovery; retry never double-counts.
        const result = await finishRole(date, 'morning', outcome, morning.id);
        if (result === 'pending') await refresh();
        if (result !== 'ok') return;
        showToast(outcome === 'done' ? copy.planningComplete : copy.planningSkipped);
        safeBack();
        return;
      }
      const result = await finishPlanning(owner, date, outcome);
      if (result?.status === 'RELEASE_PENDING') {
        showToast(copy.planningPending, { tone: 'error' });
        await refresh();
        return;
      }
      showToast(outcome === 'release' ? copy.planningReleased : outcome === 'done' ? copy.planningComplete : copy.planningSkipped);
      safeBack();
    } catch {
      showToast(copy.planningError, { tone: 'error' });
    } finally {
      saving.current = false;
      setBusy(undefined);
    }
  }
  return (
    <Screen>
      <Header title={copy.planningShort} subtitle={date}
        left={<IconButton name="arrow-left" label={copy.planningBack} onPress={safeBack} />}
        right={<IconButton name="settings" label={copy.planningSettingsTitle} onPress={openSettings} />} />
      <ScrollView contentContainerStyle={styles.content}>
        {error ? <>
          <Txt tone="danger">{copy.planningError}</Txt>
          <Button label={copy.planningRetry} onPress={retry} />
        </> : !settings ? <Txt>{copy.planningLoad}</Txt> : !settings.enabled && !habit ? <>
          <Txt>{copy.planningOff}</Txt>
          <Button label={copy.planningSettingsTitle} onPress={openSettings} />
        </> : <>
          {habit && morning.name ? <Txt variant="bodyStrong">{morning.name}</Txt> : null}
          <Review key={date} date={date} />
          {achieved && achieved !== 'pending' ? <Txt tone="accent" variant="bodyStrong">
            {achieved === 'done' ? copy.planningComplete : copy.planningSkipped}</Txt> : null}
          {achieved !== 'done' ? <Button icon="check" label={copy.planningDone} onPress={() => finish('done')}
            disabled={!!busy} loading={busy === 'done'} /> : null}
          <View style={styles.actions}>
            {release ? <Button kind="ghost" label={copy.planningRelease} onPress={() => finish('release')}
              disabled={!!busy} loading={busy === 'release'} style={styles.action} /> : null}
            {!achieved || achieved === 'pending' ? <Button kind="ghost" label={copy.planningSkip} onPress={() => finish('skipped')}
              disabled={!!busy} loading={busy === 'skipped'} style={styles.action} /> : null}
          </View>
        </>}
        {pending ? <Pressable accessibilityRole="button" onPress={openSettings}><Txt tone="danger">{copy.planningPending}</Txt></Pressable> : null}
      </ScrollView>
    </Screen>
  );
}

function Review({ date }: { date: string }) {
  const { colors } = useTheme();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const { tasks, roots, isLoading, isError } = useTaskIndex();
  const { progress } = useSubtaskProgress();
  const kinds = useDayKinds();
  const kind = useDayKind(date);
  const hydrated = dayTypes.useHydrated();
  const focus = useDailyFocus(date);
  const [triage, setTriage] = useState(false);
  const [all, setAll] = useState(false);
  const [schedule, setSchedule] = useState(false);
  const zone = deviceTimeZone();
  const { overdue, yesterday, timed, untimed, choices } = useMemo(() => {
    // Use the same midpoint as Today so both agree for tasks in other time zones.
    const dayRef = logicalDayStart(Temporal.PlainDate.from(date), zone, dayStartHour).epochMilliseconds + 12 * 3_600_000;
    return reviewTasks(tasks, bySchedule, dayRef, dayStartHour, focus.mitIds);
  }, [tasks, date, zone, dayStartHour, focus.mitIds]);
  const visible = all ? choices : choices.filter((task, i) => i < 3 || focus.isMit(task.id));
  return <>
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.planningDayType}</Txt>
        <View style={styles.kinds}>
          {kinds.map(k => <Chip key={k.id} label={k.label} icon={k.icon} selected={k.id === kind} disabled={!hydrated}
            onPress={() => { if (kind !== k.id) applyDayKindWithUndo(date, k.id); }} />)}
          {!kinds.length ? <IconButton name="settings" label={copy.planningDayType} onPress={() => router.push('/settings/today')} /> : null}
        </View>
      </View>
      <Divider />
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 3 }}>
          <Txt variant="bodyStrong">{copy.planningPast}</Txt>
          <Txt variant="small" tone="muted">{isLoading ? copy.planningLoad : isError && !tasks.length ? copy.planningTaskError
            : overdue.length ? copy.planningPastCount(yesterday, overdue.length - yesterday) : copy.planningClear}</Txt>
        </View>
        {overdue.length ? <Chip label={copy.planningTriage} icon="arrow-right" onPress={() => setTriage(true)} /> : null}
      </View>
    </Card>
    {/* 2b — Today's plans. */}
    <TodayPlans day={date} />
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.planningSchedule}</Txt>
        {untimed ? <Txt tone="muted" variant="caption" tabular>{copy.planningUntimed(untimed)}</Txt> : null}
      </View>
      {(schedule ? timed : timed.slice(0, 3)).map(task => (
        <Pressable key={task.id} accessibilityRole="button" style={styles.row}
          onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })}>
          <Txt variant="smallStrong" tone="accent" tabular>{formatTime(dueMinutes(task)!, timeFormat)}</Txt>
          <Txt variant="small" numberOfLines={2} style={{ flex: 1 }}>{task.title}</Txt>
        </Pressable>
      ))}
      {!timed.length && !isLoading ? <Txt variant="small" tone="muted">{copy.planningNoSchedule}</Txt> : null}
      {timed.length > 3 ? <Chip label={schedule ? copy.planningLess : copy.planningMore(timed.length - 3)}
        onPress={() => setSchedule(!schedule)} style={styles.more} /> : null}
    </Card>
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.planningPriorities}</Txt>
        <Txt tone="accent" variant="smallStrong" tabular>{focus.mitIds.length} / {MAX_MIT_COUNT}</Txt>
      </View>
      <View>
        {visible.map(task => {
          const selected = focus.isMit(task.id);
          return <Pressable key={task.id} accessibilityRole="checkbox" accessibilityState={{ checked: selected }}
            accessibilityLabel={task.title} style={styles.priority} onPress={() => {
              if (focus.toggleMit(task.id).full) showToast(copy.planningFull);
            }}>
            <Icon name={selected ? 'check-circle' : 'circle'} size={19} color={selected ? colors.accent : colors.textFaint} />
            <Txt style={{ flex: 1 }} numberOfLines={2} variant={selected ? 'bodyStrong' : 'body'}>{task.title}</Txt>
          </Pressable>;
        })}
        {!choices.length ? <Txt variant="small" tone="muted">{copy.planningEmpty}</Txt> : null}
        {(all || visible.length < choices.length) ? <Chip label={all ? copy.planningLess : copy.planningMore(choices.length - visible.length)}
          onPress={() => setAll(!all)} style={styles.more} /> : null}
      </View>
    </Card>
    <PlanDaySheet visible={triage} onClose={() => setTriage(false)} overdue={overdue} allOpen={tasks}
      openRoots={roots} subtaskProgress={progress} initialTab="overdue" />
  </>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: CARD_INSET, paddingVertical: space.sm, gap: space.md, paddingBottom: space.xxl },
  card: { gap: space.sm, padding: space.md },
  row: { flexDirection: 'row', gap: space.md, alignItems: 'center', justifyContent: 'space-between' },
  kinds: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, justifyContent: 'flex-end' },
  priority: { flexDirection: 'row', gap: space.sm, alignItems: 'center', minHeight: 44, paddingVertical: space.xs },
  more: { alignSelf: 'flex-start' },
  actions: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap' },
  action: { minHeight: 44, paddingHorizontal: space.sm },
});
