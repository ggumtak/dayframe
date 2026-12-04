import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { Button, Loading, Sheet, Txt } from '@/components/ui';
import { nextPosition, useCompletedTasks, useTaskActions, useTaskIndex } from '@/data/tasks';
import { deviceTimeZone, formatDurationMinutes } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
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

/**
 * 큰 일 쪼개기 for one task: asks as soon as it mounts, shows the steps to tick and rename, and adds the
 * chosen ones as subtasks. Used by AiBreakdownSheet and the /assistant/breakdown screen.
 */
export function BreakdownPanel({ task, onDone, maxHeight, inSheet }: { task: Task; onDone: () => void; maxHeight?: number; inSheet?: boolean }) {
  const { colors } = useTheme();
  const taskActions = useTaskActions();
  const { children } = useTaskIndex();
  const { data: completed, isLoading: completedLoading } = useCompletedTasks();
  const { ready: keyReady, hasKey } = useAiKeyStatus();
  const request = useAiRequest<BreakdownStep[]>();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [lastResult, setLastResult] = useState<Pick<AiResult<BreakdownStep[]>, 'model' | 'usage'> | null>(null);
  const [priorError, setPriorError] = useState<{ kind: AiErrorKind; detail: string | null } | null>(null);

  const open = useMemo(() => children.get(task.id) ?? [], [children, task.id]);
  const done = useMemo(() => (completed ?? []).filter((item) => item.parent_task_id === task.id), [completed, task.id]);
  const existing = useMemo(() => [...open, ...done].map((item) => item.title), [open, done]);

  const ask = async (isRetry = false) => {
    if (isRetry && request.state.status === 'error') {
      setPriorError({ kind: request.state.kind, detail: request.state.detail });
    } else if (!isRetry) {
      setPriorError(null);
    }
    const result = await request.run((signal) => runAi({
      feature: 'breakdown', system: BREAKDOWN_SYSTEM, user: breakdownUser(task.title, task.notes, existing),
      schema: breakdownSchema(existing), effort: 'low', signal,
    }));
    if (result) {
      setPriorError(null);
      setLastResult({ model: result.model, usage: result.usage });
      setDrafts(result.data.map((step, index) => ({ ...step, key: index, include: true })));
    }
  };

  // Ask once when opened and ready; wait for a saved key and completed subtasks so we never fire without a key or miss completed steps.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !keyReady || !hasKey || completedLoading) return;
    asked.current = true;
    void ask(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyReady, hasKey, completedLoading]);

  const handleCancel = () => {
    request.cancel();
    // If we already had a previous step (drafts or an error view being retried), return to it instead of exiting.
    if (drafts || priorError) return;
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
    onDone();
  };

  const { state } = request;
  const activeError = state.status === 'error'
    ? { kind: state.kind, detail: state.detail }
    : state.status === 'idle' && !drafts && priorError
      ? priorError
      : null;
  const showDrafts = Boolean(drafts) && state.status !== 'loading' && !activeError;
  const usageToShow = state.status === 'done' ? state.result : lastResult;

  const stepsContent = drafts ? (
    <>
      {drafts.map((draft) => (
        <View key={draft.key} style={[styles.row, { borderColor: colors.border, opacity: draft.include ? 1 : 0.5 }]}>
          <View style={styles.toggleWrap}>
            <Toggle
              on={draft.include} label={`${draft.title} 포함`}
              onPress={() => setDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, include: !item.include } : item)) ?? null)} />
          </View>
          <TextInput
            value={draft.title}
            accessibilityLabel="하위 작업 제목"
            multiline
            scrollEnabled={false}
            textAlignVertical="top"
            onChangeText={(raw) => {
              const title = raw.replace(/\r?\n/g, ' ');
              setDrafts((list) => list?.map((item) => (item.key === draft.key ? { ...item, title } : item)) ?? null);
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
        <View style={{ gap: space.md }}>
          {inSheet || maxHeight ? (
            <ScrollView style={maxHeight ? { maxHeight } : undefined} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.sm }}>
              {stepsContent}
            </ScrollView>
          ) : (
            <View style={{ gap: space.sm }}>
              {stepsContent}
            </View>
          )}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="다시 나누기" kind="secondary" icon="refresh-cw" onPress={() => void ask(true)} style={{ flex: 1 }} />
            <Button
              label={chosen.length ? `하위 작업 ${chosen.length}개 추가` : '선택한 항목 없음'} disabled={!chosen.length} onPress={add}
              style={{ flex: 1.6 }} />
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
