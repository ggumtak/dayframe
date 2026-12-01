import { useMemo } from 'react';
import { ScrollView } from 'react-native';

import { Row, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { useTaskIndex } from '@/data/tasks';
import { dueBucket } from '@/lib/dates';

import { canFollowTask, type TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';

export interface StartChoice { link: TaskLink; name: string }

/**
 * What a task can be set to start after: every active habit, and the other tasks on today's plate. `taskId` is
 * the task being edited (absent while it is being created); it and anything already waiting on it are left out.
 */
export function useStartChoices(taskId?: string): StartChoice[] {
  const { data: habits } = useHabits();
  const { roots } = useTaskIndex();
  const links = taskLinks.useValue();
  return useMemo(() => {
    const fromHabits = (habits ?? []).filter((habit) => !habit.archived_at)
      .map((habit) => ({ link: { kind: 'habit' as const, id: habit.id }, name: habit.name }));
    const fromTasks = roots
      .filter((task) => task.id !== taskId && ['today', 'overdue'].includes(dueBucket(task))
        && (!taskId || canFollowTask(taskId, task.id, links)))
      .map((task) => ({ link: { kind: 'task' as const, id: task.id }, name: task.title }));
    return [...fromHabits, ...fromTasks];
  }, [habits, roots, links, taskId]);
}

/** "명상하기 완료 후", or null when the link points at something that no longer exists. */
export function useStartLabel(link: TaskLink | undefined): string | null {
  const { data: habits } = useHabits();
  const { byId } = useTaskIndex();
  if (!link) return null;
  const name = link.kind === 'habit' ? habits?.find((habit) => habit.id === link.id)?.name : byId.get(link.id)?.title;
  return name ? name + ' 완료 후' : null;
}

export function StartAfterSheet({ visible, taskId, value, onChange, onClose }: {
  visible: boolean; taskId?: string; value?: TaskLink;
  onChange: (link: TaskLink | undefined) => void; onClose: () => void;
}) {
  const choices = useStartChoices(taskId);
  const pick = (link: TaskLink | undefined) => {
    onChange(link);
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="무엇이 끝나면 시작할까요?">
      <ScrollView style={{ maxHeight: 380 }} keyboardShouldPersistTaps="handled">
        <Row icon="slash" label="조건 없음" trailing={value ? undefined : <Txt variant="small" tone="accent">선택됨</Txt>} onPress={() => pick(undefined)} />
        {choices.map((choice) => (
          <Row
            key={choice.link.kind + choice.link.id}
            icon={choice.link.kind === 'habit' ? 'repeat' : 'check-circle'} label={choice.name}
            trailing={value?.id === choice.link.id ? <Txt variant="small" tone="accent">선택됨</Txt> : undefined}
            onPress={() => pick(choice.link)} />
        ))}
        {choices.length ? null : <Txt tone="muted">연결할 습관이나 오늘 할 일이 아직 없어요.</Txt>}
      </ScrollView>
    </Sheet>
  );
}
