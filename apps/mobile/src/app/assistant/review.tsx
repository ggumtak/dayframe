import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Button, Chip, EmptyState, Icon, IconButton, type IconName, Loading, Row, Sheet, Txt } from '@/components/ui';
import { useFocusSessions } from '@/data/focus';
import { useHabits, useRecentHabitLogs } from '@/data/habits';
import { nextPosition, useProjects, useTaskActions, useTasks } from '@/data/tasks';
import { type AiResult, runAi } from '@/features/ai/client';
import { AiErrorView, AiLoading, AiScreen, ErrorDetail, KeyGate, UsageLine } from '@/features/ai/components';
import { AI_ERROR_TEXT, type AiErrorKind } from '@/features/ai/errors';
import { type CachedReview, readCachedReview, saveCachedReview } from '@/features/ai/prefs';
import { REVIEW_SYSTEM, reviewUser } from '@/features/ai/prompts';
import { formatReviewCopyText, gatherWeek, reviewRange } from '@/features/ai/review';
import { AI_ROUTES } from '@/features/ai/routes';
import { parseReview, reviewSchema, type WeeklyReview } from '@/features/ai/schemas';
import { formatKoreanDate, nowContext, parseIsoDate } from '@/features/ai/time';
import { useAiRequest } from '@/features/ai/useAiRequest';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { weekDays } from '@/features/tasks/weekNav';
import { api } from '@/lib/api';
import { useLogicalTodayKey } from '@/lib/clock';
import { showCopied } from '@/lib/copiedToast';
import {
  deviceTimeZone, formatDate, formatMinutes, formatTime, instantFor, logicalDayStart, logicalToday, Temporal,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { TaskCompletion } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

const KEY_PROBLEM_KINDS = new Set<AiErrorKind>([
  'no_key', 'bad_key', 'no_credit', 'permission', 'model_unavailable', 'spend_limit',
]);

/** One part of the review: a neutral heading (the words say good or missed, not a colour), then plain bullets. */
function List({ icon, title, items }: { icon: IconName; title: string; items: string[] }) {
  const { colors } = useTheme();
  if (!items.length) return null;
  return (
    <View style={[styles.section, { borderTopColor: colors.border }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon name={icon} size={16} color={colors.textMuted} />
        <Txt variant="section" accessibilityRole="header">{title}</Txt>
      </View>
      {items.map((item, idx) => (
        <View key={`${item}-${idx}`} style={{ flexDirection: 'row', gap: space.sm }}>
          <View style={[styles.bullet, { backgroundColor: colors.textFaint }]} />
          <Txt variant="body" style={{ flex: 1 }}>{item}</Txt>
        </View>
      ))}
    </View>
  );
}

const dateLabel = (iso: string) => {
  const parsed = parseIsoDate(iso);
  return parsed ? formatKoreanDate(parsed) : iso;
};

function formatGeneratedAt(
  createdAt: string,
  reference: Temporal.PlainDate,
  zone: string,
  timeFormat: TimeFormat,
  dayStartHour: number,
): string | null {
  if (!createdAt) return null;
  try {
    const instant = Temporal.Instant.from(createdAt);
    const zdt = instant.toZonedDateTimeISO(zone);
    const day = logicalToday(zone, dayStartHour, instant);
    return `${formatDate(day, reference)} ${formatTime(zdt.hour * 60 + zdt.minute, timeFormat)} 생성`;
  } catch {
    return null;
  }
}

const REVIEW_CHANNEL = 'review';
const EMPTY_ADDED_SET: ReadonlySet<string> = new Set();

let latestGeneratedReview: { result: AiResult<WeeklyReview>; entry: CachedReview } | null = null;

registerAccountStoreReset(() => {
  latestGeneratedReview = null;
});

/** 주간 돌아보기: the last seven days read back as a short card; the last one is kept so reopening costs nothing. */
export default function Review() {
  const { colors } = useTheme();
  const zone = deviceTimeZone();
  const { timeFormat, dayStartHour, startOfWeek } = usePersonalPrefs();
  const todayIso = useLogicalTodayKey(dayStartHour);
  const logicalNow = useMemo(() => Temporal.PlainDate.from(todayIso), [todayIso]);
  const range = useMemo(() => reviewRange(logicalNow), [logicalNow]);
  const flow = useTaskFlow();
  const taskActions = useTaskActions();
  const request = useAiRequest<WeeklyReview>(REVIEW_CHANNEL);
  const { state } = request;
  const freshEntry = state.status === 'done' && latestGeneratedReview?.result === state.result
    ? latestGeneratedReview.entry
    : null;
  const [cached, setCached] = useState<CachedReview | null | undefined>(undefined);
  const [suggestion, setSuggestion] = useState<{ key: string; title: string } | null>(null);
  const [addedState, setAddedState] = useState<{ key: string | null; ids: Set<string> }>({ key: null, ids: new Set() });

  const from = useMemo(
    () => logicalDayStart(Temporal.PlainDate.from(range.from), zone, dayStartHour).toString(),
    [range.from, zone, dayStartHour],
  );
  const completions = useQuery({
    queryKey: ['ai-review', 'completions', range.from, dayStartHour],
    queryFn: () => api.completionsSince(from),
    meta: { persist: false },
  });
  const { data: openTasks } = useTasks();
  const { data: habits, isPending: habitsPending } = useHabits();
  const activeHabits = useMemo(() => (habits ?? []).filter((habit) => !habit.archived_at), [habits]);
  const recentLogs = useRecentHabitLogs(activeHabits, 14);
  const habitDetailsPending = habitsPending || [...recentLogs.values()].some((detail) => detail.logsPending);
  const { data: focusSessions } = useFocusSessions();
  const { data: projects } = useProjects();

  useEffect(() => {
    let active = true;
    void readCachedReview().then((value) => {
      if (!active) return;
      // Stored data is checked like a fresh reply: an older or damaged entry is dropped, not shown.
      const validRange = Boolean(value?.range && parseIsoDate(value.range.from) && parseIsoDate(value.range.to));
      const review = value && validRange ? parseReview({
        ...value.review, suggestions: Array.isArray(value.review.suggestions)
          ? value.review.suggestions.map((item) => ({ title: item?.title, as_task: item?.asTask })) : [],
      }) : null;
      setCached(value && review ? { ...value, review } : null);
    });
    return () => { active = false; };
  }, []);

  const habitLogsById = useMemo(
    () => new Map([...recentLogs].map(([id, detail]) => [id, detail.logs])),
    [recentLogs],
  );
  const listNamesById = useMemo(
    () => new Map((projects ?? []).map((project) => [project.id, project.name])),
    [projects],
  );

  const buildFacts = (completionRows: TaskCompletion[]) => gatherWeek({
    range, timeZone: zone, dayStartHour, completions: completionRows, openTasks: openTasks ?? [], habits: activeHabits,
    habitLogs: habitLogsById, focusSessions: focusSessions ?? [], listNames: listNamesById,
  });

  const facts = useMemo(() => gatherWeek({
    range, timeZone: zone, dayStartHour, completions: completions.data ?? [], openTasks: openTasks ?? [], habits: activeHabits,
    habitLogs: habitLogsById, focusSessions: focusSessions ?? [], listNames: listNamesById,
  }), [range, zone, dayStartHour, completions.data, openTasks, activeHabits, habitLogsById, focusSessions, listNamesById]);

  const make = async () => {
    if (habitDetailsPending) return;
    let freshFacts = facts;
    if (!completions.isSuccess || completions.data === undefined) {
      const refetched = await completions.refetch();
      if (refetched.isError || !refetched.data) {
        showToast('완료 기록을 불러오지 못했습니다. 연결을 확인해 주세요.', { tone: 'error' });
        return;
      }
      freshFacts = buildFacts(refetched.data);
    }
    const snapshotRange = range;
    await request.run(async (signal) => {
      const res = await runAi({
        feature: 'review', system: REVIEW_SYSTEM, user: reviewUser(nowContext(Temporal.Now.instant(), zone, dayStartHour), freshFacts),
        schema: reviewSchema(), effort: 'medium', signal,
      });
      const entry: CachedReview = {
        range: snapshotRange, createdAt: new Date().toISOString(), model: res.model, usage: res.usage, review: res.data,
      };
      saveCachedReview(entry);
      latestGeneratedReview = { result: res, entry };
      return res;
    });
  };

  // Preserve an existing good review when a retry fails instead of wiping it out.
  const shown = freshEntry ?? cached ?? null;
  const shownKey = shown?.createdAt ?? null;
  const added = addedState.key === shownKey ? addedState.ids : EMPTY_ADDED_SET;

  const setAdded = (updater: (current: Set<string>) => Set<string>) => {
    setAddedState((prev) => {
      const base = prev.key === shownKey ? prev.ids : new Set<string>();
      return { key: shownKey, ids: updater(base) };
    });
  };

  const addTask = (date: Temporal.PlainDate) => {
    if (!suggestion) return;
    const { key, title } = suggestion;
    setSuggestion(null);
    const inbox = (openTasks ?? []).filter((task) => !task.parent_task_id && !task.project_id);
    const createdId = flow.create({
      input: {
        title,
        priority: 4,
        timezone: zone,
        position: nextPosition(inbox),
        due_at: instantFor(date, null, zone),
        all_day: true,
      },
    });
    setAdded((current) => new Set(current).add(key));
    haptic.success();
    showToast(`${formatKoreanDate(date)} 할 일로 추가했습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        taskActions.remove(createdId);
        setAdded((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      },
    });
  };

  const stale = shown && (shown.range.to !== range.to);
  const completionsUnavailable = !completions.isSuccess && !completions.isLoading;

  const copyReview = async () => {
    if (!shown) return;
    try {
      await Clipboard.setStringAsync(formatReviewCopyText(shown.range, shown.review));
      showCopied('주간 돌아보기를 복사했습니다.');
    } catch {
      showToast('복사하지 못했습니다.', { tone: 'error' });
    }
  };

  const statsGrid = (
    <View style={styles.stats}>
      <Stat label="완료" value={completions.data ? `${facts.completed.length}개` : '–'} />
      <Stat label="집중" value={focusSessions ? formatMinutes(facts.focusSeconds) : '–'} />
      <Stat label="지연" value={openTasks ? `${facts.overdue.length}개` : '–'} />
      <Stat label="습관" value={habits ? `${facts.habits.length}개` : '–'} />
    </View>
  );

  let body;
  if (state.status === 'loading') body = <AiLoading message="지난 7일의 기록을 정리하고 있습니다" onCancel={request.cancel} />;
  else if (!shown && cached === undefined) body = <Loading />;
  else if (state.status === 'error' && !shown) body = <AiErrorView kind={state.kind} detail={state.detail} onRetry={() => void make()} />;
  else if (shown) {
    const { review } = shown;
    const generatedLabel = formatGeneratedAt(shown.createdAt, logicalNow, zone, timeFormat, dayStartHour);
    const metaParts = [
      `${dateLabel(shown.range.from)} ~ ${dateLabel(shown.range.to)}`,
      stale ? '이전 기간 기준' : null,
      generatedLabel,
    ].filter(Boolean);
    body = (
      <>
        {state.status === 'error' ? (
          <View style={[styles.inlineError, { backgroundColor: colors.surfaceMuted }]}>
            <View style={styles.inlineErrorHead}>
              <Txt variant="smallStrong" style={{ flex: 1 }}>{AI_ERROR_TEXT[state.kind].title}</Txt>
              <IconButton name="x" label="오류 닫기" size={16} color={colors.textFaint} onPress={request.reset} style={styles.closeTiny} />
            </View>
            <Txt variant="small" tone="muted">{AI_ERROR_TEXT[state.kind].message}</Txt>
            <View style={styles.inlineErrorActions}>
              {KEY_PROBLEM_KINDS.has(state.kind) ? (
                <Chip label="AI 비서 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
              ) : null}
              <Chip label="다시 시도" icon="refresh-cw" onPress={() => void make()} />
            </View>
            <ErrorDetail detail={state.detail} align="left" />
          </View>
        ) : null}
        <Txt variant="small" tone="muted" tabular>
          {metaParts.join(' · ')}
        </Txt>
        {statsGrid}
        <Txt variant="heading" style={styles.headline}>{review.headline}</Txt>
        <List icon="award" title="잘한 점" items={review.wins} />
        <List icon="alert-triangle" title="아쉬운 점" items={review.slipped} />
        <List icon="trending-up" title="눈에 띄는 흐름" items={review.patterns} />
        {review.suggestions.length ? (
          <View style={[styles.section, { borderTopColor: colors.border, gap: space.md }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Icon name="compass" size={16} color={colors.textMuted} />
              <Txt variant="section" accessibilityRole="header">다음 주 제안</Txt>
            </View>
            {review.suggestions.map((item, idx) => {
              const suggestionKey = `${item.title}-${idx}`;
              const isAdded = added.has(suggestionKey);
              return (
                <View key={suggestionKey} style={{ gap: space.sm }}>
                  <Txt variant="body">{item.title}</Txt>
                  {item.asTask ? (
                    <Button
                      label={isAdded ? '추가됨' : '날짜 골라 추가'} icon={isAdded ? 'check' : 'plus'}
                      kind="secondary" disabled={isAdded} onPress={() => setSuggestion({ key: suggestionKey, title: item.title })}
                      style={{ alignSelf: 'flex-start', minHeight: 36 }} />
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}
        <UsageLine result={shown} />
      </>
    );
  } else if (completions.isLoading || habitDetailsPending) {
    body = <Loading />;
  } else if (completionsUnavailable) {
    body = (
      <EmptyState
        icon="wifi-off"
        title="완료 기록을 불러오지 못했습니다"
        message="인터넷 연결을 확인한 뒤 다시 시도해 주세요."
        action={<Button label="다시 시도" icon="refresh-cw" onPress={() => void completions.refetch()} />} />
    );
  } else {
    body = (
      <>
        <Txt variant="small" tone="muted">
          {dateLabel(range.from)} ~ {dateLabel(range.to)}
        </Txt>
        {statsGrid}
      </>
    );
  }

  const canMake = shown ? true : completions.isSuccess && !habitDetailsPending;
  const hideFooter = state.status === 'loading' || (state.status === 'error' && !shown) || cached === undefined || !canMake;
  const footer = hideFooter ? undefined : (
    <Button
      label={shown ? '다시 만들기' : '돌아보기 만들기'} icon={shown ? 'refresh-cw' : undefined}
      leading={shown ? undefined : <AiIcon size={16} color={colors.onAccent} />} kind={shown && !stale ? 'secondary' : 'primary'}
      disabled={habitDetailsPending}
      onPress={() => void make()} />
  );

  const headerRight = shown && state.status !== 'loading' ? (
    <IconButton name="copy" label="돌아보기 복사" color={colors.textMuted} onPress={() => void copyReview()} />
  ) : undefined;

  return (
    <AiScreen title="주간 돌아보기" right={headerRight} footer={footer}>
      <KeyGate>{body}</KeyGate>
      <Sheet visible={!!suggestion} onClose={() => setSuggestion(null)} title="다음 주에 할 일">
        <ScrollView>
          <Txt variant="small" tone="muted" numberOfLines={2}>{suggestion?.title}</Txt>
          {weekDays(logicalNow, startOfWeek, 1).map(date => (
            <Row key={date.toString()} icon="calendar" label={formatKoreanDate(date)} onPress={() => addTask(date)} />
          ))}
        </ScrollView>
      </Sheet>
    </AiScreen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.stat, { backgroundColor: colors.surfaceMuted }]}>
      <Txt variant="caption" tone="muted">{label}</Txt>
      <Txt variant="bodyStrong" tabular>{value}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  headline: { paddingVertical: space.sm },
  section: { gap: space.sm, paddingTop: space.lg, borderTopWidth: StyleSheet.hairlineWidth },
  bullet: { width: 6, height: 6, borderRadius: 3, marginTop: 8 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  stat: { flexGrow: 1, flexBasis: '45%', padding: space.md, borderRadius: radius.md, gap: 2 },
  inlineError: { borderRadius: radius.md, padding: space.md, gap: space.sm },
  inlineErrorHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  inlineErrorActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  closeTiny: { width: 28, height: 28, borderRadius: 14 },
});
