import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { Button, Loading, Sheet, Txt } from '@/components/ui';
import { keys } from '@/data/keys';
import { nextPosition, useTaskActions, useTaskIndex } from '@/data/tasks';
import { api } from '@/lib/api';
import { deviceTimeZone, formatDurationMinutes } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { registerAccountStoreReset } from '@/lib/localStore';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, useTheme } from '@/theme';

import { type AiResult, runAi } from './client';
import { AiErrorView, AiLoading, KeyGate, Toggle, UsageLine } from './components';
import type { AiErrorKind } from './errors';
import { useAiKeyStatus } from './keyStore';
import { BREAKDOWN_SYSTEM, breakdownUser } from './prompts';
import { type BreakdownStep, breakdownSchema } from './schemas';
import { useAiRequest } from './useAiRequest';

interface Draft extends BreakdownStep {
  key: number;
  include: boolean;
}

function toDrafts(steps: BreakdownStep[]): Draft[] {
  return steps.map((step, index) => ({ ...step, key: index, include: true }));
}

const MAX_CACHED_DRAFTS = 50;
const EMPTY_TASKS: Task[] = [];
const cachedBreakdownDrafts = new Map<string, { result: AiResult<BreakdownStep[]>; drafts: Draft[] }>();

function setCachedBreakdownDrafts(key: string, entry: { result: AiResult<BreakdownStep[]>; drafts: Draft[] }): void {
  cachedBreakdownDrafts.delete(key);
  cachedBreakdownDrafts.set(key, entry);
  if (cachedBreakdownDrafts.size > MAX_CACHED_DRAFTS) {
    const oldest = cachedBreakdownDrafts.keys().next().value;
    if (oldest !== undefined) cachedBreakdownDrafts.delete(oldest);
  }
}

registerAccountStoreReset(() => {
  cachedBreakdownDrafts.clear();
});

/**
 * 큰 일 쪼개기 for one task: asks as soon as it mounts, shows the steps to tick and rename, and adds the
 * chosen ones as subtasks (`onDone(true)`). Used by AiBreakdownSheet and the /assistant/breakdown screen.
 */
