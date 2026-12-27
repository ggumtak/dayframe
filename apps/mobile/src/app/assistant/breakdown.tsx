import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { EmptyState, Icon, IconButton, Loading, safeBack, Txt } from '@/components/ui';
import { useTaskIndex } from '@/data/tasks';
import { BreakdownPanel } from '@/features/ai/Breakdown';
import { AiScreen, KeyGate } from '@/features/ai/components';
import { breakdownRoute } from '@/features/ai/routes';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { useLogicalTodayKey } from '@/lib/clock';
import { formatDue } from '@/lib/dates';
import type { Task } from '@/lib/shared';
import { fontFamily, radius, space, useTheme } from '@/theme';

interface IndexedPickerTask {
  task: Task;
  haystack: string;
  meta: string | null;
}

const PickerRow = memo(function PickerRow({
  item,
  onSelect,
}: {
  item: IndexedPickerTask;
  onSelect: (taskId: string) => void;
}) {
  const { colors } = useTheme();
  const { task, meta } = item;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${task.title} 쪼개기`}
      onPress={() => onSelect(task.id)}
      style={({ pressed }) => [styles.pick, { borderBottomColor: colors.border }, pressed && { opacity: 0.6 }]}>
      <View style={{ flex: 1 }}>
        <Txt variant="body" numberOfLines={2}>
          <PriorityMark priority={task.priority} />
          {task.title}
        </Txt>
        {meta ? <Txt variant="caption" tone="muted">{meta}</Txt> : null}
      </View>
      <Icon name="chevron-right" size={16} color={colors.textFaint} />
    </Pressable>
  );
});

function Picker({ tasks, subtasks }: { tasks: Task[]; subtasks: Map<string, Task[]> }) {
  const { colors } = useTheme();
  const { timeFormat, dayStartHour } = usePersonalPrefs();
  const todayIso = useLogicalTodayKey(dayStartHour);
  const [query, setQuery] = useState('');

  // Pre-sort and precompute haystacks & formatted due labels once per data/date change instead of per keystroke.
  const indexed = useMemo<IndexedPickerTask[]>(() => {
    void todayIso;
    return tasks
      .slice()
      .sort((a, b) => a.priority - b.priority || (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999'))
      .map((task) => {
        const due = formatDue(task, timeFormat, dayStartHour);
        const subs = subtasks.get(task.id)?.length ?? 0;
        const meta = [due, subs ? `하위 작업 ${subs}개` : null].filter(Boolean).join(' · ') || null;
        return {
          task,
          haystack: `${task.title} ${task.notes ?? ''}`.toLowerCase(),
          meta,
        };
      });
  }, [tasks, subtasks, timeFormat, dayStartHour, todayIso]);

  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return indexed.slice(0, 60);
    const out: IndexedPickerTask[] = [];
    for (const item of indexed) {
      if (words.every((word) => item.haystack.includes(word))) {
        out.push(item);
        if (out.length >= 60) break;
      }
    }
    return out;
  }, [indexed, query]);

  const handleSelect = useCallback((taskId: string) => {
    router.push(breakdownRoute(taskId) as never);
  }, []);

  if (!tasks.length) return <EmptyState title="할 일이 없어요." />;

  return (
    <>
      <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted }]}>
        <Icon name="search" size={16} color={colors.textFaint} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="쪼갤 할 일 찾기"
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="쪼갤 할 일 찾기"
          autoCorrect={false}
          returnKeyType="search"
          style={[styles.searchInput, { color: colors.text, fontFamily }]}
        />
        {query ? (
          <IconButton
            name="x"
            label="검색어 지우기"
            size={16}
            color={colors.textFaint}
            onPress={() => setQuery('')}
            style={styles.clearBtn}
          />
        ) : null}
      </View>
      {!filtered.length ? (
        <EmptyState icon="search" title="찾는 할 일이 없어요." />
      ) : (
        filtered.map((item) => <PickerRow key={item.task.id} item={item} onSelect={handleSelect} />)
      )}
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
  else if (taskId && !task) body = <EmptyState icon="search" title="할 일을 찾지 못했어요." message="완료되었거나 삭제된 할 일일 수 있어요." />;
  else if (task) body = <BreakdownPanel key={task.id} task={task} channelKey={`breakdown:${task.id}`} onDone={(added) => {
    // The steps are on the task's own screen.
    if (added) router.replace({ pathname: '/task/[id]', params: { id: task.id } });
    else safeBack();
  }} />;
  else body = <Picker tasks={roots} subtasks={children} />;

  return (
    <AiScreen title={task?.title ?? '큰 일 쪼개기'}>
      <KeyGate>{body}</KeyGate>
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 42,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    marginBottom: space.xs,
  },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 8 },
  clearBtn: { width: 28, height: 28, borderRadius: 14 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
});
