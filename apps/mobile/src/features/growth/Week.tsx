import { useMutation, useMutationState, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Card, Chip, Divider, Row, Txt } from '@/components/ui';
import { claimedAccountId, flushPersistedClient, queryClient } from '@/data/client';
import { useHabitLogs, useHabits } from '@/data/habits';
import { keys, writes } from '@/data/keys';
import { type CompleteTaskVars, type CreateTaskVars, useTasks } from '@/data/tasks';
import { useAiPrefs } from '@/features/ai/prefs';
import { writingCopy } from '@/features/ai/writingCopy';
import { useMistakeStore } from '@/features/diary/store';
import { useSubmitShortcut } from '@/features/keyboard';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { accessGrowth } from '@/features/sync/storage';
import { taskLinks } from '@/features/tasks/taskLinks';
import { api } from '@/lib/api';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueDate, dueMinutes, formatTime, logicalDateForInstant, Temporal, weekdayName } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { nextOccurrence, type Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { Action, Field, SourcePicker, styles, useSaving } from './controls';
import { addDays, dayLabel, inWeek, type Journal } from './journal';
import { type Commitment, type Practice, weeksKey } from './model';
import { freeSlots, placeOnce, practiceTaskTitle, slotRange, type Slot } from './schedule';
import { Changed, current, update } from './state';

const { results } = writingCopy;
export type WeekDraft = { week: string; before?: Commitment; text?: string; practice: Practice };
type Props = { owner: string; close: () => void };

export function WeekEditor({ owner, draft, close, log, scheduled, today }: Props & {
  draft: WeekDraft; log: Journal; scheduled: (commitment: Commitment) => void; today: string;
}) {
  const { week, before } = draft;
  const [practice, assign] = useState(draft.practice);
  const [choosing, switchPractice] = useState(false);
  const [result, mark] = useState(before?.result);
  const [deleting, confirm] = useState(false);
  const end = addDays(week, 6);
  const past = end < today;
  const alternatives = log.practices.filter(p => !p.state && p.id !== practice.id);
  const [text, set] = useState(before?.text ?? draft.text ?? '');
  const [link, setLink] = useState(before?.link);
  const [more, expand] = useState(!!before?.link);
  const [id] = useState(uuid);
  const { saving, error, submit } = useSaving();
  const saturday = addDays(week, Temporal.PlainDate.from(week).dayOfWeek === 7 ? -1 : -2);
  const note = useMistakeStore().reviews[saturday]?.weeklyCommitment?.trim();
  const prior = log.weeks.find(v => v.week < week && v.practiceId === practice.id && !v.result);
  function save(place = false) {
    if (!text.trim()) return;
    void submit(async () => {
      const now = Date.now();
      const item: Commitment = { ...before, kind: 'week', week, practiceId: practice.id, text: text.trim(),
        createdAt: before?.createdAt ?? now, updatedAt: now, id: before?.id ?? id, link, result };
      if (!result) delete item.result;
      if (!link) delete item.link;
      await accessGrowth(owner, book => {
        if (!before && current(book.get(weeksKey + '/' + week)).items.length) throw new Changed();
        return update(book, before, item);
      });
      if (place) scheduled(item);
      else close();
    });
  }
  useSubmitShortcut(() => save(), { canSubmit: !!text.trim() && !saving });
  return (
    <View style={styles.stack}>
      {before && !past && alternatives.length ? <>
        <Row label={practice.name} icon="trending-up" detail="연습 바꾸기" onPress={() => switchPractice(!choosing)} />
        {choosing ? alternatives.map(p => <Row key={p.id} label={p.name} onPress={() => {
          assign(p);
          setLink(undefined);
          switchPractice(false);
        }} />) : null}
      </> : null}
      <Txt variant="smallStrong" tone="muted">{!before || past || !alternatives.length ? practice.name + ' · ' : ''}
        {dayLabel(week)} – {dayLabel(end)}</Txt>
      <Field label="이번 주에 하나만 해 본다면?" value={text} onChangeText={set} multiline autoFocus={!before} editable={!saving} />
      {!text && prior ? <Row icon="rotate-ccw" label="지난 다짐 이어서" detail={prior.text} detailBelow onPress={() => set(prior.text)} /> : null}
      {!text && note ? <Row icon="book-open" label="실수노트 다짐 가져오기" detail={note} detailBelow onPress={() => set(note)} /> : null}
      {before ? log.copies.map((v, i) => v.kind === 'week' && v.id === before.id ? (
        <Row key={i} label="다른 기기 기록" detail={v.text} detailBelow onPress={() => set(v.text)} />
      ) : null) : null}
      {past && before ? <View style={styles.wrap}>
        {(['done', 'some', 'closed'] as const).map(r => <Chip key={r} label={results[r]} selected={result === r}
          onPress={() => mark(r === result ? undefined : r)} />)}
      </View> : null}
      {!past && !before?.plan ? <Action label="습관·할 일 연결" open={more} onPress={() => expand(!more)} /> : null}
      {more && !past && !before?.plan ? <SourcePicker link={link} onChange={setLink}
        excluded={new Set([...log.links].filter(([, v]) => v.practice.id !== practice.id).map(([key]) => key))} /> : null}
      {error}
      <Button label={before ? '저장' : week > today ? '다음 주에 정하기' : '이번 주에 정하기'}
        loading={saving} disabled={!text.trim()} onPress={() => save()} />
      {!before?.plan && link?.kind !== 'task' && !past && !practice.state ? (
        <Button label="시간도 고르기" kind="ghost" disabled={!text.trim() || saving} onPress={() => save(true)} />
      ) : null}
      {before ? <>
        <Divider />
        <Row label="다짐 삭제" icon="trash-2" tone="danger" onPress={() => confirm(true)} />
        <ConfirmSheet visible={deleting} title="다짐을 삭제할까요?"
          message={before.plan ? '달력에 넣은 할 일은 그대로 남아요.' : undefined}
          onClose={() => confirm(false)} onConfirm={() => { void submit(async () => {
            await accessGrowth(owner, book => update(book, before, undefined));
            close();
          }); }} />
      </> : null}
    </View>
  );
}

function LinkedHabit({ item, id }: { item: Commitment; id: string }) {
  const { data } = useHabits();
  if (!data?.some(v => v.id === id && !v.archived_at)) {
    return <Txt variant="small" tone="muted">연결한 습관을 확인할 수 없어요.</Txt>;
  }
  return <HabitResult item={item} id={id} />;
}

function HabitResult({ item, id }: { item: Commitment; id: string }) {
  const { data } = useHabitLogs(id);
  const done = data?.some(v => v.status === 'completed' && v.count > 0 && inWeek(v.log_date, item.week)
    && Date.parse(v.created_at) >= (item.link?.since ?? item.createdAt));
  return <Row label={done ? '습관 기록 완료' : '연결한 습관'} icon={done ? 'check' : 'repeat'}
    onPress={() => router.push({ pathname: '/habit/[id]', params: { id } })} />;
}

function TaskResult({ item, id, schedule }: { item: Commitment; id: string; schedule: () => void }) {
  const { data: tasks, isLoading, refetch } = useTasks();
  const { timeFormat, dayStartHour } = usePersonalPrefs();
  const task = tasks?.find(v => v.id === id);
  const sinceMs = item.link?.kind === 'task' ? item.link.since : item.createdAt;
  const since = new Date(sinceMs).toISOString();
  const { data: done, isLoading: checking, refetch: refreshDone } = useQuery({ queryKey: [...keys.done, 'since', since],
    queryFn: () => api.completionsSince(since), enabled: !task || !!task.recurrence_rule,
    select: rows => rows.some(v => {
      if (v.task.id !== id || Date.parse(v.completed_at) < sinceMs) return false;
      const date = logicalDateForInstant(v.completed_at, v.task.timezone, dayStartHour);
      return !!date && inWeek(date.toString(), item.week);
    }) });
  const pending = useMutationState({ filters: { mutationKey: writes.completeTask, status: 'pending',
    predicate: m => (m.state.variables as CompleteTaskVars)?.id === id } });
  const day = task && dueDate(task);
  const at = task ? dueMinutes(task) : null;
  if (pending.length || (done && (!task || task.recurrence_rule))) return <Row label="할 일 완료" icon="check" />;
  if (task) return <Row icon="calendar" label={task.title} detail={day ? dayLabel(day.toString())
    + (at === null ? '' : ' · ' + formatTime(at, timeFormat)) : '날짜 없음'} detailBelow
    onPress={() => router.push({ pathname: '/task/[id]', params: { id } })} />;
  if (item.plan && !item.plan.queued) return <Action label="시간 다시 고르기" onPress={schedule} />;
  if (checking || isLoading) return <Txt variant="small" tone="muted">할 일 확인 중</Txt>;
  return <Row icon="refresh-cw" label="연결한 할 일을 확인할 수 없어요" detail="다시 확인" detailBelow
    onPress={() => { void refetch(); void refreshDone(); }} />;
}

export function WeekCard({ owner, practice, log, anchor, item, edit, schedule, history, select }: {
  owner: string; practice: Practice; log: Journal; anchor: string; item?: Commitment;
  edit: (value: WeekDraft) => void; schedule: (item: Commitment) => void; history: () => void; select: (id: string) => void;
}) {
  const [review, toggle] = useState(false);
  const { saving, error, submit } = useSaving();
  const assigned = item && log.byId.get(item.practiceId);
  const next = addDays(anchor, 7);
  const following = log.weeks.find(v => v.week === next);
  const taskId = item?.plan ? item.id : item?.link?.kind === 'task' ? item.link.id : undefined;
  function finish(before: Commitment, result?: Commitment['result']) {
    void submit(async () => {
      const updated = { ...before, updatedAt: Date.now(), result };
      await accessGrowth(owner, book => update(book, before, updated));
      toggle(false);
    });
  }
  return (
    <Card style={{ paddingVertical: 6 }}>
      <View style={styles.actionRow}>
        <Txt variant="section">이번 주 한 가지</Txt>
        {item && assigned ? <Action label="수정" onPress={() => edit({ week: item.week, practice: assigned, before: item })} />
          : !item && !practice.state ? <Action label="정하기" onPress={() => edit({ week: anchor, practice })} /> : null}
      </View>
      {item ? <>
        {assigned && assigned.id !== practice.id ? <Action label={assigned.name} onPress={() => select(assigned.id)} /> : null}
        {!assigned ? <Txt variant="small" tone="muted">연결한 연습을 확인할 수 없어요.</Txt> : null}
        <Txt variant="bodyStrong" style={{ marginBottom: 8 }}>{item.text}</Txt>
        {item.link?.kind === 'habit' ? <LinkedHabit item={item} id={item.link.id} /> : null}
        {taskId ? <TaskResult item={item} id={taskId} schedule={() => schedule(item)} /> : null}
        <Divider />
        <View style={styles.actionRow}>
          {!taskId && !item.result && assigned && !assigned.state ? <Action label="달력에 넣기" onPress={() => schedule(item)} /> : null}
          <Action label={item.result ? results[item.result] : '돌아보기'} onPress={() => toggle(!review)} open={review} />
        </View>
        {review && !saving ? <>
          <View style={styles.wrap}>
            {(['done', 'some', 'closed'] as const).map(r => <Chip key={r} label={results[r]} selected={item.result === r}
              onPress={() => finish(item, item.result === r ? undefined : r)} />)}
          </View>
          {!following && assigned ? <Action label="다음 주에 이어서" onPress={() => edit({ week: next, practice: assigned, text: item.text })} /> : null}
          {following ? <Row label="다음 주 한 가지" detail={following.text} detailBelow onPress={history} /> : null}
        </> : null}
        {error}
      </> : null}
      {log.weeks.length > (item ? 1 : 0) ? <Action label="다짐 모아보기" onPress={history} /> : null}
    </Card>
  );
}

export function WeekHistory({ log, edit }: { log: Journal; edit: (value: WeekDraft) => void }) {
  return <>{log.weeks.map(v => {
    const practice = log.byId.get(v.practiceId);
    return <Row key={v.id} label={v.text} detail={[dayLabel(v.week, true), practice?.name, v.result && results[v.result]].filter(Boolean).join(' · ')}
      detailBelow onPress={practice ? () => edit({ week: v.week, practice, before: v }) : undefined} />;
  })}</>;
}

function exists(id: string) {
  return !!queryClient.getQueryData<Task[]>(keys.tasks)?.some(t => t.id === id)
    || queryClient.isMutating({ mutationKey: writes.createTask, predicate: m => (m.state.variables as CreateTaskVars)?.id === id }) > 0;
}

export function CalendarPicker({ owner, item, close }: Props & { item: Commitment }) {
  const [minutes, choose] = useState<5 | 25>(item.plan?.minutes ?? 25);
  const [selected, select] = useState('');
  const minute = useMinute();
  const { data: tasks, isError, refetch } = useTasks();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const { dayStart, dayEnd } = useAiPrefs();
  const { mutate } = useMutation<Task, Error, CreateTaskVars>({ mutationKey: writes.createTask });
  const { error, saving, submit } = useSaving('일정이 바뀌었어요. 다시 골라 주세요.');
  const ready = taskLinks.useHydrated();
  const zone = deviceTimeZone();
  const window = useMemo(() => ({ dayStart, dayEnd, zone, startHour: dayStartHour }), [dayStart, dayEnd, dayStartHour, zone]);
  const latest = useRef(window);
  useLayoutEffect(() => { latest.current = window; }, [window]);
  const slots = useMemo(() => freeSlots(item.week, minutes, tasks, window,
    Temporal.Instant.fromEpochMilliseconds(minute * 60000), nextOccurrence), [item.week, minutes, tasks, window, minute]);
  const choice = selected ? slots.find(v => v.due === selected) : slots[0];
  function place(slot: Slot) {
    void submit(async () => {
      await placeOnce(item, slot, {
        write: change => accessGrowth(owner, change),
        exists,
        valid: () => {
          const state = queryClient.getQueryState<Task[]>(keys.tasks);
          if (owner !== claimedAccountId() || !ready || taskLinks.get()[item.id] || deviceTimeZone() !== zone
            || getPersonalPrefs().dayStartHour !== dayStartHour || state?.status !== 'success') return false;
          return freeSlots(item.week, slot.minutes, state.data, latest.current, Temporal.Now.instant(), nextOccurrence, slot).length > 0;
        },
        enqueue: mutate,
        flush: flushPersistedClient,
      });
      close();
      showToast('일정을 추가했어요.', { why: 'unseen' });
    });
  }
  return (
    <View style={styles.stack}>
      <Txt variant="heading">{practiceTaskTitle}</Txt>
      <View style={styles.wrap}>
        {([25, 5] as const).map(n => <Chip key={n} selected={n === minutes} label={n === 5 ? '5분만' : '25분'}
          onPress={() => { choose(n); select(''); }} />)}
      </View>
      {isError || !tasks ? <Row icon="refresh-cw" label="일정 다시 확인" onPress={() => { void refetch(); }} /> : (
        <>
          {!slots.length ? <Txt tone="muted">이번 주에 맞는 빈 시간이 없어요.</Txt> : null}
          {selected && !choice && slots.length ? <Txt tone="muted">빈 시간이 바뀌었어요.</Txt> : null}
          {slots.map(slot => <Row key={slot.due} icon={slot.due === choice?.due ? 'check-circle' : 'circle'}
            label={dayLabel(slot.day) + ' (' + weekdayName(Temporal.PlainDate.from(slot.day)) + ')'}
            detail={slotRange(slot, value => formatTime(value, timeFormat))}
            detailBelow radioChecked={slot.due === choice?.due} onPress={() => select(slot.due)} />)}
        </>
      )}
      {error}
      <Button label="일정 추가" icon="calendar" disabled={!choice || !ready || isError} loading={saving} onPress={() => choice && place(choice)} />
    </View>
  );
}
