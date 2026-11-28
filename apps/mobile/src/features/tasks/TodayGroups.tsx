import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { space, useTheme } from '@/theme';

import { type TaskListModel, TaskListSheets, TaskRows, useTaskListModel } from './TaskList';
import { toggleTodayGroupFold, useTodayFoldedGroups } from './todayFold';
import type { TodayGroup } from './todayList';

/**
 * One group of 오늘 when a grouping is picked in the 오늘 menu: a small eyebrow name that folds the group (a red dot
 * when folded rows include overdue ones), then the rows. No icon, count or "+" (DESIGN.md rules 7, 13, 17).
 */
const GroupSection = memo(function GroupSection({
  group, model, folded, selectedIds, onToggleSelect, focusedTaskId, todayIso, sortable,
}: {
  group: TodayGroup;
  model: TaskListModel;
  folded: boolean;
  selectedIds: Set<string> | null;
  onToggleSelect: (task: Task) => void;
  focusedTaskId?: string | null;
  todayIso?: string;
  sortable?: boolean;
}) {
  const { colors } = useTheme();
  const name = group.title ?? (group.projectId ? model.projectNames.get(group.projectId) ?? '목록' : '미분류');
  const count = group.overdue.length + group.due.length;
  const hiddenOverdue = folded && !group.danger ? group.overdue.length : 0;
  // Positions are per list, so only a project group may be dragged into a new order (a mixed group would renumber
  // tasks of several lists and scramble their order in 목록).
  const canSort = !!sortable && !!group.hideProject;

  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          `${name} ${count}개` + (hiddenOverdue > 0 ? `, 기한 지남 ${hiddenOverdue}개` : '') + ` ${folded ? '펼치기' : '접기'}`
        }
        accessibilityState={{ expanded: !folded }}
        onPress={() => {
          haptic.tap();
          toggleTodayGroupFold(group.key, todayIso);
        }}
        style={({ pressed }) => [styles.header, { opacity: pressed ? 0.6 : 1 }]}>
        <Txt
          variant="eyebrow" tone={group.danger ? 'danger' : 'faint'}
          numberOfLines={1} style={{ flexShrink: 1 }} accessibilityRole="header">
          {name}
        </Txt>
        {hiddenOverdue > 0 ? <View style={[styles.overdueDot, { backgroundColor: colors.danger }]} /> : null}
        <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={13} color={colors.textFaint} />
      </Pressable>
      {folded ? null : (
        <View>
          {group.overdue.length ? (
            <TaskRows
              model={model} tasks={group.overdue} hideProject={!!group.hideProject} sortable={canSort} variant="today"
              selectedIds={selectedIds} onToggleSelect={onToggleSelect} focusedTaskId={focusedTaskId} />
          ) : null}
          {group.due.length ? (
            <TaskRows
              model={model} tasks={group.due} hideDate hideProject={!!group.hideProject} sortable={canSort} variant="today"
              selectedIds={selectedIds} onToggleSelect={onToggleSelect} focusedTaskId={focusedTaskId} />
          ) : null}
        </View>
      )}
    </View>
  );
});

interface TodayGroupsProps {
  groups: TodayGroup[];
  selectedIds: Set<string> | null;
  onToggleSelect: (task: Task) => void;
  onStartSelect: (task: Task) => void;
  focusedTaskId?: string | null;
  todayIso?: string;
  /** Optional hoisted model from the parent screen so only one sheet tree is mounted. */
  model?: TaskListModel;
  /** 직접 정렬: rows of project groups can be dragged (other groups mix lists, so they never are). */
  sortable?: boolean;
}

function TodayGroupsContent({
  groups, model, selectedIds, onToggleSelect, focusedTaskId, todayIso, sortable,
}: Omit<TodayGroupsProps, 'onStartSelect' | 'model'> & { model: TaskListModel }) {
  const folded = useTodayFoldedGroups(todayIso);
  return (
    <View style={styles.list}>
      {groups.map((group) => (
        <GroupSection
          key={group.key} group={group} model={model} folded={!selectedIds && folded.has(group.key)}
          selectedIds={selectedIds} onToggleSelect={onToggleSelect} focusedTaskId={focusedTaskId} todayIso={todayIso}
          sortable={sortable} />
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
        groups={props.groups} model={props.model} selectedIds={props.selectedIds}
        onToggleSelect={props.onToggleSelect} focusedTaskId={props.focusedTaskId} todayIso={props.todayIso}
        sortable={props.sortable} />
    );
  }
  return <TodayGroupsWithOwnModel {...props} />;
});

const styles = StyleSheet.create({
  list: { paddingTop: space.xs },
  section: { marginTop: space.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, paddingTop: space.md, minHeight: 36 },
  overdueDot: { width: 6, height: 6, borderRadius: 3 },
});