export function BreakdownPanel({ task, onDone, maxHeight, inSheet, channelKey }: {
  task: Task; onDone: (added?: boolean) => void; maxHeight?: number; inSheet?: boolean; channelKey?: string;
}) {
  const { colors } = useTheme();
  const taskActions = useTaskActions();
  const { children } = useTaskIndex();
  const { data: doneSubtasks, isLoading: completedLoading } = useQuery({
    queryKey: keys.completedSubtasks(task.id),
    queryFn: () => api.completedSubtasks(task.id),
    enabled: Boolean(task.id),
  });
  const { ready: keyReady, hasKey } = useAiKeyStatus();
  const request = useAiRequest<BreakdownStep[]>(channelKey);
  const { state } = request;
  const [draftEdits, setDraftEdits] = useState<{ result: AiResult<BreakdownStep[]>; drafts: Draft[] } | null>(() => {
    if (state.status !== 'done' || !channelKey) return null;
    const cached = cachedBreakdownDrafts.get(channelKey);
    return cached && cached.result === state.result ? cached : null;
  });
  const [fallbackDrafts, setFallbackDrafts] = useState<Draft[] | null>(null);
  const [fallbackUsage, setFallbackUsage] = useState<Pick<AiResult<BreakdownStep[]>, 'model' | 'usage'> | null>(null);
  const [priorError, setPriorError] = useState<{ kind: AiErrorKind; detail: string | null } | null>(null);

  const baseDrafts = useMemo(() => {
    if (state.status !== 'done') return null;
    const cached = channelKey ? cachedBreakdownDrafts.get(channelKey) : undefined;
    if (cached && cached.result === state.result) return cached.drafts;
    return toDrafts(state.result.data);
  }, [channelKey, state]);

  const currentDrafts = state.status === 'done'
    ? (draftEdits && draftEdits.result === state.result ? draftEdits.drafts : baseDrafts)
    : null;
  const drafts = currentDrafts ?? fallbackDrafts;
  const usageToShow = state.status === 'done' ? state.result : fallbackUsage;

  const updateDrafts = (updater: (prev: Draft[] | null) => Draft[] | null) => {
    if (state.status === 'done') {
      const next = updater(currentDrafts);
      if (next) {
        const entry = { result: state.result, drafts: next };
        if (channelKey) setCachedBreakdownDrafts(channelKey, entry);
        setDraftEdits(entry);
      } else {
        if (channelKey) cachedBreakdownDrafts.delete(channelKey);
        setDraftEdits(null);
      }
      return;
    }
    setFallbackDrafts((prev) => updater(prev));
  };

  const open = useMemo(() => children.get(task.id) ?? EMPTY_TASKS, [children, task.id]);
  const done = doneSubtasks ?? EMPTY_TASKS;
  const existing = useMemo(() => [...open, ...done].map((item) => item.title), [open, done]);

  const ask = async (isRetry = false) => {
    if (isRetry) {
      if (state.status === 'error') setPriorError({ kind: state.kind, detail: state.detail });
      if (drafts) setFallbackDrafts(drafts);
      if (usageToShow) setFallbackUsage(usageToShow);
    } else {
      setPriorError(null);
    }
    if (channelKey) cachedBreakdownDrafts.delete(channelKey);
    setDraftEdits(null);
    const result = await request.run((signal) => runAi({
      feature: 'breakdown', system: BREAKDOWN_SYSTEM, user: breakdownUser(task.title, task.notes, existing),
      schema: breakdownSchema(existing), effort: 'low', signal,
    }));
    if (result) {
      setPriorError(null);
      setFallbackDrafts(null);
      setFallbackUsage({ model: result.model, usage: result.usage });
    }
  };

  // Ask once when opened and ready; wait for a saved key and completed subtasks so we never fire without a key or miss completed steps.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !keyReady || !hasKey || completedLoading) return;
    if (state.status !== 'idle') {
      asked.current = true;
      return;
    }
    const timer = setTimeout(() => {
      if (asked.current) return;
      asked.current = true;
      void ask(false);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyReady, hasKey, completedLoading]);

  const handleCancel = () => {
    request.cancel();
    // If we already had a previous step (drafts or an error view being retried), return to it instead of exiting.
    if (drafts || priorError) return;
    if (channelKey) cachedBreakdownDrafts.delete(channelKey);
    onDone();
  };

  const chosen = drafts?.filter((draft) => draft.include && draft.title.trim()) ?? [];

  const add = () => {
    if (!chosen.length) return;
    const zone = deviceTimeZone();
    const base = nextPosition([...open, ...done]);
    const createdIds: string[] = [];
    chosen.forEach((step, index) => {
      const subId = taskActions.create({
        input: {
          title: step.title.replace(/\s+/g, ' ').trim(), priority: 4, timezone: zone, position: base + index * 1024, parent_task_id: task.id,
          ...(step.minutes ? { duration_minutes: step.minutes } : {}),
        },
      });
      createdIds.push(subId);
    });
    haptic.success();
    showToast(`하위 작업 ${chosen.length}개를 추가했습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        createdIds.forEach((id) => taskActions.remove(id));
      },
    });
    if (channelKey) {
      cachedBreakdownDrafts.delete(channelKey);
      request.reset();
    }
    onDone(true);
  };

  const activeError = state.status === 'error'
    ? { kind: state.kind, detail: state.detail }
    : state.status === 'idle' && !drafts && priorError
      ? priorError
      : null;
  const showDrafts = Boolean(drafts) && state.status !== 'loading' && !activeError;

  const stepsContent = drafts ? (
    <>
      {drafts.map((draft) => (
        <View key={draft.key} style={[styles.row, { borderColor: colors.border, opacity: draft.include ? 1 : 0.5 }]}>
          <View style={styles.toggleWrap}>
            <Toggle
              on={draft.include} label={`${draft.title} 포함`}
              onPress={() => updateDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, include: !item.include } : item)) ?? null)} />
          </View>
          <TextInput
            value={draft.title}
            accessibilityLabel="하위 작업 제목"
            multiline
            scrollEnabled={false}
            textAlignVertical="top"
            onChangeText={(raw) => {
              const title = raw.replace(/\r?\n/g, ' ');
              updateDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, title } : item)) ?? null);
            }}
            style={[styles.input, { color: colors.text, fontFamily }]} />
          {draft.minutes ? (
            <Txt variant="caption" tone="faint" tabular style={styles.minutes}>
              {formatDurationMinutes(draft.minutes)}
            </Txt>
          ) : null}
        </View>
      ))}
      {usageToShow ? <UsageLine result={usageToShow} /> : null}
    </>
  ) : null;

  return (
    // In a sheet, going to the key screen closes the sheet first so the screen is not opened underneath it.
    <KeyGate onLeave={inSheet ? onDone : undefined}>
      {state.status === 'idle' && completedLoading ? (
        <Loading />
      ) : state.status === 'loading' ? (
        <AiLoading message="바로 시작할 수 있는 단계로 나누고 있습니다" onCancel={handleCancel} />
      ) : activeError ? (
        <AiErrorView
          kind={activeError.kind}
          detail={activeError.detail}
          onRetry={() => void ask(true)}
          onLeave={inSheet ? onDone : undefined}
          secondaryAction={drafts ? { label: '이전 결과 보기', onPress: () => { setPriorError(null); request.reset(); } } : undefined}
        />
      ) : showDrafts ? (
        <View style={{ gap: space.md, flexShrink: inSheet ? 1 : 0 }}>
          {inSheet || maxHeight ? (
            <ScrollView style={{ maxHeight, flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm }}>
              {stepsContent}
            </ScrollView>
          ) : (
            <View style={{ gap: space.sm }}>
              {stepsContent}
            </View>
          )}
          <View style={{ flexDirection: inSheet ? 'column' : 'row', flexWrap: inSheet ? 'nowrap' : 'wrap', gap: space.sm }}>
            <Button label="다시 나누기" kind="secondary" icon="refresh-cw" onPress={() => void ask(true)}
              style={inSheet ? { paddingHorizontal: space.sm } : { flexGrow: 1, paddingHorizontal: space.md }} />
            <Button
              label={chosen.length ? `하위 작업 ${chosen.length}개 추가` : '선택한 항목 없음'} disabled={!chosen.length} onPress={add}
              style={inSheet ? { paddingHorizontal: space.sm } : { flexGrow: 1, paddingHorizontal: space.md }} />
          </View>
        </View>
      ) : null}
    </KeyGate>
  );
}

/** "AI로 쪼개기" from a task's menu or detail screen. Mounts its content (and asks) only while open. */
export function AiBreakdownSheet({ task, visible, onClose }: { task: Task | null; visible: boolean; onClose: () => void }) {
  const { height: windowHeight } = useWindowDimensions();
  const maxHeight = Math.min(440, Math.round(windowHeight * 0.5));
  return (
    <Sheet visible={visible && !!task} onClose={onClose} title="큰 일 쪼개기">
      {visible && task ? <BreakdownPanel task={task} onDone={onClose} maxHeight={maxHeight} inSheet /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  toggleWrap: { paddingTop: 6 },
  input: { flex: 1, fontSize: 16, lineHeight: 22, paddingVertical: 6 },
  minutes: { paddingTop: 9 },
});
