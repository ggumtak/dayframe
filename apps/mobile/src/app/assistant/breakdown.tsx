import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { EmptyState, Icon, Loading, safeBack, Txt } from '@/components/ui';
import { useTaskIndex } from '@/data/tasks';
import { BreakdownPanel } from '@/features/ai/Breakdown';
import { AiScreen, KeyGate } from '@/features/ai/components';
import { breakdownRoute } from '@/features/ai/routes';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { formatDue } from '@/lib/dates';
import type { Task } from '@/lib/shared';
import { space, useTheme } from '@/theme';

function Picker({ tasks, subtasks }: { tasks: Task[]; subtasks: Map<string, Task[]> }) {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const sorted = useMemo(() => tasks.slice().sort((a, b) => a.priority - b.priority
    || (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999')).slice(0, 60), [tasks]);
  if (!sorted.length) return <EmptyState title="할 일 없음" />;
  return (
    <>
      {sorted.map((task) => {
        const due = formatDue(task, timeFormat);
        const subs = subtasks.get(task.id)?.length ?? 0;
        return (
          <Pressable
            key={task.id} accessibilityRole="button" accessibilityLabel={`${task.title} 쪼개기`}
            onPress={() => router.push(breakdownRoute(task.id) as never)}
            style={({ pressed }) => [styles.pick, { borderBottomColor: colors.border }, pressed && { opacity: 0.6 }]}>
            <View style={{ flex: 1 }}>
              <Txt variant="body" numberOfLines={2}>
                <PriorityMark priority={task.priority} />
                {task.title}
              </Txt>
              {due || subs ? (
                <Txt variant="caption" tone="muted">{[due, subs ? `하위 작업 ${subs}개` : null].filter(Boolean).join(' · ')}</Txt>
              ) : null}
            </View>
            <Icon name="chevron-right" size={16} color={colors.textFaint} />
          </Pressable>
        );
      })}
    </>
  );
}

/** 큰 일 쪼개기 as a screen: /assistant/breakdown?taskId=… for one task, or a picker without one. */
export default function Breakdown() {
  const { taskId } = useLocalSearchParams<{ taskId?: string }>();
  const { byId, roots, children, isLoading } = useTaskIndex();
  const task = taskId ? byId.get(taskId) : undefined;

  let body;
  if (isLoading) body = <Loading />;
  else if (taskId && !task) body = <EmptyState icon="search" title="할 일을 찾지 못했습니다" message="완료되었거나 삭제된 할 일일 수 있습니다." />;
  else if (task) body = <BreakdownPanel key={task.id} task={task} onDone={safeBack} />;
  else body = <Picker tasks={roots} subtasks={children} />;

  return (
    <AiScreen title={task?.title ?? '큰 일 쪼개기'}>
      <KeyGate>{body}</KeyGate>
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  pick: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
});
