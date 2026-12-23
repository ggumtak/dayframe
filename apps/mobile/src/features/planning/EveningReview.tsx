import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Divider, Icon, safeBack, Txt } from '@/components/ui';
import { bySchedule, useTaskIndex } from '@/data/tasks';
import { useDayKind, useDayKinds } from '@/features/dayType/store';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { accessPlanningDrafts, changePlanningDraftConflict } from '@/features/sync/storage';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { deviceTimeZone, dueMinutes, formatTime, logicalDayStart, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { uuid } from '@/lib/ids';
import { say, sayDone } from '@/lib/say';
import { nextOccurrence, type Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import * as copy from './copy';
import { DraftChanged, draftTasksReady, makePlanningDraft, planningDraft, putPlanningDraft, restoredDraft, tomorrowOf } from './draft';
import { MAX_DRAFT_PRIORITIES, type PlanningDraft } from './extras';
import { buildPlanningReview } from './review';
import { ScheduleFeedbackCard } from './ScheduleFeedbackCard';
import { useFinishPlanningRole } from './useFinishPlanningRole';
import { useDraftConflicts, usePlanningDraft } from './usePlanningDraft';
import { usePlanningRoles } from './usePlanningRoles';

const LEFTOVERS_SHOWN = 4;

type EveningProps = { owner: string; source: string; onEditingDay: (day?: string) => void };

/**
 * Evening planning for tomorrow (`/morning-plan?mode=evening`). Day type and priorities are proposals saved as a
 * draft, applied only by the morning confirmation. Moving a leftover to tomorrow is a real move, with undo.
 * Saving logs the evening habit for `source` once; re-editing never logs again.
 */
export function EveningReview({ owner, source, onEditingDay }: EveningProps) {
  const target = tomorrowOf(source);
  const { draft, blocked, error, retry } = usePlanningDraft(target);
  if (error) return <>
    <Txt tone="danger">{copy.planningError}</Txt>
    <Button label={copy.planningRetry} onPress={retry} />
  </>;
  if (blocked) return <Txt tone="muted">{copy.eveningBlocked}</Txt>;
  if (draft === undefined) return <Txt>{copy.planningLoad}</Txt>;
  // Unsaved choices belong to one account and one evening: a switch or a day rollover starts over.
  return <EveningEditor key={owner + '\n' + source} owner={owner} source={source} target={target} live={draft} onEditingDay={onEditingDay} />;
}

function EveningEditor({ owner, source, target, live, onEditingDay }: EveningProps & { target: string; live: PlanningDraft | null }) {
  const { colors } = useTheme();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const { tasks, byId, isPending, isError } = useTaskIndex();
  // Saving against a task list that never loaded would drop every priority of the draft.
  const tasksReady = draftTasksReady({ tasks, isPending, isError });
  const flow = useTaskFlow();
  const kinds = useDayKinds();
  const calendarKind = useDayKind(target);
  const { evening } = usePlanningRoles();
  const finishRole = useFinishPlanningRole();
  const copies = useDraftConflicts(owner, target, source);
  // The draft these choices started from. Another device's save shows as a notice, never as lost edits.
  const [start, setStart] = useState(live);
  const [kind, setKind] = useState<string | null>(live?.dayKind ?? null);
  const [picks, setPicks] = useState<readonly string[]>(live?.mitIds ?? []);
  const [busy, setBusy] = useState<'save' | 'skip'>();
  const [logPending, setLogPending] = useState(false);
  const [allLeft, setAllLeft] = useState(false);
  const [allSchedule, setAllSchedule] = useState(false);
  const saving = useRef(false);
  // This screen's own latest save, so its echo is never mistaken for another device's.
  const [ownWrite, setOwnWrite] = useState<string>();
  // A copy of the draft that is live right now is never shown as a separate version (an interrupted restore).
  const conflicts = useMemo(() => copies.filter(other => other.writeId !== live?.writeId), [copies, live?.writeId]);
  const zone = deviceTimeZone();
  const tomorrowDate = Temporal.PlainDate.from(target);
  const { leftovers, tomorrow } = useMemo(() => {
    const dayRef = logicalDayStart(Temporal.PlainDate.from(source), zone, dayStartHour).epochMilliseconds + 12 * 3_600_000;
    const today = buildPlanningReview(tasks, bySchedule, dayRef, dayStartHour, 0, []);
    return {
      leftovers: [...today.overdue, ...today.due],
      tomorrow: buildPlanningReview(tasks, bySchedule, dayRef, dayStartHour, 1, [], { date: target, next: nextOccurrence }),
    };
  }, [tasks, source, target, zone, dayStartHour]);
  // Only real open tasks due tomorrow can be priorities. A pick moved elsewhere drops out of the selection.
  const selected = useMemo(() => {
    const eligible = new Set(tomorrow.due.map(task => task.id));
    return picks.filter(id => eligible.has(id));
  }, [picks, tomorrow.due]);
  const kindActive = kind === null || kinds.some(k => k.id === kind);
  const changedElsewhere = (live?.writeId ?? null) !== (start?.writeId ?? null) && live?.writeId !== ownWrite;
  const calendarLabel = kinds.find(k => k.id === calendarKind)?.label ?? '';
  const eveningBound = evening.availability === 'live' && !!evening.id;

  const reload = () => {
    setStart(live);
    setKind(live?.dayKind ?? null);
    setPicks(live?.mitIds ?? []);
  };
  const toggle = (id: string) => {
    if (selected.includes(id)) setPicks(selected.filter(item => item !== id));
    else if (selected.length >= MAX_DRAFT_PRIORITIES) showToast(copy.planningFull, { why: 'blocked' });
    else setPicks([...selected, id]);
  };
  async function logEvening(): Promise<boolean> {
    if (!eveningBound || evening.status === 'done') return true;
    const result = await finishRole(source, 'evening', 'done', evening.id);
    // The hook already explained a failure. The draft is saved; only the habit log is retried.
    setLogPending(result !== 'ok');
    return result === 'ok';
  }
  async function save() {
    if (saving.current) return;
    saving.current = true;
    setBusy('save');
    try {
      const draft = makePlanningDraft({
        date: target, dayKind: kind !== null && kindActive ? kind : null,
        picks: selected.map(id => byId.get(id)).filter((task): task is Task => !!task?.due_at),
        updatedAt: new Date(), writeId: uuid(),
      });
      try {
        // Durable before anything else: the habit is logged only once the draft is on disk.
        setOwnWrite(draft.writeId);
        const book = await accessPlanningDrafts(owner, book => putPlanningDraft(book, draft, start?.writeId ?? null));
        setStart(planningDraft(book, target) ?? null);
      } catch (e) {
        showToast(e instanceof DraftChanged ? copy.eveningChanged : copy.eveningSaveFailed, { tone: 'error' });
        return;
      }
      if (!await logEvening()) return;
      showToast(copy.eveningSaved, { why: 'unseen' });
      safeBack();
    } finally {
      saving.current = false;
      setBusy(undefined);
    }
  }
  async function skip() {
    if (saving.current || !evening.id) return;
    saving.current = true;
    setBusy('skip');
    try {
      if (await finishRole(source, 'evening', 'skipped', evening.id) === 'ok') {
        sayDone(copy.eveningSkipped);
        safeBack();
      }
    } finally {
      saving.current = false;
      setBusy(undefined);
    }
  }
  async function restore(copyDraft: PlanningDraft) {
    if (saving.current) return;
    saving.current = true;
    try {
      const fresh = restoredDraft(copyDraft, new Date(), uuid());
      // Keep the replaced draft the same way first, so restoring is never a loss either. If the swap itself fails
      // (another save got there first), that copy goes again: it was never replaced.
      const added = !!live && !copies.some(other => other.writeId === live.writeId);
      if (live) await changePlanningDraftConflict(owner, live, true);
      setOwnWrite(fresh.writeId);
      let book;
      try {
        book = await accessPlanningDrafts(owner, book => putPlanningDraft(book, fresh, live?.writeId ?? null));
      } catch (e) {
        if (added && live) await changePlanningDraftConflict(owner, live, false).catch(() => {});
        throw e;
      }
      await changePlanningDraftConflict(owner, copyDraft, false);
      const kept = planningDraft(book, target) ?? null;
      setStart(kept);
      setKind(kept?.dayKind ?? null);
      setPicks(kept?.mitIds ?? []);
      say(copy.draftRestored);
    } catch (e) {
      showToast(e instanceof DraftChanged ? copy.eveningChanged : copy.eveningSaveFailed, { tone: 'error' });
    } finally {
      saving.current = false;
    }
  }

  const moveAll = () => {
    haptic.success();
    const undos = leftovers.map(task => flow.reschedule(task, tomorrowDate, undefined, { silent: true }));
    showToast(copy.eveningMovedAll(leftovers.length), { actionLabel: '실행 취소', onAction: () => { for (const undo of undos) undo(); } });
  };
  const visibleLeft = allLeft ? leftovers : leftovers.slice(0, LEFTOVERS_SHOWN);
  const timed = allSchedule ? tomorrow.timed : tomorrow.timed.slice(0, 3);
  return <>
    <Txt tone="muted" variant="small">{copy.eveningGuide}</Txt>
    <ScheduleFeedbackCard date={source} today={source} onEditingDay={onEditingDay} />
    {changedElsewhere ? <Card style={styles.card}>
      <Txt variant="smallStrong">{copy.eveningChanged}</Txt>
      <Chip label={copy.eveningReload} icon="refresh-cw" onPress={reload} style={styles.more} />
    </Card> : null}
    {conflicts.map(other => (
      <Card key={other.writeId} style={styles.card}>
        <Txt variant="smallStrong">{copy.draftConflictTitle}</Txt>
        <Txt variant="caption" tone="muted">{copy.draftConflictDetail(
          formatTime(minutesOf(other.updatedAt, zone), timeFormat), other.mitIds.length)}</Txt>
        <View style={styles.wrap}>
          <Chip label={copy.draftConflictRestore} onPress={() => void restore(other)} />
          <Chip label={copy.draftConflictDismiss} onPress={() => { void changePlanningDraftConflict(owner, other, false).catch(() => {}); }} />
        </View>
      </Card>
    ))}
    <Card style={styles.card}>
      <Txt variant="bodyStrong">{copy.eveningDayType}</Txt>
      <View style={styles.wrap}>
        <Chip label={copy.eveningCalendarKind(calendarLabel)} selected={kind === null} onPress={() => setKind(null)} />
        {kinds.map(k => <Chip key={k.id} label={k.label} icon={k.icon} selected={k.id === kind} onPress={() => setKind(k.id)} />)}
      </View>
      {!kindActive ? <Txt variant="small" tone="danger">{copy.eveningKindMissing}</Txt> : null}
    </Card>
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.eveningLeftovers}</Txt>
        {leftovers.length > 1 ? <Chip label={copy.eveningMoveAll(leftovers.length)} icon="arrow-right" onPress={moveAll} />
          : <Txt tone="muted" variant="caption" tabular>{leftovers.length}</Txt>}
      </View>
      <Txt variant="caption" tone="muted">{copy.eveningMoveHint}</Txt>
      {isPending ? <Txt variant="small" tone="muted">{copy.planningLoad}</Txt>
        : isError && !tasks.length ? <Txt variant="small" tone="muted">{copy.planningTaskError}</Txt>
          : !leftovers.length ? <Txt variant="small" tone="muted">{copy.eveningLeftoversNone}</Txt> : null}
      {visibleLeft.map(task => (
        <View key={task.id} style={styles.row}>
          <Txt variant="small" numberOfLines={2} style={{ flex: 1 }}>{task.title}</Txt>
          <Chip label={copy.eveningMoveTomorrow} icon="arrow-right" accessibilityLabel={copy.eveningMoveLabel(task.title)}
            onPress={() => { flow.reschedule(task, tomorrowDate); }} />
        </View>
      ))}
      {leftovers.length > LEFTOVERS_SHOWN ? <Chip label={allLeft ? copy.planningLess : copy.planningMore(leftovers.length - LEFTOVERS_SHOWN)}
        onPress={() => setAllLeft(!allLeft)} style={styles.more} /> : null}
    </Card>
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.eveningSchedule}</Txt>
        {tomorrow.untimed ? <Txt tone="muted" variant="caption" tabular>{copy.planningUntimed(tomorrow.untimed)}</Txt> : null}
      </View>
      {timed.map(task => (
        <View key={task.id} style={styles.row}>
          <Txt variant="smallStrong" tone="accent" tabular>{formatTime(dueMinutes(task)!, timeFormat)}</Txt>
          <Txt variant="small" numberOfLines={2} style={{ flex: 1 }}>{task.title}</Txt>
        </View>
      ))}
      {!tomorrow.timed.length && tasksReady ? <Txt variant="small" tone="muted">{copy.eveningNoSchedule}</Txt> : null}
      {tomorrow.timed.length > 3 ? <Chip label={allSchedule ? copy.planningLess : copy.planningMore(tomorrow.timed.length - 3)}
        onPress={() => setAllSchedule(!allSchedule)} style={styles.more} /> : null}
      {tomorrow.projected.length ? <>
        <Divider />
        <Txt variant="smallStrong" tone="muted">{copy.eveningRepeats}</Txt>
        <Txt variant="caption" tone="muted">{copy.eveningRepeatsHint}</Txt>
        {tomorrow.projected.map(task => (
          <View key={task.id} style={styles.row}>
            <Icon name="repeat" size={14} color={colors.textFaint} />
            <Txt variant="small" tone="muted" numberOfLines={1} style={{ flex: 1 }}>{task.title}</Txt>
          </View>
        ))}
      </> : null}
    </Card>
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.eveningPriorities}</Txt>
        <Txt tone="accent" variant="smallStrong" tabular>{selected.length} / {MAX_DRAFT_PRIORITIES}</Txt>
      </View>
      {tomorrow.choices.map(task => {
        const on = selected.includes(task.id);
        return <Pressable key={task.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
          accessibilityLabel={task.title} style={styles.priority} onPress={() => toggle(task.id)}>
          <Icon name={on ? 'check-circle' : 'circle'} size={19} color={on ? colors.accent : colors.textFaint} />
          <Txt style={{ flex: 1 }} numberOfLines={2} variant={on ? 'bodyStrong' : 'body'}>{task.title}</Txt>
        </Pressable>;
      })}
      {!tomorrow.choices.length && tasksReady ? <Txt variant="small" tone="muted">{copy.eveningNoChoices}</Txt> : null}
    </Card>
    {/* A retry saves again too, so choices changed since are kept. The same choices write nothing. */}
    <Button icon="check" label={logPending ? copy.eveningLogRetry : copy.eveningSave} onPress={() => void save()}
      disabled={!!busy || !tasksReady} loading={busy === 'save'} />
    {eveningBound && evening.status === 'pending' && !logPending ? <View style={styles.actions}>
      <Button kind="ghost" label={copy.eveningSkip} onPress={() => void skip()} disabled={!!busy}
        loading={busy === 'skip'} style={styles.action} />
    </View> : null}
  </>;
}

function minutesOf(iso: string, zone: string) {
  const time = Temporal.Instant.from(iso).toZonedDateTimeISO(zone);
  return time.hour * 60 + time.minute;
}

const styles = StyleSheet.create({
  card: { gap: space.sm, padding: space.md },
  row: { flexDirection: 'row', gap: space.md, alignItems: 'center', justifyContent: 'space-between', minHeight: 36 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  priority: { flexDirection: 'row', gap: space.sm, alignItems: 'center', minHeight: 44, paddingVertical: space.xs },
  more: { alignSelf: 'flex-start' },
  actions: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap' },
  action: { minHeight: 44, paddingHorizontal: space.sm },
});
