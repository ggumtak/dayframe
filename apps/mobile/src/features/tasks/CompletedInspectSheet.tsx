import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Button, Icon, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { useCompletedTasks, useProjects, useTagNames, useTaskIndex } from '@/data/tasks';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { describeRecurrence, deviceTimeZone, formatDate, formatTime, logicalDateForInstant, logicalToday, Temporal } from '@/lib/dates';
import { radius, space, useTheme } from '@/theme';

import type { CompletedEntry } from './completedEntries';
import { listColor } from './listColors';
import { priorityOption } from './priority';
import { useProjectMetaMap } from './projectMeta';

function MetaLine({ icon, iconColor, text }: { icon: IconName; iconColor?: string; text: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.metaLine}>
      <Icon name={icon} size={15} color={iconColor ?? colors.textFaint} />
      <Txt variant="small" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>{text}</Txt>
    </View>
  );
}

/**
 * What tapping a finished task shows (the shared sheet of every "완료한 일" list): when it was done, its list, repeat,
 * priority, parent, tags and note, then 다시 열기 (a one-off, or an undoable recurring completion) or 할 일 열기 (a repeat
 * that is still open), and 삭제. The host passes the actions (usually `useCompletedEntryActions`), so their undo toasts
 * are the host's.
 */
export function CompletedInspectSheet({ entry, undoable = false, onClose, onReopen, onDelete }: {
  entry: CompletedEntry | null;
  /** True when a recurring completion can be undone back to its occurrence (e.g. today's DoneToday). */
  undoable?: boolean;
  onClose: () => void;
  onReopen?: (entry: CompletedEntry) => void;
  onDelete: (entry: CompletedEntry) => void;
}) {
  const { colors, isDark } = useTheme();
  const prefs = usePersonalPrefs();
  const { data: projects } = useProjects();
  const { data: completedTasks } = useCompletedTasks();
  const projectMeta = useProjectMetaMap();
  const tagNames = useTagNames();
  const { byId } = useTaskIndex();
  const zone = deviceTimeZone();

  const task = entry?.task;
  const at = entry ? Temporal.Instant.from(entry.completedAt).toZonedDateTimeISO(zone) : null;
  const completedDate = entry
    ? (logicalDateForInstant(entry.completedAt, zone, prefs.dayStartHour) ?? at?.toPlainDate() ?? null)
    : null;
  const today = logicalToday(zone, prefs.dayStartHour);
  const project = task?.project_id ? projects?.find((item) => item.id === task.project_id) ?? null : null;
  const meta = project ? projectMeta[project.id] : undefined;
  const tags = task ? tagNames.get(task.id) ?? [] : [];
  const parent = task?.parent_task_id
    ? (byId.get(task.parent_task_id) ?? completedTasks?.find((item) => item.id === task.parent_task_id))
    : undefined;
  const repeat = entry?.isRecurring && task ? describeRecurrence(task.recurrence_rule, task.recurrence_mode) : null;
  const stillOpen = !!task && byId.has(task.id);
  const canReopen = !!entry && !!onReopen && (!entry.isRecurring || undoable);

  const act = (run: (target: CompletedEntry) => void) => {
    if (!entry) return;
    onClose();
    run(entry);
  };

  return (
    <Sheet visible={!!entry} onClose={onClose} title={entry?.isRecurring ? '반복 기록' : '완료 기록'}>
      {entry && task ? (
        <View style={{ gap: space.md }}>
          <Txt variant="bodyStrong">{task.title}</Txt>
          <View style={{ gap: 6 }}>
            {at && completedDate ? (
              <MetaLine
                icon={entry.isRecurring ? 'repeat' : 'check-circle'}
                text={`${formatDate(completedDate, today)} ${formatTime(at.hour * 60 + at.minute, prefs.timeFormat)}`} />
            ) : null}
            <MetaLine
              icon={project ? meta?.icon ?? 'hash' : 'inbox'}
              iconColor={project ? listColor(meta?.color, isDark) ?? colors.textFaint : undefined}
              text={project ? project.name : '미분류'} />
            {repeat ? <MetaLine icon="repeat" text={repeat} /> : null}
            {task.priority < 4 ? <MetaLine icon="flag" text={priorityOption(task.priority)} /> : null}
            {parent ? <MetaLine icon="corner-down-right" text={parent.title} /> : null}
            {tags.length > 0 ? <MetaLine icon="tag" text={tags.map((name) => '@' + name).join('  ')} /> : null}
          </View>
          {task.notes?.trim() ? (
            <View style={[styles.notes, { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="small" tone="muted">{task.notes.trim()}</Txt>
            </View>
          ) : null}
          {entry.isRecurring && stillOpen && canReopen ? (
            <Row
              icon="external-link" label="할 일 열기"
              onPress={() => act((target) => router.push({ pathname: '/task/[id]', params: { id: target.task.id } }))} />
          ) : null}
          <View style={styles.buttons}>
            {canReopen && onReopen ? (
              <Button label="다시 열기" kind="secondary" icon="rotate-ccw" style={{ flex: 1 }} onPress={() => act(onReopen)} />
            ) : entry.isRecurring && stillOpen ? (
              <Button
                label="할 일 열기" kind="secondary" icon="external-link" style={{ flex: 1 }}
                onPress={() => act((target) => router.push({ pathname: '/task/[id]', params: { id: target.task.id } }))} />
            ) : null}
            <Button label="삭제" kind="danger" icon="trash-2" style={{ flex: 1 }} onPress={() => act(onDelete)} />
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  notes: { borderRadius: radius.md, padding: space.md },
  buttons: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
});
