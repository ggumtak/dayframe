import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Icon, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { bySchedule, useTaskIndex } from '@/data/tasks';
import { dayKindOn, withDayKind } from '@/features/dayType/model';
import { dayTypes, useDayKinds } from '@/features/dayType/store';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { planningDraftsSnapshot } from '@/features/sync/storage';
import { MAX_MIT_COUNT } from '@/features/tasks/mit';
import { applyDailyPriorities, DailyFocusChanged, getDailyFocus, useDailyFocus, useDailyFocusHydrated } from '@/features/tasks/mitStore';
import { deviceTimeZone, dueMinutes, formatTime, logicalDayStart, logicalToday, Temporal } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import { AcceptChanged, acceptPlanningDraft, type ApplyDeps, type ApplyResult } from './applyDraft';
import * as copy from './copy';
import { draftFocusToApply, draftKindToApply, draftTasksReady, type DraftItem, type FocusChoice, planningDraft, reconcileDraft } from './draft';
import type { PlanningDraft } from './extras';
import { buildPlanningReview } from './review';

// Drafts the owner chose to edit from this session: the full review stays open for them.
const editing = new Set<string>();
export const editingDraft = (owner: string, draft: PlanningDraft) => editing.has(owner + '\n' + draft.date + '\n' + draft.writeId);

const messages: Partial<Record<ApplyResult, string>> = {
  stale: copy.planningStale,
  changed: copy.confirmChanged,
  settled: copy.confirmSettled,
  needsKind: copy.confirmNeedsKind,
  needsFocus: copy.confirmNeedsFocus,
  failed: copy.confirmFailed,
};

/**
 * The compact morning confirmation of last night's draft: surviving priorities, the day type, today's schedule
 * and what changed overnight. One tap applies it once and finishes the morning; edit applies it and opens the full
 * review. Reconciled on every task, calendar or priority revision, and once more right before it is applied.
 */
