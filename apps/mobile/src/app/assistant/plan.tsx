import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Button, Chip, EmptyState, Icon, Loading, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { useTasks } from '@/data/tasks';
import { type AiResult, runAi } from '@/features/ai/client';
import { AiErrorView, AiLoading, AiScreen, formatClockMinutes, KeyGate, NoteCard, TimeStepper, Toggle, UsageLine } from '@/features/ai/components';
import {
  blockChanges, type CheckedPlan, checkPlan, collectCandidates, type PlanTargetDay, planWindowForDay,
} from '@/features/ai/plan';
import { setAiPrefs, useAiPrefs } from '@/features/ai/prefs';
import { PLAN_SYSTEM, planUser } from '@/features/ai/prompts';
import { planSchema, type RawPlan } from '@/features/ai/schemas';
import { formatKoreanDate, formatTimeRange, nowContext, roundUp } from '@/features/ai/time';
import { useAiRequest } from '@/features/ai/useAiRequest';
import { feedbackContext } from '@/features/planning/feedbackContext';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { placementClock, placementFits } from '@/features/tasks/placement';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { occurrenceBack } from '@/features/tasks/scheduleUndo';
import { usePlacementGuard } from '@/features/tasks/usePlacementGuard';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { deviceTimeZone, formatDurationMinutes, formatTime, instantFor, logicalToday, sameInstant, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { TaskPatch } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

const PLAN_CHANNEL = 'plan';
const EMPTY_ID_SET: ReadonlySet<string> = new Set();

interface CachedPlanContext {
  targetDay: PlanTargetDay;
  date: string;
  zone: string;
  result: AiResult<RawPlan> | null;
  checked: CheckedPlan | null;
}

let cachedPlanContext: CachedPlanContext | null = null;

registerAccountStoreReset(() => {
  cachedPlanContext = null;
});

/** 하루 계획: open tasks laid out into the day window; "적용" sets their times, with one undo. */
export default function Plan() {
  const { colors } = useTheme();
  const zone = deviceTimeZone();
  const { timeFormat, dayStartHour } = usePersonalPrefs();
  const { data: tasks, isPending } = useTasks();
  const flow = useTaskFlow();
  const mayPlace = usePlacementGuard();
  const prefs = useAiPrefs();
  const [writingOwner, setWritingOwner] = useState<string | null>(null);
  const shareWriting = !!writingOwner && writingOwner === claimedAccountId();
  const request = useAiRequest<RawPlan>(PLAN_CHANNEL);
  const { state } = request;
  const currentResult = state.status === 'done' ? state.result : null;
  const [selectedDay, setSelectedDay] = useState<PlanTargetDay>(() => (
    state.status !== 'idle' && cachedPlanContext ? cachedPlanContext.targetDay : 'today'
  ));
  const [skippedState, setSkippedState] = useState<{ result: AiResult<RawPlan> | null; ids: Set<string> }>({
    result: null, ids: new Set(),
  });
  const [postponedState, setPostponedState] = useState<{ result: AiResult<RawPlan> | null; ids: Set<string> }>({
    result: null, ids: new Set(),
  });
  const [windowControlsState, setWindowControlsState] = useState<{ result: AiResult<RawPlan> | null; open: boolean }>({
    result: null, open: false,
  });

  const targetDay: PlanTargetDay = state.status !== 'idle' && cachedPlanContext ? cachedPlanContext.targetDay : selectedDay;
  const plan: CheckedPlan | null = currentResult && cachedPlanContext?.result === currentResult ? cachedPlanContext.checked : null;
  const skipped = skippedState.result === currentResult ? skippedState.ids : EMPTY_ID_SET;
  const postponedIds = postponedState.result === currentResult ? postponedState.ids : EMPTY_ID_SET;
  const windowControlsOpen = windowControlsState.result === currentResult ? windowControlsState.open : false;

  const setSkipped = (updater: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    setSkippedState((prev) => {
      const base = prev.result === currentResult ? prev.ids : new Set<string>();
      const next = typeof updater === 'function' ? updater(base) : updater;
      return { result: currentResult, ids: next };
    });
  };
  const setPostponedIds = (updater: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    setPostponedState((prev) => {
      const base = prev.result === currentResult ? prev.ids : new Set<string>();
      const next = typeof updater === 'function' ? updater(base) : updater;
      return { result: currentResult, ids: next };
    });
  };
  const setWindowControlsOpen = (updater: boolean | ((prev: boolean) => boolean)) => {
    setWindowControlsState((prev) => {
      const base = prev.result === currentResult ? prev.open : false;
      const next = typeof updater === 'function' ? updater(base) : updater;
      return { result: currentResult, open: next };
    });
  };

  const [nowInstant, setNowInstant] = useState(() => Temporal.Now.instant());
  const now = useMemo(() => nowContext(nowInstant, zone, dayStartHour), [nowInstant, zone, dayStartHour]);
  const logicalTodayDate = useMemo(() => logicalToday(zone, dayStartHour, nowInstant), [zone, dayStartHour, nowInstant]);
  const planDate = useMemo(
    () => (targetDay === 'tomorrow' ? logicalTodayDate.add({ days: 1 }) : logicalTodayDate),
    [logicalTodayDate, targetDay],
  );
  const earliest = Math.max(prefs.dayStart, dayStartHour * 60);
  const candidates = useMemo(
    () => collectCandidates(tasks ?? [], nowInstant, 40, dayStartHour, targetDay)
      .filter(candidate => candidate.fixedMinutes !== null || mayPlace(candidate.task, planDate)),
    [tasks, nowInstant, dayStartHour, targetDay, mayPlace, planDate],
  );
  const span = useMemo(
    () => targetDay === 'today' && placementClock(planDate, zone, dayStartHour, nowInstant) === null
      ? null : planWindowForDay(earliest, prefs.dayEnd, now.minutes + 1, targetDay),
    [earliest, prefs.dayEnd, now.minutes, targetDay, planDate, zone, dayStartHour, nowInstant],
  );
  const liveOpenById = useMemo(
    () => new Map((tasks ?? []).filter((task) => !task.completed_at).map((task) => [task.id, task])),
    [tasks],
  );

  // When today's remaining time drops under 15m, compute a concrete extension target if before 24:00.
  const extendedEnd = Math.min(24 * 60, Math.max(prefs.dayEnd + 60, roundUp(now.minutes + 60, 30)));
  const canExtendToday = targetDay === 'today'
    && prefs.dayEnd < 24 * 60
    && extendedEnd - Math.max(prefs.dayStart, roundUp(now.minutes, 5)) >= 15;

  const switchTargetDay = (next: PlanTargetDay) => {
    if (next === targetDay) return;
    haptic.tap();
    cachedPlanContext = null;
    request.cancel();
    setSelectedDay(next);
    setSkippedState({ result: null, ids: new Set() });
    setPostponedState({ result: null, ids: new Set() });
    setWindowControlsState({ result: null, open: false });
    setNowInstant(Temporal.Now.instant());
  };

  const propose = async (overrideDay?: PlanTargetDay, overrideEnd?: number) => {
    const day = overrideDay ?? targetDay;
    const end = overrideEnd ?? prefs.dayEnd;
    const instant = Temporal.Now.instant();
    setNowInstant(instant);
    const currentNow = nowContext(instant, zone, dayStartHour);
    const dateForPlan = logicalToday(zone, dayStartHour, instant).add({ days: day === 'tomorrow' ? 1 : 0 });
    const asked = collectCandidates(tasks ?? [], instant, 40, dayStartHour, day)
      .filter(candidate => candidate.fixedMinutes !== null || mayPlace(candidate.task, dateForPlan));
    const askedWindow = day === 'today' && placementClock(dateForPlan, zone, dayStartHour, instant) === null
      ? null : planWindowForDay(earliest, end, currentNow.minutes + 1, day);
    if (!asked.length) {
      showToast(day === 'tomorrow' ? '내일 일정에 넣을 할 일이 없어요.' : '오늘 일정에 넣을 할 일이 없어요.', { why: 'blocked' });
      return;
    }
    if (!askedWindow) {
      setWindowControlsOpen(true);
      showToast('오늘 남은 시간이 부족해요. 끝나는 시간을 늘리거나 내일 계획을 세워 보세요.', { why: 'blocked' });
      return;
    }
    setSelectedDay(day);
    setSkippedState({ result: null, ids: new Set() });
    setPostponedState({ result: null, ids: new Set() });
    const targetDateLabel = day === 'tomorrow' ? `${dateForPlan.toString()} (내일)` : undefined;
    cachedPlanContext = { targetDay: day, date: dateForPlan.toString(), zone, result: null, checked: null };
    const owner = claimedAccountId();
    setWritingOwner(null);
    await request.run(async (signal) => {
      const feedback = shareWriting && owner && owner === writingOwner ? await feedbackContext(owner, currentNow.date) : [];
      if (owner !== claimedAccountId()) throw new Error('Account changed');
      const res = await runAi({
        feature: 'plan', system: PLAN_SYSTEM, user: planUser(currentNow, askedWindow, asked, targetDateLabel, { shareWriting, feedback }),
        schema: planSchema(asked.map((candidate) => candidate.id)), effort: 'medium', signal,
      });
      cachedPlanContext = { targetDay: day, date: dateForPlan.toString(), zone, result: res, checked: checkPlan(res.data, asked, askedWindow) };
      return res;
    });
  };

  const chosen = useMemo(
    () => plan?.blocks.filter((block) => !skipped.has(block.candidate.id) && liveOpenById.has(block.candidate.id)) ?? [],
    [plan, skipped, liveOpenById],
  );
  const changing = useMemo(
    () => chosen.filter((block) => blockChanges(block).time || blockChanges(block).duration),
    [chosen],
  );
  const movableLeftOut = useMemo(
    () => (plan?.leftOut ?? []).filter(({ candidate }) => liveOpenById.has(candidate.id) && !postponedIds.has(candidate.id)),
    [plan, liveOpenById, postponedIds],
  );

  const matchesPlanDay = (instant: Temporal.Instant) => {
    const date = logicalToday(zone, dayStartHour, instant).add({ days: targetDay === 'tomorrow' ? 1 : 0 });
    if (date.equals(planDate) && cachedPlanContext?.date === date.toString() && cachedPlanContext.zone === zone) return true;
    showToast('날짜가 바뀌었어요. 계획을 다시 세워 주세요.', { why: 'blocked' });
    return false;
  };

  const apply = () => {
    if (!changing.length) return;
    const date = planDate;
    const instant = Temporal.Now.instant();
    if (!matchesPlanDay(instant)) return;
    if (changing.some(block => {
      const task = block.candidate.task;
      return !mayPlace(task, date)
        || !placementFits(date, block.start, task.duration_minutes ?? block.minutes, zone, dayStartHour, instant);
    })) {
      showToast('시간이나 먼저 끝낼 일이 바뀌었어요. 계획을 다시 세워 주세요.', { why: 'blocked' });
      return;
    }
    const undo: (() => void)[] = [];
    let appliedCount = 0;
    for (const block of changing) {
      const task = liveOpenById.get(block.candidate.id);
      if (!task) continue;
      const { time, duration } = blockChanges(block);
      const dueAt = instantFor(date, block.start, zone);
      let didUpdate = false;
      if (time && task.recurrence_rule && task.due_at) {
        // Backend `taskPatch` validates `preserve_recurrence` as a strict object without `duration_minutes`,
        // so only emit the occurrence move when the target instant actually differs.
        if (!sameInstant(task.due_at, dueAt)) {
          flow.update(task.id, { due_at: dueAt, expected_due_at: task.due_at, preserve_recurrence: true });
          const back = occurrenceBack({ due_at: task.due_at, occurrence_at: task.occurrence_at }, dueAt);
          undo.push(() => back.forEach(patch => flow.update(task.id, patch)));
          didUpdate = true;
        }
      }
      const patch: TaskPatch = {};
      const back: TaskPatch = {};
      if (time && !task.recurrence_rule) {
        Object.assign(patch, { due_at: dueAt, all_day: false });
        Object.assign(back, { due_at: task.due_at, all_day: task.all_day });
      }
      if (duration) {
        patch.duration_minutes = block.minutes;
        back.duration_minutes = task.duration_minutes;
      }
      if (Object.keys(patch).length) {
        flow.update(task.id, patch);
        undo.push(() => flow.update(task.id, back));
        didUpdate = true;
      }
      if (didUpdate) appliedCount += 1;
    }
    if (!appliedCount) {
      showToast('적용할 수 있는 할 일이 없어요.', { why: 'blocked' });
      return;
    }
    haptic.success();
    showToast(`할 일 ${appliedCount}개의 일정을 적용했어요.`, {
      actionLabel: '실행 취소', onAction: () => undo.forEach((step) => step()),
    });
    cachedPlanContext = null;
    request.reset();
    router.dismissTo({ pathname: '/', params: { day: date.toString(), at: String(Date.now()) } });
  };

  const postponeLeftOut = () => {
    if (!movableLeftOut.length || !matchesPlanDay(Temporal.Now.instant())) return;
    const nextDay = planDate.add({ days: 1 });
    const undos: (() => void)[] = [];
    const movedIds: string[] = [];
    for (const { candidate } of movableLeftOut) {
      const live = liveOpenById.get(candidate.id);
      if (!live) continue;
      undos.push(flow.reschedule(live, nextDay, undefined, { silent: true }));
      movedIds.push(live.id);
    }
    if (!movedIds.length) return;
    setPostponedIds((prev) => new Set([...prev, ...movedIds]));
    haptic.success();
    const dayWord = targetDay === 'today' ? '내일' : '다음 날';
    showToast(`제외된 ${movedIds.length}개를 ${dayWord}로 미뤘어요.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        undos.forEach((undo) => undo());
        setPostponedIds((prev) => {
          const next = new Set(prev);
          movedIds.forEach((id) => next.delete(id));
          return next;
        });
      },
    });
  };

  const preview = state.status === 'done' && plan;

  const noRoomRecovery = !span && targetDay === 'today' ? (
    <View style={[styles.recoveryBox, { backgroundColor: colors.surfaceMuted }]}>
      <View style={styles.recoveryHead}>
        <Icon name="moon" size={16} color={colors.textMuted} />
        <Txt variant="small" style={{ flex: 1 }}>
          오늘 남은 시간이 부족해요. 끝나는 시간을 늘리거나 내일 계획을 세울 수 있어요.
        </Txt>
      </View>
      <View style={styles.recoveryActions}>
        {canExtendToday ? (
          <Chip
            icon="clock"
            label={`${formatClockMinutes(extendedEnd, timeFormat)}까지 늘리기`}
            onPress={() => {
              setAiPrefs({ dayEnd: extendedEnd });
              if (preview) void propose('today', extendedEnd);
            }}
          />
        ) : null}
        <Chip
          icon="sunrise"
          label="내일 계획 세우기"
          onPress={() => switchTargetDay('tomorrow')}
        />
      </View>
    </View>
  ) : null;

  const footer = state.status === 'loading' || state.status === 'error' ? undefined : preview ? (
    <View style={styles.footer}>
      {span ? (
        <Button label="다시 만들기" kind="secondary" icon="refresh-cw" onPress={() => void propose()} style={styles.footerButton} />
      ) : (
        <Button label="내일 계획" kind="secondary" icon="sunrise" onPress={() => switchTargetDay('tomorrow')} style={styles.footerButton} />
      )}
      <Button label={changing.length ? `적용 (${changing.length})` : '바꿀 항목 없음'} icon="check" disabled={!changing.length} onPress={apply} style={styles.footerButton} />
    </View>
  ) : !candidates.length || !span ? undefined : (
    <Button label={targetDay === 'tomorrow' ? '내일 계획 세우기' : '계획 세우기'} leading={<AiIcon size={16} color={colors.onAccent} />} onPress={() => void propose()} />
  );

  let body;
  if (isPending) body = <Loading />;
  else if (state.status === 'loading') {
    body = (
      <AiLoading
        message={targetDay === 'tomorrow' ? '내일 일정에 할 일을 넣고 있어요.' : '오늘 남은 시간에 할 일을 넣고 있어요.'}
        onCancel={() => {
          cachedPlanContext = null;
          request.cancel();
        }}
      />
    );
  } else if (state.status === 'error') {
    body = (
      <AiErrorView
        kind={state.kind}
        detail={state.detail}
        onRetry={() => void propose()}
        secondaryAction={{
          label: '시간 설정으로 돌아가기',
          onPress: () => {
            cachedPlanContext = null;
            request.reset();
          },
        }}
      />
    );
  } else if (preview) {
    const showWindowControls = windowControlsOpen || !span;
    body = (
      <>
        {plan.note ? <NoteCard icon="sun">{plan.note}</NoteCard> : null}

        {/* Inline time-window control directly accessible on preview */}
        <View style={[styles.windowCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showWindowControls ? '활동 시간 접기' : '활동 시간 조정'}
            accessibilityState={{ expanded: showWindowControls }}
            onPress={() => {
              haptic.tap();
              setWindowControlsOpen((prev) => !prev);
            }}
            style={styles.windowHeader}>
            <Icon name="clock" size={14} color={colors.textMuted} />
            <Txt variant="small" tone="muted" tabular style={{ flex: 1 }}>
              {`${targetDay === 'tomorrow' ? '내일' : '오늘'} · ${formatClockMinutes(prefs.dayStart, timeFormat)}–${formatClockMinutes(prefs.dayEnd, timeFormat)}`}
            </Txt>
            <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>
              {showWindowControls ? '접기' : '시간 조정'}
            </Txt>
            <Icon name={showWindowControls ? 'chevron-up' : 'chevron-down'} size={14} color={colors.accentText} />
          </Pressable>
          {showWindowControls ? (
            <View style={{ gap: space.sm, marginTop: space.sm }}>
              <TimeStepper label="시작 시간" value={prefs.dayStart} min={0} max={prefs.dayEnd - 60} onChange={(dayStart) => setAiPrefs({ dayStart })} />
              <TimeStepper label="끝나는 시간" value={prefs.dayEnd} min={prefs.dayStart + 60} max={24 * 60} onChange={(dayEnd) => setAiPrefs({ dayEnd })} />
              {noRoomRecovery}
              {span ? (
                <Button
                  label="이 시간으로 다시 만들기"
                  kind="secondary"
                  icon="refresh-cw"
                  onPress={() => void propose()}
                  style={{ minHeight: 40 }}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        {plan.blocks.length ? <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ marginTop: space.sm }}>일정</Txt> : null}
        {plan.blocks.map((block) => {
          const alive = liveOpenById.has(block.candidate.id);
          // Nothing to save for this one: it is not a choice, and the boxes then add up to the number on 적용.
          const changes = blockChanges(block);
          const keeps = alive && !changes.time && !changes.duration;
          const on = alive && (keeps || !skipped.has(block.candidate.id));
          return (
            <View key={block.candidate.id} style={[styles.block, { borderBottomColor: colors.border, opacity: on ? 1 : 0.5 }]}>
              {keeps ? <View style={styles.keeps}><Icon name="lock" size={14} color={colors.textFaint} /></View> : <Toggle
                on={on} label={`${block.candidate.title} 포함`}
                onPress={() => {
                  if (!alive) return;
                  setSkipped((current) => {
                    const next = new Set(current);
                    if (next.has(block.candidate.id)) next.delete(block.candidate.id);
                    else next.add(block.candidate.id);
                    return next;
                  });
                }} />}
              <View style={{ flex: 1, gap: 3 }}>
                <View style={styles.blockTimeRow}>
                  <Txt variant="smallStrong" tone={on ? 'accent' : 'muted'} tabular>
                    {formatTimeRange(block.start, block.minutes, timeFormat)}
                  </Txt>
                  <Txt variant="caption" tone="faint" tabular>
                    {formatDurationMinutes(block.minutes)}
                  </Txt>
                  {!alive ? <Txt variant="caption" tone="faint">· 완료되었거나 삭제됨</Txt>
                    : block.fixed ? <Txt variant="caption" tone="muted">· 기존 시간 유지</Txt>
                      : block.candidate.overdue ? <Txt variant="caption" tone="danger">· 지난 일</Txt> : null}
                </View>
                <Txt variant="body" numberOfLines={2}>
                  <PriorityMark priority={block.candidate.priority} />
                  {block.candidate.title}
                </Txt>
              </View>
            </View>
          );
        })}

        {plan.leftOut.length ? (
          <>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ marginTop: space.lg }}>제외</Txt>
            {plan.leftOut.map(({ candidate, reason }) => {
              const moved = postponedIds.has(candidate.id);
              return (
                <View key={candidate.id} style={[styles.left, { backgroundColor: colors.surfaceMuted, opacity: moved ? 0.55 : 1 }]}>
                  <Icon name={moved ? 'check' : 'corner-down-right'} size={14} color={colors.textFaint} />
                  <View style={{ flex: 1 }}>
                    <Txt variant="small">{candidate.title}</Txt>
                    {moved ? (
                      <Txt variant="caption" tone="accent">{targetDay === 'today' ? '내일로 미룸' : '다음 날로 미룸'}</Txt>
                    ) : reason ? (
                      <Txt variant="caption" tone="muted">{reason}</Txt>
                    ) : null}
                  </View>
                </View>
              );
            })}
            {movableLeftOut.length > 0 ? (
              <Button
                label={targetDay === 'today'
                  ? `제외된 ${movableLeftOut.length}개 내일로 미루기`
                  : `제외된 ${movableLeftOut.length}개 다음 날로 미루기`}
                kind="secondary"
                icon="calendar"
                onPress={postponeLeftOut}
                style={{ marginTop: space.xs }}
              />
            ) : null}
          </>
        ) : null}
        <UsageLine result={state.result} />
      </>
    );
  } else {
    body = (
      <>
        <View style={styles.dayToggleRow}>
          <Chip label="오늘" selected={targetDay === 'today'} onPress={() => switchTargetDay('today')} />
          <Chip
            label={`내일 · ${formatKoreanDate(logicalTodayDate.add({ days: 1 }))}`}
            selected={targetDay === 'tomorrow'}
            onPress={() => switchTargetDay('tomorrow')}
          />
        </View>
        {!candidates.length ? (
          <EmptyState title={targetDay === 'tomorrow' ? '내일 일정에 넣을 할 일이 없어요.' : '오늘 할 일이 없어요.'} />
        ) : (
          <>
            <TimeStepper label="시작 시간" value={prefs.dayStart} min={0} max={prefs.dayEnd - 60} onChange={(dayStart) => setAiPrefs({ dayStart })} />
            <TimeStepper label="끝나는 시간" value={prefs.dayEnd} min={prefs.dayStart + 60} max={24 * 60} onChange={(dayEnd) => setAiPrefs({ dayEnd })} />
            {noRoomRecovery ?? (
              span ? (
                <Txt variant="caption" tone="faint" tabular>
                  {formatClockMinutes(span.start, timeFormat)}–{formatClockMinutes(span.end, timeFormat)}에 넣을 할 일
                </Txt>
              ) : null
            )}
            <View style={{ gap: 6, marginTop: space.sm }}>
              {candidates.map((candidate) => (
                <View key={candidate.id} style={styles.candidate}>
                  <Txt variant="small" style={{ flex: 1 }} numberOfLines={1}>
                    <PriorityMark priority={candidate.priority} />
                    {candidate.title}
                  </Txt>
                  <Txt variant="caption" tone={candidate.overdue ? 'danger' : 'faint'} tabular>
                    {candidate.fixedMinutes !== null
                      ? formatTime(candidate.fixedMinutes, timeFormat)
                      : candidate.overdue
                        ? '지난 일'
                        : targetDay === 'tomorrow' ? '예정' : '오늘'}
                  </Txt>
                </View>
              ))}
            </View>
          </>
        )}
      </>
    );
  }

  return (
    <AiScreen
      title="AI 하루 계획"
      subtitle={targetDay === 'tomorrow' ? `내일 · ${formatKoreanDate(planDate)}` : undefined}
      footer={footer}>
      <KeyGate>
        {!isPending && state.status !== 'loading' && candidates.length > 0 ? (
          <View style={styles.candidate}>
            <Toggle label="이번 요청에만 일정 돌아보기 포함" on={shareWriting}
              onPress={() => setWritingOwner(shareWriting ? null : claimedAccountId())} />
            <Txt variant="small" style={{ flex: 1 }}>이번에만 오늘과 어제 일정 돌아보기를 Anthropic에 보내요.</Txt>
          </View>
        ) : null}
        {body}
      </KeyGate>
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  // Each button is as wide as its words at least; with large text they go under each other.
  footer: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  footerButton: { flexGrow: 1 },
  dayToggleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  recoveryBox: { borderRadius: radius.md, padding: space.md, gap: space.sm },
  recoveryHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  recoveryActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  windowCard: { borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, padding: space.md },
  windowHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  block: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  keeps: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  blockTimeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  left: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', padding: space.md, borderRadius: radius.md },
  candidate: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 28 },
});
