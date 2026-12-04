import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Button, EmptyState, Icon, Loading, safeBack, Txt } from '@/components/ui';
import { useTasks } from '@/data/tasks';
import { runAi } from '@/features/ai/client';
import { AiErrorView, AiLoading, AiScreen, formatClockMinutes, KeyGate, NoteCard, TimeStepper, Toggle, UsageLine } from '@/features/ai/components';
import { blockChanges, type CheckedPlan, checkPlan, collectCandidates, planWindow } from '@/features/ai/plan';
import { setAiPrefs, useAiPrefs } from '@/features/ai/prefs';
import { PLAN_SYSTEM, planUser } from '@/features/ai/prompts';
import { planSchema, type RawPlan } from '@/features/ai/schemas';
import { nowContext } from '@/features/ai/time';
import { useAiRequest } from '@/features/ai/useAiRequest';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { deviceTimeZone, formatDurationMinutes, formatTime, instantFor, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { TaskPatch } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

/** 하루 계획: today's open tasks laid out from now to the end of the day; "적용" sets their times, with one undo. */
export default function Plan() {
  const { colors } = useTheme();
  const zone = deviceTimeZone();
  const { timeFormat } = usePersonalPrefs();
  const { data: tasks, isPending } = useTasks();
  const flow = useTaskFlow();
  const prefs = useAiPrefs();
  const request = useAiRequest<RawPlan>();
  const [plan, setPlan] = useState<CheckedPlan | null>(null);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());

  const [nowInstant, setNowInstant] = useState(() => Temporal.Now.instant());
  const now = useMemo(() => nowContext(nowInstant, zone), [nowInstant, zone]);
  const candidates = useMemo(() => collectCandidates(tasks ?? [], nowInstant), [tasks, nowInstant]);
  const span = useMemo(() => planWindow(prefs.dayStart, prefs.dayEnd, now.minutes), [prefs.dayStart, prefs.dayEnd, now.minutes]);
  const liveOpenById = useMemo(
    () => new Map((tasks ?? []).filter((task) => !task.completed_at).map((task) => [task.id, task])),
    [tasks],
  );

  const propose = async () => {
    const instant = Temporal.Now.instant();
    setNowInstant(instant);
    const currentNow = nowContext(instant, zone);
    const asked = collectCandidates(tasks ?? [], instant);
    const askedWindow = planWindow(prefs.dayStart, prefs.dayEnd, currentNow.minutes);
    if (!askedWindow || !asked.length) {
      showToast(!asked.length ? '오늘 배치할 할 일이 없습니다.' : '오늘 남은 시간이 부족합니다.');
      return;
    }
    setSkipped(new Set());
    const result = await request.run((signal) => runAi({
      feature: 'plan', system: PLAN_SYSTEM, user: planUser(currentNow, askedWindow, asked),
      schema: planSchema(asked.map((candidate) => candidate.id)), effort: 'medium', signal,
    }));
    if (result) setPlan(checkPlan(result.data, asked, askedWindow));
  };

  const chosen = plan?.blocks.filter((block) => !skipped.has(block.candidate.id) && liveOpenById.has(block.candidate.id)) ?? [];
  const changing = chosen.filter((block) => blockChanges(block).time || blockChanges(block).duration);

  const apply = () => {
    if (!changing.length) return;
    const date = nowInstant.toZonedDateTimeISO(zone).toPlainDate();
    const undo: (() => void)[] = [];
    let appliedCount = 0;
    for (const block of changing) {
      const task = liveOpenById.get(block.candidate.id);
      if (!task) continue;
      const { time, duration } = blockChanges(block);
      const dueAt = instantFor(date, block.start, zone);
      if (time && task.recurrence_rule && task.due_at) {
        // Only today's occurrence moves; the series keeps its usual time.
        flow.update(task.id, { due_at: dueAt, expected_due_at: task.due_at, preserve_recurrence: true });
        const previous = task.due_at;
        undo.push(() => flow.update(task.id, { due_at: previous, expected_due_at: dueAt, preserve_recurrence: true }));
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
      }
      appliedCount += 1;
    }
    if (!appliedCount) {
      showToast('반영할 수 있는 할 일이 없습니다.');
      return;
    }
    haptic.success();
    showToast(`할 일 ${appliedCount}개의 일정을 반영했습니다.`, {
      actionLabel: '실행 취소', onAction: () => undo.forEach((step) => step()),
    });
    safeBack();
  };

  const { state } = request;
  const preview = state.status === 'done' && plan;

  const footer = state.status === 'loading' || state.status === 'error' || !candidates.length || !span ? undefined : preview ? (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      <Button label="다시 만들기" kind="secondary" icon="refresh-cw" onPress={() => void propose()} style={{ flex: 1 }} />
      <Button label={changing.length ? `적용 (${changing.length})` : '변경할 항목 없음'} icon="check" disabled={!changing.length} onPress={apply} style={{ flex: 1.4 }} />
    </View>
  ) : (
    <Button label="계획 세우기" leading={<AiIcon size={16} color={colors.onAccent} />} onPress={() => void propose()} />
  );

  let body;
  if (isPending) body = <Loading />;
  else if (state.status === 'loading') body = <AiLoading message="오늘 남은 시간에 할 일을 배치하고 있습니다" onCancel={request.cancel} />;
  else if (state.status === 'error') body = <AiErrorView kind={state.kind} detail={state.detail} onRetry={() => void propose()} />;
  else if (preview) {
    body = (
      <>
        {plan.note ? <NoteCard icon="sun">{plan.note}</NoteCard> : null}
        {plan.blocks.length ? <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ marginTop: space.md }}>일정</Txt> : null}
        {plan.blocks.map((block) => {
          const alive = liveOpenById.has(block.candidate.id);
          const on = alive && !skipped.has(block.candidate.id);
          return (
            <View key={block.candidate.id} style={[styles.block, { borderBottomColor: colors.border, opacity: on ? 1 : 0.5 }]}>
              <Toggle
                on={on} label={`${block.candidate.title} 포함`}
                onPress={() => {
                  if (!alive) return;
                  setSkipped((current) => {
                    const next = new Set(current);
                    if (next.has(block.candidate.id)) next.delete(block.candidate.id);
                    else next.add(block.candidate.id);
                    return next;
                  });
                }} />
              <View style={{ width: 88 }}>
                <Txt variant="smallStrong">{formatTime(block.start, timeFormat)}</Txt>
                <Txt variant="caption" tone="faint">{formatDurationMinutes(block.minutes)}</Txt>
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="body" numberOfLines={2}>
                  <PriorityMark priority={block.candidate.priority} />
                  {block.candidate.title}
                </Txt>
                {!alive ? <Txt variant="caption" tone="faint">완료되었거나 삭제됨</Txt>
                  : block.fixed ? <Txt variant="caption" tone="muted">기존 시간 유지</Txt>
                    : block.candidate.overdue ? <Txt variant="caption" tone="danger">지연</Txt> : null}
              </View>
            </View>
          );
        })}
        {plan.leftOut.length ? (
          <>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={{ marginTop: space.lg }}>제외</Txt>
            {plan.leftOut.map(({ candidate, reason }) => (
              <View key={candidate.id} style={[styles.left, { backgroundColor: colors.surfaceMuted }]}>
                <Icon name="corner-down-right" size={14} color={colors.textFaint} />
                <View style={{ flex: 1 }}>
                  <Txt variant="small">{candidate.title}</Txt>
                  {reason ? <Txt variant="caption" tone="muted">{reason}</Txt> : null}
                </View>
              </View>
            ))}
          </>
        ) : null}
        <UsageLine result={state.result} />
      </>
    );
  } else if (!candidates.length) {
    body = <EmptyState title="오늘 할 일 없음" />;
  } else {
    body = (
      <>
        <TimeStepper label="시작 시간" value={prefs.dayStart} min={0} max={prefs.dayEnd - 60} onChange={(dayStart) => setAiPrefs({ dayStart })} />
        <TimeStepper label="종료 시간" value={prefs.dayEnd} min={prefs.dayStart + 60} max={24 * 60} onChange={(dayEnd) => setAiPrefs({ dayEnd })} />
        {!span ? (
          <NoteCard icon="moon">오늘 남은 시간이 부족합니다. 종료 시간을 늦춰 보세요.</NoteCard>
        ) : (
          <Txt variant="caption" tone="faint">{formatClockMinutes(span.start, timeFormat)} ~ {formatClockMinutes(span.end, timeFormat)} 배치</Txt>
        )}
        <View style={{ gap: 6, marginTop: space.sm }}>
          {candidates.map((candidate) => (
            <View key={candidate.id} style={styles.candidate}>
              <Txt variant="small" style={{ flex: 1 }} numberOfLines={1}>
                <PriorityMark priority={candidate.priority} />
                {candidate.title}
              </Txt>
              <Txt variant="caption" tone={candidate.overdue ? 'danger' : 'faint'}>
                {candidate.fixedMinutes !== null ? formatTime(candidate.fixedMinutes, timeFormat) : candidate.overdue ? '지연' : '오늘'}
              </Txt>
            </View>
          ))}
        </View>
      </>
    );
  }

  return (
    <AiScreen title="AI 하루 계획" footer={footer}>
      <KeyGate>{body}</KeyGate>
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  block: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
  left: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', padding: space.md, borderRadius: radius.md },
  candidate: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 28 },
});
