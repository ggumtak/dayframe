import { onRecordChange, recordStorage } from '@/features/sync/storage';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform, Pressable, ScrollView as PlainScroll, type ScrollViewInstance, StyleSheet, TextInput,
  type TextInputInstance, View,
} from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { EmptySearch } from '@/components/art';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { closeActiveSwipe } from '@/components/SortableList';
import {
  AppSwitch, Button, Card, Chip, EMPTY_ART, EmptyState, Icon, IconButton, type IconName, Row, safeBack, Screen, SectionCard, Sheet, Txt,
} from '@/components/ui';
import {
  bySchedule, useCompletedTasks, useProjects, useSubtaskProgress, useTagNames, useTags, useTaskIndex,
} from '@/data/tasks';
import { SearchScreens, useSearchScreens } from '@/features/ai/SearchScreens';
import { orderProjects } from '@/features/drawer/model';
import { KEY_PRIORITY, matchesCombo, useInputCapture, useListCursor, useScreenContext, useScreenFocused, useTaskShortcuts } from '@/features/keyboard';
import { RecordsLink } from '@/features/records/RecordsLink';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { withoutNestedSubtasks } from '@/features/tasks/dayEntries';
import { listColor } from '@/features/tasks/listColors';
import { useProjectMetaMap } from '@/features/tasks/projectMeta';
import { type SavedFilter, saveFilter, useSavedFilters } from '@/features/tasks/savedFilters';
import { SelectionBatchBar } from '@/features/tasks/BatchBar';
import { TagManageSheet } from '@/features/tasks/TagManageSheet';
import { CompletedInspectSheet } from '@/features/tasks/CompletedInspectSheet';
import { type CompletedEntry, completedEntryKey, CompletedTaskRow, useCompletedEntryActions } from '@/features/tasks/CompletedTaskRow';
import { ROWS_SHOWN, type TaskListModel, TaskListSheets, TaskRows, useTaskListModel, useTaskRowRenderers } from '@/features/tasks/TaskList';
import { TaskSelectionContext, useTaskSelection } from '@/features/tasks/useTaskSelection';
import { onBack } from '@/lib/back';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, dueDate, formatDate, logicalDateForInstant, logicalDayStart, logicalToday, type PlainDate, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import {
  applyQuickFilters, isQuickFilterKey, matchScore, matchSnippet, type QuickFilterKey, QUICK_FILTER_LABELS as filterLabels,
  type SearchMatchCue, searchTasks,
} from '@/lib/search';
import type { Tag, Task } from '@/lib/shared';
import { isStaleTask } from '@/lib/smart';
import { showToast } from '@/lib/toast';
import { CARD_GAP, CARD_INSET, fontFamily, radius, space, type, useTheme } from '@/theme';

const RECENT_KEY = 'dayframe-recent-searches-v1';
const MAX_RECENT = 10;
const NO_TASKS: Task[] = [];
const taskId = (task: Task) => task.id;
const formatSearchToken = (prefix: string, name: string) => (/\s/.test(name) ? `${prefix}"${name}"` : `${prefix}${name}`);
const savedFilterIcon = (icon: string): IconName => (icon.trim() ? (icon.trim() as IconName) : 'filter');

const SMART_VIEW_ICONS: IconName[] = ['filter', 'star', 'flag', 'calendar', 'clock', 'zap', 'bookmark', 'inbox'];

interface SearchMention {
  kind: 'project' | 'tag';
  prefix: '#' | '@' | '-#' | '-@';
  query: string;
  start: number;
  end: number;
}

