import { memo, type ReactNode, useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, SectionCard, Txt } from '@/components/ui';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { compactTaskSection } from '@/features/today/compactTaskSection';
import { haptic } from '@/lib/haptics';
import type { Habit, Task } from '@/lib/shared';
import { CARD_GAP, space, useTheme } from '@/theme';

import { type TaskListModel, TaskListSheets, TaskRows, useTaskListModel } from './TaskList';
import { toggleTodayGroupFold, useTodayFoldedGroups } from './todayFold';
import { dayQuickAddDefaults, INBOX_GROUP, type TodayGroup } from './todayList';

/**
 * One group of 오늘 when a grouping is picked in the 오늘 menu, with a section header: an eyebrow name with task count
 * that folds the group (a red dot when folded rows include overdue ones), then the rows. On tablets the header
 * also offers an inline `+`; phones use the single add button beside the time tabs.
 */
const GroupSection = memo(function GroupSection({
  group, model, folded, selectedIds, onToggleSelect, focusedTaskId, todayIso, dayIso, isToday = true, hideDate,
  onOrderChange, badge, condensed = false, renderHabits,
}: {
  group: TodayGroup;
  renderHabits?: TodayGroupsProps['renderHabits'];
  condensed?: boolean;
  badge?: import('@/features/tasks/todayList').TodayBadge | null;
  model: TaskListModel;
  folded: boolean;
  selectedIds: Set<string> | null;
  onToggleSelect: (task: Task) => void;
  focusedTaskId?: string | null;
  todayIso?: string;
  dayIso?: string;
  isToday?: boolean;
  hideDate?: boolean;
  onOrderChange?: (tasks: Task[]) => void;
}) {
  const { colors } = useTheme();
  const quickAdd = useQuickAdd();
  const name = group.title ?? (group.projectId ? model.projectNames.get(group.projectId) ?? '목록' : '미분류');
  const count = group.overdue.length + group.due.length + (group.beforeTasks?.length ?? 0) + (group.habits?.length ?? 0);
  const hiddenOverdue = folded && !group.danger ? group.overdue.length : 0;
  // One run of rows (overdue first) so the hairlines between them stay continuous; the 오늘 row shows the date itself.
  const rows = useMemo(() => [...group.overdue, ...group.due], [group.overdue, group.due]);
  const canQuickAdd = !condensed && !group.danger && !selectedIds;

  const openGroupQuickAdd = () => {
    haptic.tap();
    const isProjectGroup = group.projectId !== null || group.key === INBOX_GROUP;
    quickAdd.open({
      ...dayQuickAddDefaults(dayIso, isToday, group.quickAddSlot),
      ...(isProjectGroup ? { projectId: group.projectId } : {}),
      ...(group.quickAddText ? { initialText: group.quickAddText } : {}),
    });
  };

  const header = (
    <View style={styles.headerRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          `${name} ${count}개` + (hiddenOverdue > 0 ? `, 지난 할 일 ${hiddenOverdue}개` : '') + ` ${folded ? '펼치기' : '접기'}`
        }
        accessibilityState={{ expanded: !folded }}
        onPress={() => {
          haptic.tap();
          toggleTodayGroupFold(group.key, todayIso);
        }}
        style={({ pressed }) => [styles.headerToggle, { opacity: pressed ? 0.6 : 1 }]}>
        <Txt
          variant="smallStrong" tone={group.danger ? 'danger' : 'muted'}
          numberOfLines={1} style={{ flexShrink: 1 }} accessibilityRole="header">
          {name}
        </Txt>
        <Txt variant="small" tone="muted" tabular>{count}</Txt>
        {hiddenOverdue > 0 ? <View style={[styles.overdueDot, { backgroundColor: colors.danger }]} /> : null}
        <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={13} color={colors.textFaint} />
      </Pressable>
      {canQuickAdd ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name}에 할 일 추가`}
          hitSlop={8}
          onPress={openGroupQuickAdd}
          style={({ pressed }) => [styles.addBtn, { opacity: pressed ? 0.6 : 1 }]}>
          <Icon name="plus" size={16} color={colors.textFaint} />
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <SectionCard header={header} folded={folded} style={condensed && compactTaskSection}>
      {!folded && group.beforeTasks ? renderHabits?.(group.beforeTasks, false) : null}
      {folded || !rows.length ? null : (
        <TaskRows
          model={model} tasks={rows} hideDate={hideDate} hideProject={!!group.hideProject} onOrderChange={onOrderChange} variant="today"
          selectedIds={selectedIds} onToggleSelect={onToggleSelect} focusedTaskId={focusedTaskId} badge={badge} />
      )}
      {!folded && group.habits ? renderHabits?.(group.habits, !!rows.length) : null}
    </SectionCard>
  );
});

interface TodayGroupsProps {
  groups: TodayGroup[];
  renderHabits?: (habits: Habit[], afterTasks: boolean) => ReactNode;
  condensed?: boolean;
  selectedIds: Set<string> | null;
  onToggleSelect: (task: Task) => void;
  onStartSelect: (task: Task) => void;
  focusedTaskId?: string | null;
  todayIso?: string;
  dayIso?: string;
  isToday?: boolean;
  hideDate?: boolean;
  /** Optional hoisted model from the parent screen so only one sheet tree is mounted. */
  model?: TaskListModel;
  onOrderChange?: (tasks: Task[]) => void;
  /** 오늘's 지금 task, badged where it sits. */
  badge?: import('@/features/tasks/todayList').TodayBadge | null;
}

function TodayGroupsContent({
  groups, model, selectedIds, onToggleSelect, focusedTaskId, todayIso, dayIso, isToday, hideDate, onOrderChange, badge, condensed, renderHabits,
}: Omit<TodayGroupsProps, 'onStartSelect' | 'model'> & { model: TaskListModel }) {
  const folded = useTodayFoldedGroups(todayIso);
  return (
    <View style={[styles.list, condensed && styles.condensedList]}>
      {groups.map((group) => (
        <GroupSection
          key={group.key} group={group} renderHabits={renderHabits} model={model} folded={!selectedIds && folded.has(group.key)}
          selectedIds={selectedIds} onToggleSelect={onToggleSelect} focusedTaskId={focusedTaskId}
          todayIso={todayIso} dayIso={dayIso} isToday={isToday} hideDate={hideDate}
          onOrderChange={onOrderChange} badge={badge} condensed={condensed} />
      ))}
    </View>
  );
}

function TodayGroupsWithOwnModel(props: Omit<TodayGroupsProps, 'model'>) {
  const { model, sheets } = useTaskListModel();
  return (
    <>
      <TodayGroupsContent {...props} model={model} />
      <TaskListSheets sheets={sheets} onStartSelect={props.onStartSelect} />
    </>
  );
}

export const TodayGroups = memo(function TodayGroups(props: TodayGroupsProps) {
  if (props.model) {
    return (
      <TodayGroupsContent
        groups={props.groups} renderHabits={props.renderHabits} model={props.model} selectedIds={props.selectedIds}
        onToggleSelect={props.onToggleSelect} focusedTaskId={props.focusedTaskId} todayIso={props.todayIso}
        dayIso={props.dayIso} isToday={props.isToday} hideDate={props.hideDate}
        onOrderChange={props.onOrderChange} badge={props.badge} condensed={props.condensed} />
    );
  }
  return <TodayGroupsWithOwnModel {...props} />;
});

const styles = StyleSheet.create({
  condensedList: { gap: 6 },
  list: { gap: CARD_GAP },
  headerRow: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm, minHeight: 48 },
  headerToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, minWidth: 0 },
  addBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  overdueDot: { width: 6, height: 6, borderRadius: 3 },
});
