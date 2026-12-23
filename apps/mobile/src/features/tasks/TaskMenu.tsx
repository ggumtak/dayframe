import { TaskAppMenuRow } from '@/features/appLink/AppLink';
import { useTaskKinds } from './useTaskKinds';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { Button, Chip, Divider, Icon, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { attachTagByName, useProjects, useSections, useTags, useTaskActions, useTaskIndex, useTaskTags } from '@/data/tasks';
import { orderProjects } from '@/features/drawer/model';
import { useStartTaskFocus } from '@/features/focus/runtime';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { errorMessage } from '@/lib/api';
import { describeRecurrence, formatDue, formatDurationMinutes, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import type { Priority, Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { listColor } from './listColors';
import { PriorityPicker } from './PriorityPicker';
import { useProjectMetaMap } from './projectMeta';
import { type TaskMoreAction, type TaskMoreKey, useTaskMoreActions } from './useTaskMoreActions';
import { useTaskFlow } from './useTaskFlow';

/** A neutral quick action: no action here outranks the others, so none takes a colour. */
function Action({ icon, label, accessibilityLabel, onPress }: {
  icon: IconName; label: string; accessibilityLabel?: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} onPress={onPress}
      style={({ pressed }) => [styles.action, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={20} color={colors.textMuted} />
      <Txt variant="caption">{label}</Txt>
    </Pressable>
  );
}

/**
 * The common changes for one task in one sheet, without opening it: opened by the keyboard (`m`) and by 지금's ⋯. A long
 * press on a row no longer opens it (it enters multi-select; the BatchBar's ⋯ offers the same secondary actions), and a
 * subtask never gets it (`TaskListSheets` shows `SubtaskMenu` instead). `onSchedule` opens the list's full date picker.
 */
export function TaskMenu({
  task, onClose, onSchedule, onStartSelect, onBreakdown, onCopy,
}: {
  task: Task | null; onClose: () => void; onSchedule: (task: Task) => void; onStartSelect?: (task: Task) => void;
  /** Opens AI로 쪼개기 from the host after this sheet has closed, so two sheets never stack. */
  onBreakdown?: (task: Task) => void;
  /** Copies this task to the in-app clipboard for pasting into another date or list. */
  onCopy?: (task: Task) => void;
}) {
  const [lastTask, setLastTask] = useState<Task | null>(task);
  const [openId, setOpenId] = useState(0);
  const [wasOpen, setWasOpen] = useState(!!task);
  if (task && !wasOpen) {
    setWasOpen(true);
    setOpenId((n) => n + 1);
    setLastTask(task);
  } else if (!task && wasOpen) {
    setWasOpen(false);
  } else if (task && lastTask?.id !== task.id) {
    setOpenId((n) => n + 1);
    setLastTask(task);
  }
  if (!lastTask) return null;
  return (
    <TaskMenuContent
      key={`${lastTask.id}-${openId}`} visible={!!task} task={lastTask}
      onClose={onClose} onSchedule={onSchedule} onStartSelect={onStartSelect} onBreakdown={onBreakdown} onCopy={onCopy} />
  );
}

function TaskMenuContent({
  visible, task: opened, onClose, onSchedule, onStartSelect, onBreakdown, onCopy,
}: {
  visible: boolean; task: Task; onClose: () => void; onSchedule: (task: Task) => void; onStartSelect?: (task: Task) => void;
  onBreakdown?: (task: Task) => void;
  onCopy?: (task: Task) => void;
}) {
  const { colors, isDark } = useTheme();
  const { height } = useWindowDimensions();
  const prefs = usePersonalPrefs();
  const projectMeta = useProjectMetaMap();
  const flow = useTaskFlow();
  const { focusable } = useTaskKinds();
  const startTaskFocus = useStartTaskFocus();
  const actions = useTaskActions();
  const { byId } = useTaskIndex();
  const task = byId.get(opened.id) ?? opened;
  const { data: projects } = useProjects();
  const { data: sections } = useSections();
  const { data: tags } = useTags();
  const { data: taskTags } = useTaskTags();
  const [movingProject, setMovingProject] = useState(false);
  const [editingTags, setEditingTags] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const more = useTaskMoreActions(task, { close: onClose, onBreakdown });
  const action = (key: TaskMoreKey): TaskMoreAction | undefined => more.find((item) => item.key === key);
  const moreRow = (key: TaskMoreKey) => {
    const item = action(key);
    return item ? (
      <Row
        key={key} icon={item.icon} label={item.label} onPress={item.run}
        trailing={item.active ? <Icon name="check" size={18} color={colors.accentText} /> : undefined} />
    ) : null;
  };

  const now = logicalToday(task.timezone, prefs.dayStartHour);
  const due = formatDue(task, prefs.timeFormat, prefs.dayStartHour);
  const repeat = describeRecurrence(task.recurrence_rule, task.recurrence_mode);
  const durationLabel = task.duration_minutes ? formatDurationMinutes(task.duration_minutes) : null;
  const orderedProjects = orderProjects(projects ?? [], projectMeta);
  const projectName = task.project_id ? projects?.find((item) => item.id === task.project_id)?.name : undefined;
  const projectSections = task.project_id
    ? (sections ?? []).filter((section) => section.project_id === task.project_id).sort((a, b) => a.position - b.position)
    : [];
  const attachedTagIds = new Set((taskTags ?? []).filter((link) => link.task_id === task.id).map((link) => link.tag_id));
  const attachedTags = (tags ?? []).filter((tag) => attachedTagIds.has(tag.id));
  const run = (act: () => void) => {
    onClose();
    act();
  };

  const openFocus = () => focusable.has(task.id) && run(() => startTaskFocus(task));

  const addTag = async () => {
    const name = newTag.trim().replace(/^@/, '');
    if (!name) return;
    setNewTag('');
    try {
      await attachTagByName(task.id, name);
      haptic.tap();
    } catch (error) {
      showToast(errorMessage(error), { tone: 'error' });
    }
  };

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        onClose();
        return true;
      }

      if (event.editing) return false;

      if (matchesCombo(event, 'x') || matchesCombo(event, 'space')) {
        run(() => flow.complete(task));
        return true;
      }
      if (matchesCombo(event, 't')) {
        run(() => flow.reschedule(task, now));
        return true;
      }
      if (matchesCombo(event, 'w')) {
        run(() => flow.reschedule(task, now.add({ days: 1 })));
        return true;
      }
      if (matchesCombo(event, 's') || matchesCombo(event, 'd')) {
        run(() => onSchedule(task));
        return true;
      }
      if (
        matchesCombo(event, '1')
        || matchesCombo(event, '2')
        || matchesCombo(event, '3')
        || matchesCombo(event, '4')
      ) {
        haptic.tap();
        actions.update(task.id, { priority: Number(event.key) as Priority });
        return true;
      }
      if (matchesCombo(event, 'u') && !task.parent_task_id) {
        action('addSubtask')?.run();
        return true;
      }
      if (matchesCombo(event, 'f')) {
        openFocus();
        return true;
      }
      if (matchesCombo(event, 'c')) {
        action('copy')?.run();
        return true;
      }
      if (matchesCombo(event, 'enter') || matchesCombo(event, 'o')) {
        run(() => router.push({ pathname: '/task/[id]', params: { id: task.id } }));
        return true;
      }
      if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
        run(() => flow.remove(task));
        return true;
      }

      return true;
    },
    { priority: KEY_PRIORITY.sheet, enabled: visible },
  );

  const listMaxHeight = Math.min(440, Math.max(220, height * 0.56));

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={{ gap: 2, marginBottom: space.md }}>
        <Txt variant="heading" numberOfLines={2}>{task.title}</Txt>
        <Txt variant="small" tone="muted">
          {[due ?? '날짜 없음', durationLabel, repeat, projectName ? '#' + projectName : null].filter(Boolean).join(' · ')}
        </Txt>
      </View>

      <View style={styles.actions}>
        {focusable.has(task.id) && <Action icon="play" label="집중" accessibilityLabel="집중 시작" onPress={openFocus} />}
        <Action icon="sun" label="오늘" onPress={() => run(() => flow.reschedule(task, now))} />
        <Action icon="sunrise" label="내일" onPress={() => run(() => flow.reschedule(task, now.add({ days: 1 })))} />
        <Action icon="calendar" label="일정" accessibilityLabel="날짜·시간" onPress={() => run(() => onSchedule(task))} />
      </View>

      <View style={styles.priorities}>
        <PriorityPicker
          value={task.priority}
          onChange={(priority) => {
            haptic.tap();
            actions.update(task.id, { priority });
          }} />
      </View>

      <ScrollView style={{ maxHeight: listMaxHeight, marginTop: space.sm }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Row icon="check" label="완료" onPress={() => run(() => flow.complete(task))} />
        {moreRow('mit')}
        {!task.parent_task_id && orderedProjects.length ? (
          <>
            <Row
              icon="folder" label="목록 옮기기"
              detail={projectName ?? '미분류'}
              trailing={<Icon name={movingProject ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textFaint} />}
              onPress={() => {
                haptic.tap();
                setMovingProject((open) => !open);
              }} />
            {movingProject ? (
              <View style={{ gap: 6, paddingBottom: space.sm }}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>
                  <Chip
                    icon="inbox" label="미분류" selected={!task.project_id}
                    onPress={() => run(() => {
                      actions.update(task.id, { project_id: null, section_id: null });
                      showToast('미분류로 옮겼습니다.', { why: 'unseen' });
                    })} />
                  {orderedProjects.map((project) => (
                    <Chip
                      key={project.id} icon={projectMeta[project.id]?.icon ?? 'hash'} color={listColor(projectMeta[project.id]?.color, isDark)}
                      label={project.name} selected={task.project_id === project.id}
                      onPress={() => {
                        const hasSections = (sections ?? []).some((s) => s.project_id === project.id);
                        actions.update(task.id, { project_id: project.id, section_id: null });
                        showToast(`#${project.name} 목록으로 옮겼습니다.`, { why: 'unseen' });
                        // When the chosen project has sections, stay open so the user can choose a section in one flow.
                        if (!hasSections) onClose();
                      }} />
                  ))}
                </ScrollView>
                {projectSections.length > 0 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>
                    <Chip
                      icon="minus" label="섹션 없음" selected={!task.section_id}
                      onPress={() => run(() => {
                        actions.update(task.id, { section_id: null });
                        showToast('섹션 지정을 해제했습니다.', { why: 'unseen' });
                      })} />
                    {projectSections.map((section) => (
                      <Chip
                        key={section.id} icon="bookmark" label={section.name} selected={task.section_id === section.id}
                        onPress={() => run(() => {
                          actions.update(task.id, { section_id: section.id });
                          showToast(`‘${section.name}’ 섹션으로 옮겼습니다.`, { why: 'unseen' });
                        })} />
                    ))}
                  </ScrollView>
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}
        <Row
          icon="tag"
          label="태그"
          detail={attachedTags.length ? attachedTags.map((t) => '@' + t.name).join(' ') : '없음'}
          trailing={<Icon name={editingTags ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textFaint} />}
          onPress={() => {
            haptic.tap();
            setEditingTags((open) => !open);
          }} />
        {editingTags ? (
          <View style={styles.tagPane}>
            {tags && tags.length > 0 ? (
              <View style={styles.tagChips}>
                {tags.map((tag) => {
                  const on = attachedTagIds.has(tag.id);
                  return (
                    <Chip
                      key={tag.id}
                      icon="tag"
                      label={tag.name}
                      selected={on}
                      onPress={() => actions.setTags({ taskId: task.id, attach: on ? [] : [tag.id], detach: on ? [tag.id] : [] })} />
                  );
                })}
              </View>
            ) : null}
            <View style={styles.tagInputRow}>
              <TextInput
                value={newTag}
                onChangeText={setNewTag}
                placeholder="새 태그 이름"
                placeholderTextColor={colors.textFaint}
                maxLength={120}
                autoCapitalize="none"
                returnKeyType="done"
                onSubmitEditing={addTag}
                accessibilityLabel="새 태그 이름"
                style={[type.small, styles.tagInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
              <Button label="추가" kind="secondary" disabled={!newTag.trim()} onPress={addTag} style={{ minHeight: 38, paddingHorizontal: space.md }} />
            </View>
          </View>
        ) : null}
        {moreRow('addSubtask')}
        <TaskAppMenuRow taskId={task.id} run={run} />
        <Row icon="maximize-2" label="자세히 보기" onPress={() => run(() => router.push({ pathname: '/task/[id]', params: { id: task.id } }))} />

        <Row
          icon="more-horizontal"
          label="더 많은 작업"
          trailing={<Icon name={moreOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textFaint} />}
          onPress={() => {
            haptic.tap();
            setMoreOpen((open) => !open);
          }} />

        {moreOpen ? (
          <View style={styles.moreGroup}>
            <View style={styles.durations}>
              {([15, 30, 60, 120, null] as (number | null)[]).map((mins) => {
                const active = task.duration_minutes === mins;
                return (
                  <Chip
                    key={mins === null ? 'none' : String(mins)}
                    icon={mins === null ? 'slash' : 'clock'}
                    label={mins === null ? '없음' : formatDurationMinutes(mins)}
                    selected={active}
                    onPress={() => run(() => {
                      actions.update(task.id, { duration_minutes: mins });
                      showToast(mins ? `소요 시간을 ${formatDurationMinutes(mins)}${josa(formatDurationMinutes(mins), '으로/로')} 설정했습니다.` : '소요 시간을 지웠습니다.', { why: 'unseen' });
                    })}
                    style={styles.durationChip} />
                );
              })}
            </View>
            {moreRow('evening')}
            {moreRow('skip')}
            {onStartSelect && !task.parent_task_id ? (
              <Row icon="check-square" label="여러 개 선택" onPress={() => run(() => onStartSelect(task))} />
            ) : null}
            {moreRow('breakdown')}
            {moreRow('resetChecklist')}
            {onCopy ? (
              <Row icon="copy" label="복사" detail="다른 날짜·목록에 붙여넣기" onPress={() => run(() => onCopy(task))} />
            ) : null}
            {moreRow('duplicate')}
            {moreRow('copy')}
          </View>
        ) : null}

        <Divider style={{ marginVertical: space.xs }} />
        <Row icon="trash-2" label="삭제" tone="danger" onPress={() => run(() => flow.remove(task))} />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: space.sm },
  action: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, height: 64, borderRadius: radius.md },
  priorities: { marginTop: space.md },
  moreGroup: { paddingLeft: space.sm, paddingBottom: space.xs },
  durations: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.xs },
  durationChip: { paddingHorizontal: 10 },
  tagPane: { gap: space.xs, paddingBottom: space.sm },
  tagChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tagInputRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  tagInput: { flex: 1, minHeight: 38, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
});