export function ConfirmReview({ owner, date, draft, settled, finish, onEdit }: {
  owner: string;
  date: string;
  draft: PlanningDraft;
  /** The morning is settled already. undefined while unknown. */
  settled: boolean | undefined;
  /** The existing morning completion (habit log, then native settlement). False when it failed. */
  finish: () => Promise<boolean>;
  onEdit: () => void;
}) {
  const { colors } = useTheme();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const { tasks, isPending, isError } = useTaskIndex();
  const kinds = useDayKinds();
  const calendar = dayTypes.useValue();
  const calendarReady = dayTypes.useHydrated();
  const focus = useDailyFocus(date);
  const focusReady = useDailyFocusHydrated();
  const [choice, setChoice] = useState<string | null | undefined>(undefined);
  const [focusChoice, setFocusChoice] = useState<FocusChoice>();
  const [busy, setBusy] = useState<'accept' | 'edit'>();
  const [allSchedule, setAllSchedule] = useState(false);
  const saving = useRef(false);
  const tasksReady = draftTasksReady({ tasks, isPending, isError });
  const ready = tasksReady && calendarReady && focusReady;
  const review = useMemo(() => reconcileDraft(draft, tasks, kinds, { date, mitIds: focus.mitIds }, calendar),
    [draft, tasks, kinds, date, focus.mitIds, calendar]);
  const zone = deviceTimeZone();
  const schedule = useMemo(() => {
    const dayRef = logicalDayStart(Temporal.PlainDate.from(date), zone, dayStartHour).epochMilliseconds + 12 * 3_600_000;
    return buildPlanningReview(tasks, bySchedule, dayRef, dayStartHour, 0, []);
  }, [tasks, date, zone, dayStartHour]);
  // Latest values for the recheck right before applying, without re-creating the handlers.
  const latest = useRef({ tasks, kinds, settled });
  useEffect(() => { latest.current = { tasks, kinds, settled }; }, [tasks, kinds, settled]);
  const label = (id: string | null) => kinds.find(k => k.id === id)?.label ?? '';
  const kindToApply = draftKindToApply(review, choice);
  const shownKind = choice !== undefined ? choice : review.kind.state === 'missing' ? undefined : review.kind.draft;
  const newIds = new Set(review.newTimed);
  const focusToApply = draftFocusToApply(review, focusChoice);
  const titles = useMemo(() => new Map(tasks.map(task => [task.id, task.title])), [tasks]);

  async function apply(complete: boolean) {
    if (saving.current) return;
    saving.current = true;
    setBusy(complete ? 'accept' : 'edit');
    const deps: ApplyDeps = {
      // Null once the session moved to another account: the accept stops between its steps.
      owner: () => claimedAccountId() ?? undefined,
      today: () => logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString(),
      settled: () => latest.current.settled,
      draft: () => {
        const book = planningDraftsSnapshot(owner);
        return book ? planningDraft(book, date) ?? null : book;
      },
      review: () => reconcileDraft(draft, latest.current.tasks, latest.current.kinds,
        getDailyFocus(date), dayTypes.get()),
      commitKind: (day, kind, expected) => dayTypes.commit(prev => {
        // Another device set this day to something else since the review: never replace it unseen.
        if ((prev.kinds[day] ?? null) !== expected
          && dayKindOn(day, prev.kinds, prev.week, prev.custom, prev.hiddenBuiltins) !== kind) throw new AcceptChanged();
        return {
          ...prev,
          kinds: withDayKind(prev.kinds, day, kind, prev.week, logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString(),
            prev.custom, prev.hiddenBuiltins),
        };
      }),
      commitPriorities: (day, ids, expected) => applyDailyPriorities(day, ids, expected).catch((error: unknown) => {
        throw error instanceof DailyFocusChanged ? new AcceptChanged() : error;
      }),
      finish,
    };
    try {
      const result = await acceptPlanningDraft(owner, date, draft.writeId, review, { kind: choice, focus: focusChoice }, deps, complete);
      const message = messages[result];
      if (message && result === 'settled') showToast(message, { why: 'blocked' });
      else if (message) showToast(message, { tone: 'error' });
      if (result === 'ok' && !complete) {
        editing.add(owner + '\n' + draft.date + '\n' + draft.writeId);
        onEdit();
      }
    } finally {
      saving.current = false;
      setBusy(undefined);
    }
  }

  const timed = allSchedule ? schedule.timed : schedule.timed.slice(0, 3);
  return <>
    <Txt tone="muted" variant="small">{copy.confirmGuide}</Txt>
    <Card style={styles.card}>
      <Txt variant="bodyStrong">{copy.planningDayType}</Txt>
      <View style={styles.wrap}>
        <Chip label={copy.eveningCalendarKind(label(review.kind.calendar))} selected={shownKind === null}
          onPress={() => setChoice(null)} />
        {kinds.map(k => <Chip key={k.id} label={k.label} icon={k.icon} selected={shownKind === k.id}
          onPress={() => setChoice(k.id)} />)}
      </View>
      {kindToApply === 'needed' ? <Txt variant="small" tone="danger">{copy.eveningKindMissing}</Txt> : null}
      {choice === undefined && review.kind.state === 'conflict' && review.kind.manual
        ? <Txt variant="small" tone="muted">{copy.confirmKindConflict(label(review.kind.manual))}</Txt> : null}
    </Card>
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.planningPriorities}</Txt>
        <Txt tone="accent" variant="smallStrong" tabular>{review.ids.length} / {MAX_MIT_COUNT}</Txt>
      </View>
      {tasksReady ? review.items.map(item => <PriorityRow key={item.id} item={item} />)
        : <Txt variant="small" tone="muted">{isError ? copy.planningTaskError : copy.planningLoad}</Txt>}
      {!review.items.length ? <Txt variant="small" tone="muted">{copy.confirmNoPriorities}</Txt> : null}
      {review.focus.conflict ? <>
        <Txt variant="small" tone="danger">{copy.confirmFocusChoose}</Txt>
        <Txt variant="caption" tone="muted">
          {copy.confirmFocusToday} · {review.focus.before.map(id => titles.get(id) ?? copy.confirmMissingTask).join(', ')}
        </Txt>
        <View style={styles.wrap}>
          <Chip label={copy.confirmFocusKeepToday} selected={focusChoice === 'today'} onPress={() => setFocusChoice('today')} />
          <Chip label={copy.confirmFocusUseDraft} selected={focusChoice === 'draft'} onPress={() => setFocusChoice('draft')} />
        </View>
      </> : !review.ids.length && review.focus.before.length
        ? <Txt variant="small" tone="muted">{copy.confirmFocusKept}</Txt> : null}
    </Card>
    <Card style={styles.card}>
      <View style={styles.row}>
        <Txt variant="bodyStrong">{copy.planningSchedule}</Txt>
        {schedule.untimed ? <Txt tone="muted" variant="caption" tabular>{copy.planningUntimed(schedule.untimed)}</Txt> : null}
      </View>
      {timed.map(task => (
        <View key={task.id} style={styles.row}>
          <Txt variant="smallStrong" tone="accent" tabular>{formatTime(dueMinutes(task)!, timeFormat)}</Txt>
          <Txt variant="small" numberOfLines={2} style={{ flex: 1 }}>{task.title}</Txt>
          {newIds.has(task.id) ? <Icon name="plus-circle" size={14} color={colors.accentText} /> : null}
        </View>
      ))}
      {!schedule.timed.length && tasksReady ? <Txt variant="small" tone="muted">{copy.planningNoSchedule}</Txt> : null}
      {review.newTimed.length ? <Txt variant="caption" tone="accent">{copy.confirmNewTimed} · {review.newTimed.length}</Txt> : null}
      {schedule.timed.length > 3 ? <Chip label={allSchedule ? copy.planningLess : copy.planningMore(schedule.timed.length - 3)}
        onPress={() => setAllSchedule(!allSchedule)} style={styles.more} /> : null}
    </Card>
    <Button icon="check" label={copy.confirmAccept} onPress={() => void apply(true)}
      disabled={!!busy || !ready || kindToApply === 'needed' || focusToApply === 'needed' || settled !== false}
      loading={busy === 'accept'} />
    <Button kind="secondary" icon="edit-2" label={copy.confirmEdit} onPress={() => void apply(false)}
      disabled={!!busy || !ready || kindToApply === 'needed' || focusToApply === 'needed' || settled !== false}
      loading={busy === 'edit'} />
  </>;
}

function PriorityRow({ item }: { item: DraftItem }) {
  const { colors } = useTheme();
  const live = item.status === 'kept' || item.status === 'retimed';
  const title = item.task?.title ?? copy.confirmMissingTask;
  const note = !live ? copy.confirmDropped[item.status as keyof typeof copy.confirmDropped]
    : item.status === 'retimed' ? copy.confirmRetimed : item.edited ? copy.confirmEdited : undefined;
  return (
    <View style={styles.priority}>
      <Icon name={live ? 'check-circle' : 'minus-circle'} size={19} color={live ? colors.accent : colors.textFaint} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt numberOfLines={2} variant={live ? 'bodyStrong' : 'body'} tone={live ? undefined : 'muted'}
          style={live ? undefined : styles.dropped}>{title}</Txt>
        {note ? <Txt variant="caption" tone="muted">{note}</Txt> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm, padding: space.md },
  row: { flexDirection: 'row', gap: space.md, alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  priority: { flexDirection: 'row', gap: space.sm, alignItems: 'center', minHeight: 44, paddingVertical: space.xs },
  dropped: { textDecorationLine: 'line-through' },
  more: { alignSelf: 'flex-start' },
});