function activeSearchMention(text: string, cursor: number): SearchMention | null {
  const pos = Math.max(0, Math.min(text.length, cursor));
  const before = text.slice(0, pos);
  const match = /(?:^|\s)(-?[#@])([^\s"]*)$/.exec(before);
  if (!match) return null;
  const prefix = match[1] as SearchMention['prefix'];
  const query = match[2];
  const tail = /^[^\s"]*/.exec(text.slice(pos))?.[0] ?? '';
  const start = pos - query.length - prefix.length;
  return { kind: prefix.endsWith('#') ? 'project' : 'tag', prefix, query, start, end: pos + tail.length };
}

function applySearchMention(text: string, mention: SearchMention, name: string): string {
  const token = formatSearchToken(mention.prefix, name);
  const before = text.slice(0, mention.start);
  const after = text.slice(mention.end);
  if (!after) return before + token + ' ';
  return before + token + (/^\s/.test(after) ? after : ' ' + after);
}

const filterMeta: { key: QuickFilterKey; label: string; icon: IconName }[] = [
  { key: 'overdue', label: '지난 일', icon: 'alert-circle' },
  { key: 'today', label: '오늘', icon: 'sun' },
  { key: 'week', label: '이번 주', icon: 'calendar' },
  { key: 'p1', label: '!!!', icon: 'flag' },
  { key: 'repeating', label: '반복', icon: 'repeat' },
  { key: 'checklist', label: '하위 작업', icon: 'check-square' },
  { key: 'stale', label: '오래 미룬 일', icon: 'clock' },
  { key: 'unscheduled', label: '날짜 없음', icon: 'inbox' },
];

/** Renders search results with a quiet 1-line match cue beneath rows matched by notes, tag, or project. */
/** Drawn apart from the field above, so a letter typed there shows before the rows for it do. */
const SearchResultRows = memo(function SearchResultRows({
  model, tasks, focusedTaskId, matchCues,
}: {
  model: TaskListModel;
  tasks: Task[];
  focusedTaskId?: string | null;
  matchCues: Map<string, SearchMatchCue>;
}) {
  const { colors } = useTheme();
  const { renderRow, renderSubtasks } = useTaskRowRenderers({
    model, focusedTaskId, inSortable: false,
  });

  const selecting = !!useContext(TaskSelectionContext)?.selecting;
  const [limit, setLimit] = useState(ROWS_SHOWN);
  const cursorAt = focusedTaskId ? tasks.findIndex((task) => task.id === focusedTaskId) : -1;

  if (matchCues.size === 0) {
    return <TaskRows model={model} tasks={tasks} focusedTaskId={focusedTaskId} />;
  }

  // As in every other list: all of them only while selecting, or up to the keyboard cursor.
  const shown = selecting ? tasks : tasks.slice(0, Math.max(limit, cursorAt + 1));
  return (
    <View>
      {shown.map((task, index) => {
        const isLast = index === tasks.length - 1;
        const cue = matchCues.get(task.id);
        const subtasks = renderSubtasks(task, isLast);
        const hasSubtasksOpen = subtasks !== null;
        return (
          <View key={task.id}>
            {renderRow(task, isLast || !!cue)}
            {cue ? (
              <View
                style={[
                  styles.matchCue,
                  !isLast && !hasSubtasksOpen && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
                ]}>
                <Icon
                  name={cue.source === 'notes' ? 'file-text' : cue.source === 'tag' ? 'tag' : 'hash'}
                  size={11}
                  color={colors.textFaint} />
                <Txt variant="caption" tone="faint" numberOfLines={1} style={{ flex: 1 }}>
                  {cue.text}
                </Txt>
              </View>
            ) : null}
            {subtasks}
          </View>
        );
      })}
      {tasks.length > shown.length ? (
        <Pressable accessibilityRole="button" onPress={() => setLimit(shown.length + ROWS_SHOWN)}
          style={({ pressed }) => [styles.moreRows, { opacity: pressed ? 0.6 : 1 }]}>
          <Txt variant="smallStrong" tone="accent">더 보기</Txt>
        </Pressable>
      ) : null}
    </View>
  );
});

/**
 * Finds tasks with Korean 초성 (chosung) matching, structured `#project`, `@tag`, `p1`–`p4`, `due:*`, `has:subtasks`,
 * and `-p4`/`-#project`/`-@tag` filters, composable multi-select quick filters, saved smart views,
 * recent searches, and inspectable completed-task results.
 */
export default function Search() {
  const { colors, isDark } = useTheme();
  const isFocused = useScreenFocused();
  useScreenContext('search', isFocused);
  const prefs = usePersonalPrefs();
  const { tasks } = useTaskIndex();
  const { progress: subtaskProgress } = useSubtaskProgress();
  const { data: completedAll } = useCompletedTasks();
  const { data: projects } = useProjects();
  const projectMeta = useProjectMetaMap();
  const savedFilters = useSavedFilters();
  const { data: tags } = useTags();
  const tagNames = useTagNames();
  const { model, sheets } = useTaskListModel();
  const completedActions = useCompletedEntryActions();
  // Long press on an open result: multi-select. Android back ends it before it leaves the screen.
  const rawSelection = useTaskSelection();

  // Completed-results multi-select, mutually exclusive with open-task selection so the two never conflict.
  const [doneSelectedKeys, setDoneSelectedKeys] = useState<Set<string> | null>(null);
  const [inspectingDone, setInspectingDone] = useState<CompletedEntry | null>(null);

  const openSelection = useMemo(() => ({
    ...rawSelection,
    start: (task: Task) => {
      setDoneSelectedKeys(null);
      rawSelection.start(task);
    },
    enter: () => {
      setDoneSelectedKeys(null);
      rawSelection.enter();
    },
    toggle: (task: Task) => {
      setDoneSelectedKeys(null);
      rawSelection.toggle(task);
    },
    toggleAll: (inView: readonly Task[]) => {
      setDoneSelectedKeys(null);
      rawSelection.toggleAll(inView);
    },
  }), [rawSelection]);

  // The drawer's tags open this screen on `@tag` (`q`).
  const params = useLocalSearchParams<{ q?: string }>();
  const paramQuery = typeof params.q === 'string' ? params.q : undefined;
  const [appliedParamQuery, setAppliedParamQuery] = useState(paramQuery);
  const [typed, setQuery] = useState(() => paramQuery ?? '');
  // What the results are for. It follows the field as soon as there is time, so typing never waits for them.
  const query = useDeferredValue(typed);
  const [inputCursor, setInputCursor] = useState<number | null>(null);
  if (paramQuery !== appliedParamQuery) {
    setAppliedParamQuery(paramQuery);
    if (paramQuery !== undefined) {
      setQuery(paramQuery);
      setInputCursor(null);
    }
  }
  const [quickFilters, setQuickFilters] = useState<Set<QuickFilterKey>>(() => new Set());
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [managingTag, setManagingTag] = useState<Tag | null>(null);

  const [savingView, setSavingView] = useState(false);
  const [viewName, setViewName] = useState('');
  const [viewIcon, setViewIcon] = useState<IconName>('filter');
  const [viewPinned, setViewPinned] = useState(true);

  const searchInput = useRef<TextInputInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    let active = true;
    const apply = (raw: string | null) => {
      if (!active) return;
      if (!raw) { setRecent([]); return; }
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) setRecent(parsed.filter((item): item is string => typeof item === 'string').slice(0, MAX_RECENT));
    };
    void recordStorage.getItem(RECENT_KEY).then(apply).catch(() => {});
    const unsubscribe = onRecordChange(RECENT_KEY, apply);
    return () => { active = false; unsubscribe(); };
  }, []);

  const recordRecent = useCallback((raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setRecent((prev) => {
      const next = [trimmed, ...prev.filter((item) => item.toLowerCase() !== trimmed.toLowerCase())].slice(0, MAX_RECENT);
      recordStorage.setItem(RECENT_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const removeRecent = useCallback((target: string) => {
    haptic.tap();
    setRecent((prev) => {
      const next = prev.filter((item) => item !== target);
      recordStorage.setItem(RECENT_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const clearRecent = () => {
    haptic.tap();
    setRecent([]);
    recordStorage.removeItem(RECENT_KEY).catch(() => {});
  };

  const toggleQuickFilter = useCallback((key: QuickFilterKey) => {
    setQuickFilters((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearAllFilters = useCallback(() => {
    setQuery('');
    setInputCursor(null);
    setQuickFilters(new Set());
  }, []);

  const applySavedFilter = useCallback((filter: SavedFilter) => {
    haptic.tap();
    setQuery(filter.query);
    setInputCursor(null);
    setQuickFilters(new Set(filter.quickFilters.filter(isQuickFilterKey)));
    setIncludeCompleted(filter.includeCompleted);
  }, []);

  const zone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(prefs.dayStartHour, zone);
  const nowDate = useMemo(() => Temporal.PlainDate.from(todayKey), [todayKey]);
  const nowInstant = useMemo(
    () => logicalDayStart(nowDate, zone, prefs.dayStartHour).add({ hours: 12 }),
    [nowDate, zone, prefs.dayStartHour],
  );
  const nowMs = nowInstant.epochMilliseconds;
  const orderedProjects = useMemo(() => orderProjects(projects ?? [], projectMeta), [projects, projectMeta]);
  const sortedTags = useMemo(
    () => [...(tags ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [tags],
  );
  const projectNames = useMemo(() => new Map((projects ?? []).map((project) => [project.id, project.name])), [projects]);

  const filterList = useMemo(() => [...quickFilters], [quickFilters]);
  const active = !!query.trim() || quickFilters.size > 0;

  const filterCtx = useMemo(
    () => ({ subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour }),
    [subtaskProgress, nowMs, prefs.dayStartHour],
  );
  const searchCtx = useMemo(
    () => ({ projectNames, tagNames, subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour }),
    [projectNames, tagNames, subtaskProgress, nowMs, prefs.dayStartHour],
  );

  // Inline `#project` and `@tag` suggestions while typing structured tokens in the search bar.
  const mention = useMemo(
    () => activeSearchMention(typed, inputCursor ?? typed.length),
    [typed, inputCursor],
  );
  const mentionSuggestions = useMemo(() => {
    if (!mention) return [];
    const needle = mention.query.trim();
    if (mention.kind === 'project') {
      const scored = orderedProjects.map((project, idx) => ({
        id: project.id,
        name: project.name,
        icon: projectMeta[project.id]?.icon ?? ('hash' as IconName),
        color: listColor(projectMeta[project.id]?.color, isDark),
        score: needle ? matchScore(project.name, needle) : 1,
        idx,
      }));
      return scored
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || a.idx - b.idx)
        .slice(0, 8);
    }
    const scored = sortedTags.map((tag, idx) => ({
      id: tag.id,
      name: tag.name,
      icon: 'tag' as IconName,
      color: undefined,
      score: needle ? matchScore(tag.name, needle) : 1,
      idx,
    }));
    return scored
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.idx - b.idx)
      .slice(0, 8);
  }, [mention, orderedProjects, projectMeta, isDark, sortedTags]);

  const results = useMemo(() => {
    if (!active) return [];
    const pool = quickFilters.size > 0 ? applyQuickFilters(tasks, quickFilters, filterCtx) : tasks;
    const matched = query.trim() ? searchTasks(pool, query, searchCtx) : [...pool].sort(bySchedule);
    return withoutNestedSubtasks(matched);
  }, [active, query, quickFilters, tasks, filterCtx, searchCtx]);

  const matchCues = useMemo(() => {
    const map = new Map<string, SearchMatchCue>();
    if (!query.trim()) return map;
    for (const task of results) {
      const cue = matchSnippet(task, query, searchCtx);
      if (cue) map.set(task.id, cue);
    }
    return map;
  }, [results, query, searchCtx]);

  // Without 완료 포함, finished tasks are looked through only when no open one matches, to say that they do.
  const completedMatches = useMemo(() => {
    if (!active || (!includeCompleted && results.length)) return [];
    const pool = quickFilters.size > 0 ? applyQuickFilters(completedAll ?? [], quickFilters, filterCtx) : (completedAll ?? []);
    if (query.trim()) return searchTasks(pool, query, searchCtx).slice(0, 30);
    return [...pool]
      .sort((a, b) => Date.parse(b.completed_at ?? '') - Date.parse(a.completed_at ?? ''))
      .slice(0, 30);
  }, [includeCompleted, active, results.length, quickFilters, completedAll, filterCtx, query, searchCtx]);
  const completedResults = includeCompleted ? completedMatches : NO_TASKS;
  const completedEntries = useMemo<CompletedEntry[]>(() => completedResults.flatMap((task) => (task.completed_at ? [{
    key: completedEntryKey(task.id, task.completed_at), task, completedAt: task.completed_at, isRecurring: false,
  }] : [])), [completedResults]);
  const completedMeta = useCallback((entry: CompletedEntry) => {
    const day = logicalDateForInstant(entry.completedAt, zone, prefs.dayStartHour);
    const dateLabel = day ? formatDate(day, nowDate) : '';
    const cue = query.trim() ? matchSnippet(entry.task, query, searchCtx) : null;
    if (dateLabel && cue) return `${dateLabel} · ${cue.text}`;
    return dateLabel || cue?.text || undefined;
  }, [zone, prefs.dayStartHour, nowDate, query, searchCtx]);

  const screens = useSearchScreens(query, results.length > 0 || completedEntries.length > 0);
  const doneSelecting = doneSelectedKeys !== null && completedEntries.length > 0;
  const doneSelectedEntries = useMemo(
    () => (doneSelecting ? completedEntries.filter((entry) => doneSelectedKeys.has(entry.key)) : []),
    [doneSelecting, completedEntries, doneSelectedKeys],
  );
  const doneReopenableEntries = useMemo(
    () => doneSelectedEntries.filter((entry) => !entry.isRecurring),
    [doneSelectedEntries],
  );
  const allDoneSelected = doneSelecting && doneSelectedEntries.length === completedEntries.length;

  useFocusEffect(useCallback(() => {
    if (!doneSelecting) return undefined;
    return onBack(() => {
      setDoneSelectedKeys(null);
      return true;
    });
  }, [doneSelecting]));
  useFocusEffect(useCallback(() => () => setDoneSelectedKeys(null), []));

  const startDoneSelect = useCallback((entry: CompletedEntry) => {
    rawSelection.clear();
    setDoneSelectedKeys(new Set([entry.key]));
  }, [rawSelection]);

  const enterDoneSelect = useCallback(() => {
    haptic.tap();
    rawSelection.clear();
    setDoneSelectedKeys(new Set());
  }, [rawSelection]);

  const toggleDoneSelect = useCallback((entry: CompletedEntry) => {
    rawSelection.clear();
    setDoneSelectedKeys((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(entry.key)) next.delete(entry.key);
      else next.add(entry.key);
      return next;
    });
  }, [rawSelection]);

  const counts = useMemo(() => {
    const map: Record<QuickFilterKey, number> = {
      overdue: 0, today: 0, week: 0, p1: 0, repeating: 0, checklist: 0, stale: 0, unscheduled: 0,
    };
    // A subtask is counted only where its parent is not, as the opened list shows it (withoutNestedSubtasks).
    const listed = new Map<string, Set<QuickFilterKey>>();
    const children: Task[] = [];
    const todayByZone = new Map<string, PlainDate>([[zone, nowDate]]);
    for (const task of tasks) {
      const keys = new Set<QuickFilterKey>();
      if (!task.due_at) {
        keys.add('unscheduled');
      } else {
        const due = dueDate(task);
        if (due) {
          let taskToday = todayByZone.get(task.timezone);
          if (!taskToday) {
            taskToday = logicalToday(task.timezone, prefs.dayStartHour, nowInstant);
            todayByZone.set(task.timezone, taskToday);
          }
          const delta = taskToday.until(due, { largestUnit: 'days' }).days;
          if (delta < 0) keys.add('overdue');
          else if (delta === 0) {
            keys.add('today');
            keys.add('week');
          } else if (delta <= 7) {
            keys.add('week');
          }
        }
      }
      if (task.priority === 1) keys.add('p1');
      if (task.recurrence_rule) keys.add('repeating');
      if ((subtaskProgress.get(task.id)?.total ?? 0) > 0) keys.add('checklist');
      if (isStaleTask(task, nowMs, 14, prefs.dayStartHour)) keys.add('stale');
      listed.set(task.id, keys);
      if (task.parent_task_id) children.push(task);
      for (const key of keys) map[key] += 1;
    }
    for (const child of children) {
      const above = listed.get(child.parent_task_id!);
      if (above) for (const key of listed.get(child.id)!) if (above.has(key)) map[key] -= 1;
    }
    return map;
  }, [tasks, zone, nowDate, nowInstant, nowMs, prefs.dayStartHour, subtaskProgress]);

  const projectCounts = useMemo(() => {
    const map = new Map<string, number>();
    const listOf = new Map(tasks.map((task) => [task.id, task.project_id]));
    for (const task of tasks) {
      if (task.parent_task_id && listOf.get(task.parent_task_id) === task.project_id) continue;
      if (task.project_id) map.set(task.project_id, (map.get(task.project_id) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  // Wrap row open so tapping any result records the typed query in recent searches.
  const searchModel = useMemo(() => ({
    ...model,
    open: (task: Task) => {
      if (query.trim()) recordRecent(query);
      model.open(task);
    },
  }), [model, query, recordRecent]);

  const activeTitle = useMemo(() => {
    if (filterList.length === 0) return '할 일';
    if (filterList.length === 1) return filterLabels[filterList[0]];
    return filterList.map((k) => filterLabels[k]).join(' · ');
  }, [filterList]);

  const openSaveSmartView = () => {
    const suggested = typed.trim()
      ? (filterList.length ? `${filterList.map((k) => filterLabels[k]).join(' · ')} (${typed.trim()})` : typed.trim())
      : filterList.map((k) => filterLabels[k]).join(' · ');
    const defaultIcon: IconName = filterList.length === 1
      ? (filterMeta.find((item) => item.key === filterList[0])?.icon ?? 'flag')
      : 'filter';
    setViewName(suggested.slice(0, 40));
    setViewIcon(SMART_VIEW_ICONS.includes(defaultIcon) ? defaultIcon : 'filter');
    setViewPinned(true);
    setSavingView(true);
  };

  const confirmSaveSmartView = () => {
    const trimmed = viewName.trim();
    if (!trimmed) return;
    haptic.success();
    saveFilter({
      name: trimmed,
      icon: viewIcon,
      query: typed.trim(),
      quickFilters: filterList,
      includeCompleted,
      pinned: viewPinned,
    });
    setSavingView(false);
    showToast(viewPinned ? `‘${trimmed}’ 필터를 목록 탭에 고정했어요.` : `‘${trimmed}’ 필터를 저장했어요.`, { why: 'unseen' });
  };

  const anySheetOpen = !!managingTag || !!inspectingDone || !!sheets.scheduling || !!sheets.menu || savingView;
  const shortcutsEnabled = isFocused && !anySheetOpen;
  useInputCapture({ arrows: true, enabled: shortcutsEnabled && results.length > 0 });
  const cursor = useListCursor(results, taskId, {
    enabled: shortcutsEnabled,
    scrollRef,
    estimatedRowHeight: 64,
  });

  useTaskShortcuts(cursor, {
    enabled: shortcutsEnabled,
    priority: KEY_PRIORITY.screen,
    selecting: openSelection.selecting,
    onToggleSelect: openSelection.toggle,
    onStartSelect: openSelection.start,
    onSchedule: sheets.setScheduling,
    onOpenMenu: sheets.setMenu,
    onToggleSubtasks: model.toggleSubtasks,
    onAddSubtask: model.addSubtask,
    onBefore: (event) => {
      if (matchesCombo(event, 'arrowdown') || matchesCombo(event, 'ctrl+j')) {
        if (results.length > 0) {
          cursor.move(1);
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'arrowup')) {
        if (results.length > 0) {
          if (cursor.focusedIndex <= 0) {
            cursor.clear();
            searchInput.current?.focus();
          } else {
            cursor.move(-1);
          }
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'enter') || matchesCombo(event, 'mod+enter')) {
        if (cursor.focusedItem) {
          if (!event.repeat) {
            recordRecent(query);
            router.push({ pathname: '/task/[id]', params: { id: cursor.focusedItem.id } });
          }
          return true;
        }
        if (!event.editing && results.length > 0) {
          if (!event.repeat) {
            recordRecent(query);
            router.push({ pathname: '/task/[id]', params: { id: results[0].id } });
          }
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'alt+c')) {
        if (active) {
          if (!event.repeat) setIncludeCompleted((prev) => !prev);
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'escape')) {
        if (event.repeat) return true;
        if (doneSelecting) {
          setDoneSelectedKeys(null);
          return true;
        }
        if (cursor.focusedId) {
          cursor.clear();
          searchInput.current?.focus();
          return true;
        }
        if (active || typed) {
          clearAllFilters();
          return true;
        }
        safeBack();
        return true;
      }
      if (!event.editing && matchesCombo(event, '/')) {
        searchInput.current?.focus();
        return true;
      }
      return false;
    },
  });

  return (
    <TaskSelectionContext.Provider value={openSelection}><Screen>
      <View style={styles.bar}>
        <IconButton name="arrow-left" label="뒤로" onPress={safeBack} />
        <View style={[styles.field, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name="search" size={18} color={colors.textMuted} />
          <TextInput
            ref={searchInput}
            value={typed}
            onChangeText={setQuery}
            onSelectionChange={(event) => setInputCursor(event.nativeEvent.selection.end)}
            onSubmitEditing={() => {
              recordRecent(typed);
              if (cursor.focusedItem) {
                router.push({ pathname: '/task/[id]', params: { id: cursor.focusedItem.id } });
              }
            }}
            autoFocus={!params.q}
            placeholder={filterList.length > 0 ? `${activeTitle} 검색` : '검색'}
            accessibilityLabel="검색어"
            placeholderTextColor={colors.textFaint} returnKeyType="search" autoCorrect={false}
            style={[{ fontFamily, flex: 1, minWidth: 0, color: colors.text, fontSize: 15, paddingVertical: 10 }, Platform.select({ web: { outlineStyle: 'none' } as object, default: {} })]} />
          {typed.length > 0 || quickFilters.size > 0 ? (
            <IconButton
              name="x"
              label={typed.length > 0 ? '검색어 지우기' : '필터 해제'}
              size={18}
              color={colors.textMuted}
              onPress={() => {
                if (typed.length > 0) {
                  setQuery('');
                  setInputCursor(null);
                } else {
                  setQuickFilters(new Set());
                }
              }} />
          ) : null}
        </View>
      </View>

      {mention && mentionSuggestions.length > 0 ? (
        <PlainScroll
          horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always"
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: space.sm, gap: 6 }}>
          {mentionSuggestions.map((item) => (
            <Chip
              key={item.id}
              icon={item.icon}
              color={item.color}
              label={`${mention.prefix}${item.name}`}
              onPress={() => {
                const next = applySearchMention(typed, mention, item.name);
                setQuery(next);
                setInputCursor(null);
                requestAnimationFrame(() => searchInput.current?.focus());
              }} />
          ))}
        </PlainScroll>
      ) : null}

      {active ? (
        <View style={{ gap: 6, paddingBottom: space.sm }}>
          <PlainScroll
            horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: space.lg, gap: 6 }}>
            {filterMeta.map((item) => {
              const selected = quickFilters.has(item.key);
              const count = counts[item.key];
              if (item.key === 'stale' && !selected && count === 0) return null;
              return (
                <Chip
                  key={item.key}
                  icon={item.icon}
                  label={selected ? `${item.label} ×` : `${item.label}${count ? ' ' + count : ''}`}
                  selected={selected}
                  tone={!selected && item.key === 'overdue' && count > 0 ? 'danger' : undefined}
                  onPress={() => toggleQuickFilter(item.key)} />
              );
            })}
          </PlainScroll>
          <View style={{ paddingHorizontal: space.lg, flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' }}>
            <Chip
              icon="check-circle" label="완료 포함" selected={includeCompleted}
              onPress={() => setIncludeCompleted((prev) => !prev)} />
            <Chip
              icon="bookmark" label="필터 저장"
              onPress={openSaveSmartView} />
          </View>
        </View>
      ) : null}

      {openSelection.selecting || doneSelecting ? null : <RecordsLink query={typed} onOpen={() => recordRecent(typed)} />}

      <ScreenKeyboardAvoid scroll={scrollRef}>
        <ScrollView
          ref={scrollRef} onScrollBeginDrag={closeActiveSwipe} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: openSelection.selecting ? 180 : space.xxl * 2, flexGrow: 1 }}>
          {openSelection.selecting || doneSelecting ? null : <SearchScreens screens={screens} onOpen={() => recordRecent(query)} />}
          {!active ? (
            <View style={styles.cards}>
              {recent.length > 0 ? (
                <Card style={styles.group}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Txt variant="section" tone="muted">최근 검색</Txt>
                    <Pressable hitSlop={8} onPress={clearRecent}>
                      <Txt variant="caption" tone="faint">지우기</Txt>
                    </Pressable>
                  </View>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                    {recent.map((item) => (
                      <View key={item} style={[styles.recentChip, { borderColor: colors.border }]}>
                        <Pressable
                          accessibilityRole="button" accessibilityLabel={`최근 검색 ${item}`}
                          onPress={() => {
                            haptic.tap();
                            setQuery(item);
                            setInputCursor(null);
                          }}
                          style={({ pressed }) => [styles.recentMain, { opacity: pressed ? 0.6 : 1 }]}>
                          <Icon name="clock" size={13} color={colors.textFaint} />
                          <Txt variant="smallStrong" tone="muted" numberOfLines={1}>{item}</Txt>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button" accessibilityLabel={`${item} 최근 검색 삭제`} hitSlop={6}
                          onPress={() => removeRecent(item)}
                          style={({ pressed }) => [styles.recentRemove, { opacity: pressed ? 0.5 : 1 }]}>
                          <Icon name="x" size={13} color={colors.textFaint} />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </Card>
              ) : null}

              {savedFilters.length > 0 ? (
                <Card style={styles.group}>
                  <Txt variant="section" tone="muted">저장된 필터</Txt>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                    {savedFilters.map((filter) => (
                      <Chip
                        key={filter.id}
                        icon={savedFilterIcon(filter.icon)}
                        label={filter.name}
                        onPress={() => applySavedFilter(filter)} />
                    ))}
                  </View>
                </Card>
              ) : null}

              <Card style={styles.group}>
                <Txt variant="section" tone="muted">필터</Txt>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                  {filterMeta.map((item) => {
                    const count = counts[item.key];
                    if (item.key === 'stale' && count === 0) return null;
                    return (
                      <Chip
                        key={item.key}
                        icon={item.icon}
                        label={`${item.label}${count ? ' ' + count : ''}`}
                        tone={item.key === 'overdue' && count > 0 ? 'danger' : undefined}
                        onPress={() => toggleQuickFilter(item.key)} />
                    );
                  })}
                </View>
              </Card>

              {orderedProjects.length ? (
                <Card style={styles.group}>
                  <Txt variant="section" tone="muted">목록</Txt>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                    {orderedProjects.map((project) => {
                      const meta = projectMeta[project.id];
                      const count = projectCounts.get(project.id) ?? 0;
                      return (
                        <Chip
                          key={project.id}
                          icon={meta?.icon ?? 'hash'}
                          color={listColor(meta?.color, isDark)}
                          label={`${project.name}${count ? ' ' + count : ''}`}
                          onPress={() => {
                            const token = formatSearchToken('#', project.name);
                            setQuery(token + ' ');
                            setInputCursor(null);
                            recordRecent(token);
                          }} />
                      );
                    })}
                  </View>
                </Card>
              ) : null}

              {sortedTags.length ? (
                <Card style={styles.group}>
                  <Txt variant="section" tone="muted">태그</Txt>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                    {sortedTags.map((tag) => (
                      <Pressable
                        key={tag.id} accessibilityRole="button" accessibilityLabel={`@${tag.name} 태그 검색`}
                        onPress={() => {
                          haptic.tap();
                          const token = formatSearchToken('@', tag.name);
                          setQuery(token + ' ');
                          setInputCursor(null);
                          recordRecent(token);
                        }}
                        onLongPress={() => {
                          haptic.medium();
                          setManagingTag(tag);
                        }}
                        style={({ pressed }) => [styles.tagChip, { borderColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                        <Icon name="tag" size={13} color={colors.textFaint} />
                        <Txt variant="smallStrong">{tag.name}</Txt>
                      </Pressable>
                    ))}
                  </View>
                </Card>
              ) : null}

              <Pressable
                accessibilityRole="button" accessibilityLabel="완료한 일 보기" onPress={() => router.push('/completed')}
                style={({ pressed }) => [styles.link, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
                <Icon name="check-circle" size={18} color={colors.textMuted} />
                <Txt style={{ flex: 1 }}>완료한 일</Txt>
                <Icon name="chevron-right" size={18} color={colors.textFaint} />
              </Pressable>
            </View>
          ) : results.length > 0 || completedResults.length > 0 ? (
            <View style={[styles.cards, { padding: 0, paddingTop: 2 }]}>
              {results.length > 0 ? (
                <SectionCard
                  title={activeTitle} count={results.length}
                  action={(
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={openSelection.selecting ? '선택 취소' : '할 일 여러 개 선택'}
                      hitSlop={8}
                      onPress={() => {
                        haptic.tap();
                        if (openSelection.selecting) openSelection.clear();
                        else openSelection.enter();
                      }}
                      style={({ pressed }) => [styles.doneTextBtn, { opacity: pressed ? 0.6 : 1 }]}>
                      <Txt variant="caption" tone={openSelection.selecting ? 'accent' : 'faint'} style={styles.doneStrong}>
                        {openSelection.selecting ? '취소' : '선택'}
                      </Txt>
                    </Pressable>
                  )}>
                  <SearchResultRows model={searchModel} tasks={results} focusedTaskId={cursor.focusedId} matchCues={matchCues} />
                </SectionCard>
              ) : null}
              {completedEntries.length > 0 ? (
                <SectionCard
                  header={(
                    <View style={styles.doneHeaderRow}>
                      {doneSelecting ? (
                        <>
                          <View style={[styles.doneHeaderLead, styles.doneTitle]}>
                            <Txt variant="smallStrong" tone="muted" tabular numberOfLines={1}>{doneSelectedEntries.length}개</Txt>
                          </View>
                          <View style={styles.doneSelectActions}>
                            <Pressable
                              accessibilityRole="button" accessibilityLabel={allDoneSelected ? '모두 해제' : '모두 선택'} hitSlop={8}
                              onPress={() => {
                                haptic.tap();
                                rawSelection.clear();
                                setDoneSelectedKeys(allDoneSelected ? new Set() : new Set(completedEntries.map((entry) => entry.key)));
                              }}
                              style={({ pressed }) => [styles.doneTextBtn, { opacity: pressed ? 0.6 : 1 }]}>
                              <Txt variant="caption" tone="muted" style={styles.doneStrong}>{allDoneSelected ? '모두 해제' : '모두 선택'}</Txt>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button" accessibilityLabel={`선택한 완료 기록 ${doneReopenableEntries.length}개 완료 취소`}
                              disabled={doneReopenableEntries.length === 0} hitSlop={8}
                              onPress={() => {
                                const targets = [...doneReopenableEntries];
                                setDoneSelectedKeys(null);
                                completedActions.reopenMany(targets);
                              }}
                              style={({ pressed }) => [
                                styles.doneActionPill,
                                { backgroundColor: colors.surfaceMuted, opacity: doneReopenableEntries.length === 0 ? 0.45 : pressed ? 0.7 : 1 },
                              ]}>
                              <Txt variant="caption" tone="default" style={styles.doneStrong}>완료 취소</Txt>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button" accessibilityLabel={`선택한 완료 기록 ${doneSelectedEntries.length}개 삭제`}
                              disabled={doneSelectedEntries.length === 0} hitSlop={8}
                              onPress={() => {
                                const targets = [...doneSelectedEntries];
                                setDoneSelectedKeys(null);
                                completedActions.remove(targets);
                              }}
                              style={({ pressed }) => [
                                styles.doneActionPill,
                                { backgroundColor: colors.dangerSoft, opacity: doneSelectedEntries.length === 0 ? 0.45 : pressed ? 0.7 : 1 },
                              ]}>
                              <Txt variant="caption" tone="danger" style={styles.doneStrong}>삭제</Txt>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button" accessibilityLabel="선택 끝내기" hitSlop={8}
                              onPress={() => {
                                haptic.tap();
                                setDoneSelectedKeys(null);
                              }}
                              style={({ pressed }) => [styles.doneTextBtn, { opacity: pressed ? 0.6 : 1 }]}>
                              <Txt variant="caption" tone="muted" style={styles.doneStrong}>닫기</Txt>
                            </Pressable>
                          </View>
                        </>
                      ) : (
                        <>
                          <View style={[styles.doneHeaderLead, styles.doneTitle]}>
                            <Txt variant="eyebrow" tone="muted" accessibilityRole="header">완료한 일</Txt>
                            <Txt variant="small" tone="faint" tabular>{completedEntries.length}</Txt>
                          </View>
                          <Pressable
                            accessibilityRole="button" accessibilityLabel="완료 기록 여러 개 선택" hitSlop={8}
                            onPress={enterDoneSelect}
                            style={({ pressed }) => [styles.doneTextBtn, { opacity: pressed ? 0.6 : 1 }]}>
                            <Txt variant="caption" tone="faint" style={styles.doneStrong}>선택</Txt>
                          </Pressable>
                        </>
                      )}
                    </View>
                  )}>
                  {completedEntries.map((entry, index) => (
                    <CompletedTaskRow
                      key={entry.key} entry={entry} meta={completedMeta(entry)} last={index === completedEntries.length - 1}
                      selecting={doneSelecting} selected={doneSelecting && !!doneSelectedKeys?.has(entry.key)}
                      onPress={(target) => {
                        if (query.trim()) recordRecent(query);
                        setInspectingDone(target);
                      }}
                      onToggleSelect={toggleDoneSelect}
                      onStartSelect={startDoneSelect}
                      onReopen={completedActions.reopen}
                      onDelete={(target) => completedActions.remove([target])} />
                  ))}
                </SectionCard>
              ) : null}
            </View>
          ) : (
            <EmptyState
              icon="search" art={<EmptySearch size={EMPTY_ART} />}
              title="검색 결과가 없어요."
              action={filterList.length > 0 && !query.trim() && includeCompleted ? (
                <Button label="필터 해제" kind="secondary" onPress={() => setQuickFilters(new Set())} />
              ) : !includeCompleted ? (
                <Button label={completedMatches.length ? `완료 포함 ${completedMatches.length}` : '완료 포함'} kind="secondary" onPress={() => setIncludeCompleted(true)} />
              ) : undefined} />
          )}
        </ScrollView>
      </ScreenKeyboardAvoid>

      <Sheet visible={savingView} onClose={() => setSavingView(false)} title="필터 저장">
        <View style={{ gap: space.md }}>
          <TextInput
            value={viewName} onChangeText={setViewName} autoFocus maxLength={60}
            placeholder="필터 이름" placeholderTextColor={colors.textFaint}
            returnKeyType="done" onSubmitEditing={confirmSaveSmartView} accessibilityLabel="필터 이름"
            style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
          <View style={{ gap: 6 }}>
            <Txt variant="caption" tone="muted">아이콘</Txt>
            <View style={styles.iconGrid}>
              {SMART_VIEW_ICONS.map((ic) => {
                const selected = viewIcon === ic;
                return (
                  <Pressable
                    key={ic} accessibilityRole="button" accessibilityLabel={'아이콘 ' + ic}
                    onPress={() => {
                      haptic.tap();
                      setViewIcon(ic);
                    }}
                    style={[
                      styles.iconPick,
                      {
                        borderColor: selected ? colors.accent : colors.border,
                        backgroundColor: selected ? colors.accentSoft : 'transparent',
                      },
                    ]}>
                    <Icon name={ic} size={17} color={selected ? colors.accentText : colors.textMuted} />
                  </Pressable>
                );
              })}
            </View>
          </View>
          <Row
            icon="bookmark" label="목록 탭에 고정"
            trailing={(
              <AppSwitch value={viewPinned} onValueChange={setViewPinned} />
            )} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="취소" kind="secondary" onPress={() => setSavingView(false)} style={{ flex: 1 }} />
            <Button label="저장" disabled={!viewName.trim()} onPress={confirmSaveSmartView} style={{ flex: 1 }} />
          </View>
        </View>
      </Sheet>

      <CompletedInspectSheet
        entry={inspectingDone} onClose={() => setInspectingDone(null)}
        onReopen={completedActions.reopen} onDelete={(entry) => completedActions.remove([entry])} />

      <TagManageSheet visible={!!managingTag} tag={managingTag} onClose={() => setManagingTag(null)} />

      <SelectionBatchBar selection={openSelection} inView={results} />
      <TaskListSheets sheets={sheets} />
    </Screen></TaskSelectionContext.Provider>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm, paddingVertical: space.sm },
  field: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, paddingLeft: space.md },
  recentChip: {
    flexDirection: 'row', alignItems: 'center', borderRadius: radius.sm, borderWidth: 1, minHeight: 34, paddingLeft: 10, paddingRight: 4,
  },
  recentMain: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 6, paddingRight: 4, maxWidth: 200 },
  recentRemove: { padding: 5, alignItems: 'center', justifyContent: 'center' },
  tagChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, minHeight: 32, borderRadius: radius.sm, borderWidth: 1,
  },
  cards: { padding: CARD_INSET, paddingTop: 2, gap: CARD_GAP },
  group: { gap: space.sm, padding: space.md },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card },
  input: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
  iconGrid: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  iconPick: {
    width: 38, height: 38, borderRadius: radius.md, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center',
  },
  moreRows: { padding: space.lg, alignItems: 'center' },
  matchCue: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    marginLeft: space.lg + 22 + space.md, marginRight: space.lg,
    marginTop: -4, paddingBottom: 9,
  },
  doneHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.lg, minHeight: 38 },
  doneHeaderLead: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  doneTitle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: space.lg },
  doneSelectActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'flex-end' },
  doneTextBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  doneStrong: { fontWeight: '700' },
  doneActionPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
});
