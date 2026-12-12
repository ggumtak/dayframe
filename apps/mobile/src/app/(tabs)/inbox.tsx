import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { router, useLocalSearchParams } from 'expo-router';
import { Children, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Platform, Pressable, ScrollView as PlainScroll, type ScrollViewInstance, StyleSheet, TextInput, useWindowDimensions, View,
} from 'react-native';
import { RefreshControl, ScrollView } from 'react-native-gesture-handler';
import Svg, { Circle } from 'react-native-svg';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import {
  AppSwitch, Button, Chip, Divider, Header, Icon, IconButton, type IconName, Loading, ProgressBar, Row, Screen,
  SectionCard, Sheet, Txt,
} from '@/components/ui';
import { SortScrollContext, useSortScroll } from '@/components/SortableList';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import {
  byPosition, byPriority, bySchedule, byTitle, useCompletedTasks, useProjectActions, useProjects,
  useSectionActions, useSections, useSubtaskProgress, useTagNames, useTaskActions, useTaskIndex,
} from '@/data/tasks';
import {
  clipboardSummaryLabel, pasteLocationLabel, pasteTasksFromClipboard, useItemClipboard,
} from '@/features/clipboard/itemClipboard';
import { PasteBanner } from '@/features/clipboard/PasteBanner';
import {
  type HardwareKeyEvent, KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor, useScreenContext, useScreenFocused, useTaskShortcuts,
} from '@/features/keyboard';
import { orderProjects } from '@/features/drawer/model';
import { FAB_CLEARANCE, FAB_MARGIN, FAB_SIZE, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { SelectionBatchBar } from '@/features/tasks/BatchBar';
import { withoutNestedSubtasks } from '@/features/tasks/dayEntries';
import { EmptyTaskCard } from '@/features/tasks/EmptyTaskCard';
import { LIST_COLORS, listColor, listColorEntry } from '@/features/tasks/listColors';
import { AssignDate } from '@/features/tasks/PlanDates';
import { unscheduledIds } from '@/features/tasks/planningDays';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { deleteProjectMeta, patchProjectMeta, PROJECT_COLORS, PROJECT_ICONS, setProjectMeta, useProjectMetaMap } from '@/features/tasks/projectMeta';
import { CompletedEntriesCard } from '@/features/tasks/CompletedEntriesCard';
import { type CompletedEntry, completedEntryKey } from '@/features/tasks/CompletedTaskRow';
import { TagManageSheet } from '@/features/tasks/TagManageSheet';
import {
  deleteSavedFilter, pinnedSavedFilters, renameFilter, type SavedFilter, toggleSavedFilterPin, useSavedFilters,
} from '@/features/tasks/savedFilters';
import { positionsFor, TaskListSheets, TaskRows, useTaskListModel } from '@/features/tasks/TaskList';
import { TemplatesSheet } from '@/features/tasks/TemplatesSheet';
import { useScreenDefaults } from '@/features/tasks/useScreenDefaults';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { TaskSelectionContext, useTaskSelection } from '@/features/tasks/useTaskSelection';
import { api } from '@/lib/api';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone, dueDate, formatDate, logicalDateForInstant, logicalDayStart, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { usePersistentState } from '@/lib/persist';
import { applyQuickFilters, searchTasks } from '@/lib/search';
import type { Project, Section, Task } from '@/lib/shared';
import { bySmartRank } from '@/lib/smart';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { CARD_GAP, CARD_INSET, radius, space, type, useTheme } from '@/theme';

type Scope = 'all' | 'inbox' | string;
type SortMode = 'manual' | 'smart' | 'schedule' | 'priority' | 'title';
type ListFilter = 'all' | 'due' | 'undated' | 'priority' | 'checklist';

const VIEW_PREFIX = 'view:';
const SAVED_FILTER_ICONS: IconName[] = ['filter', 'star', 'flag', 'calendar', 'clock', 'zap', 'bookmark', 'inbox'];
const QUICK_FILTER_LABELS: Record<string, string> = {
  overdue: '기한 지남',
  today: '오늘',
  week: '이번 주',
  p1: '우선순위 높음',
  repeating: '반복',
  checklist: '체크리스트',
  stale: '미룬 일',
  unscheduled: '날짜 없음',
};

function describeSavedFilter(filter: SavedFilter): string {
  const parts: string[] = [];
  for (const key of filter.quickFilters) {
    parts.push(QUICK_FILTER_LABELS[key] ?? key);
  }
  if (filter.query.trim()) parts.push(filter.query.trim());
  if (filter.includeCompleted) parts.push('완료 포함');
  return parts.join(' · ');
}

const sortLabels: Record<SortMode, string> = {
  manual: '직접 정렬',
  smart: '추천순',
  schedule: '일정순',
  priority: '우선순위순',
  title: '이름순',
};

const filterOptions: { value: ListFilter; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'due', label: '오늘까지' },
  { value: 'undated', label: '날짜 없음' },
  { value: 'priority', label: '중요' },
  { value: 'checklist', label: '하위 작업' },
];
const FILTER_ORDER: readonly ListFilter[] = ['all', 'due', 'undated', 'priority', 'checklist'];
const taskIdOf = (task: Task) => task.id;

type DoneWindow = 'today' | '3' | '7' | '30' | 'all';
const doneWindows: { value: DoneWindow; label: string; short: string }[] = [
  { value: 'today', label: '오늘', short: '오늘' },
  { value: '3', label: '최근 3일', short: '3일' },
  { value: '7', label: '최근 7일', short: '7일' },
  { value: '30', label: '최근 30일', short: '30일' },
  { value: 'all', label: '전체', short: '전체' },
];
const isDoneWindow = (value: string): value is DoneWindow => doneWindows.some((item) => item.value === value);
const isScope = (value: string): value is Scope => value.length > 0;
const isSortMode = (value: string): value is SortMode => value in sortLabels;
const savedFilterIcon = (icon: string): IconName => (icon.trim() ? (icon.trim() as IconName) : 'filter');

export default function Inbox() {
  const { colors, isDark } = useTheme();
  const isFocused = useScreenFocused();
  useScreenContext('inbox', isFocused);
  const prefs = usePersonalPrefs();
  const { tasks: allOpenTasks, roots, byId, isLoading, refetch } = useTaskIndex();
  const { data: projects } = useProjects();
  const projectMeta = useProjectMetaMap();
  const savedFilters = useSavedFilters();
  const { data: sections } = useSections();
  const { data: completedAll } = useCompletedTasks();
  const { progress: subtaskProgress } = useSubtaskProgress();
  const tagNames = useTagNames();
  const projectActions = useProjectActions();
  const sectionActions = useSectionActions();
  const taskActions = useTaskActions();
  const flow = useTaskFlow();
  const quickAdd = useQuickAdd();
  const { model, sheets } = useTaskListModel();

  const [scope, setScope] = usePersistentState<Scope>('dayframe-list-scope', 'inbox', isScope);
  const [sort, setSort] = usePersistentState<SortMode>('dayframe-list-sort', 'manual', isSortMode);
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [pickingSort, setPickingSort] = useState(false);
  const [projectMenu, setProjectMenu] = useState(false);
  const [savedViewMenu, setSavedViewMenu] = useState(false);
  const [listMenu, setListMenu] = useState(false);
  const [pickingSavedFilter, setPickingSavedFilter] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [checklistDoneCollapsed, setChecklistDoneCollapsed] = useState(false);
  const [doneWindow, setDoneWindow] = usePersistentState<DoneWindow>('dayframe-list-done-window', '7', isDoneWindow);
  const [pickingDoneWindow, setPickingDoneWindow] = useState(false);

  // Inbox rapid-triage sheet state (remaining ID queue avoids stalling when the list mutates mid-triage).
  const [dateQueue, setDateQueue] = useState<string[] | null>(null);
  const [lastDate, setLastDate] = useState<{ id: string; label: string; undo: () => void } | null>(null);
  const [triageQueue, setTriageQueue] = useState<string[] | null>(null);
  const [triageStartCount, setTriageStartCount] = useState(0);

  const zone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(prefs.dayStartHour, zone);
  const nowDate = useMemo(() => Temporal.PlainDate.from(todayKey), [todayKey]);
  const nowInstant = useMemo(
    () => logicalDayStart(nowDate, zone, prefs.dayStartHour).add({ hours: 12 }),
    [nowDate, zone, prefs.dayStartHour],
  );
  const nowMs = nowInstant.epochMilliseconds;

  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  const scrollRef = useRef<ScrollViewInstance>(null);
  useTabScrollTop('inbox', scrollRef);

  // Selection belongs to this screen: Android back leaves it first, and switching tabs ends it (and brings the FAB back).
  const selection = useTaskSelection();
  const { selectedIds, selecting, toggle: toggleSelect, start: startSelect, clear: clearSelection } = selection;

  // Held rows lock the list's ScrollView while they move and scroll it near the edges (SortableList).
  const {
    context: sortScroll, scrollEnabled, onScroll, onScrollBeginDrag, onLayout: onScrollLayout, onContentSizeChange, resetScroll,
  } = useSortScroll(scrollRef, { edgeInsets: { bottom: selectedIds ? 0 : FAB_SIZE + FAB_MARGIN } });

  const [editor, setEditor] = useState<{ mode: 'create' } | { mode: 'rename'; id: string } | null>(null);
  const [projectName, setProjectName] = useState('');
  const [projectColor, setProjectColor] = useState<string>(PROJECT_COLORS[0]);
  const [projectIcon, setProjectIcon] = useState<IconName>('hash');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [sectionEditor, setSectionEditor] = useState<{ mode: 'create' } | { mode: 'rename'; section: Section } | null>(null);
  const [sectionName, setSectionName] = useState('');
  const [managingSection, setManagingSection] = useState<Section | null>(null);
  const [confirmSectionDelete, setConfirmSectionDelete] = useState<Section | null>(null);
  const [confirmFilterDelete, setConfirmFilterDelete] = useState<SavedFilter | null>(null);
  const [editingFilter, setEditingFilter] = useState<SavedFilter | null>(null);
  const [filterEditName, setFilterEditName] = useState('');
  const [filterEditIcon, setFilterEditIcon] = useState<IconName>('filter');
  const [managingTags, setManagingTags] = useState(false);

  const projectReorderQueue = useRef(Promise.resolve());
  const projectReorderSeq = useRef(0);
  const sectionReorderQueue = useRef(Promise.resolve());
  const sectionReorderSeq = useRef(0);

  // Pinned projects sort first in the chip strip and "All" grouping; within each group, follow server position.
  const orderedProjects = useMemo(() => orderProjects(projects ?? [], projectMeta), [projects, projectMeta]);

  const pinnedViews = useMemo(() => pinnedSavedFilters(savedFilters), [savedFilters]);
  const projectNames = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.name])), [projects]);

  const activeSavedFilter: SavedFilter | null = useMemo(() => {
    if (!scope.startsWith(VIEW_PREFIX)) return null;
    const id = scope.slice(VIEW_PREFIX.length);
    return savedFilters.find((f) => f.id === id) ?? null;
  }, [scope, savedFilters]);

  const selected = scope !== 'all' && scope !== 'inbox' && !activeSavedFilter
    ? orderedProjects.find((project) => project.id === scope) ?? null
    : null;
  const effectiveScope: Scope = scope === 'all'
    ? 'all'
    : activeSavedFilter
      ? VIEW_PREFIX + activeSavedFilter.id
      : selected
        ? selected.id
        : 'inbox';
  const selectedMeta = selected ? projectMeta[selected.id] : undefined;
  const isChecklistProject = !!selected && !!selectedMeta?.checklistMode;

  useEffect(() => {
    resetScroll(0);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [effectiveScope, listFilter, resetScroll]);

  useScreenDefaults({ projectId: selected?.id ?? null });

  const clipboard = useItemClipboard();
  const canPasteTasks = !activeSavedFilter && clipboard?.kind === 'tasks' && clipboard.items.length > 0;
  const pasteTargetProjectId = selected ? selected.id : null;
  const pasteLoc = useMemo(
    () => (activeSavedFilter ? '' : pasteLocationLabel({ listName: selected ? selected.name : '미분류' })),
    [activeSavedFilter, selected],
  );
  const handlePaste = useCallback(() => {
    if (!canPasteTasks) return;
    pasteTasksFromClipboard(
      { projectId: pasteTargetProjectId, timezone: zone },
      { create: taskActions.create, remove: taskActions.remove, locationLabel: pasteLoc },
    );
  }, [canPasteTasks, pasteTargetProjectId, zone, taskActions.create, taskActions.remove, pasteLoc]);

  const projectSections = useMemo(
    () => (selected ? (sections ?? []).filter((s) => s.project_id === selected.id).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'ko')) : []),
    [selected, sections],
  );
  const hasSections = !!selected && projectSections.length > 0;
  const canSortManually = effectiveScope !== 'all' && !activeSavedFilter && sort === 'manual' && listFilter === 'all' && !selectedIds;

  const sortTasks = useCallback((list: Task[]) => {
    const copy = [...list];
    if (sort === 'smart') return copy.sort((a, b) => bySmartRank(a, b, { nowMs, subtaskProgress, dayStartHour: prefs.dayStartHour }));
    if (sort === 'priority') return copy.sort(byPriority);
    if (sort === 'title') return copy.sort(byTitle);
    if (sort === 'schedule' || ((effectiveScope === 'all' || !!activeSavedFilter) && sort === 'manual')) return copy.sort(bySchedule);
    return copy.sort(byPosition);
  }, [sort, effectiveScope, activeSavedFilter, nowMs, subtaskProgress, prefs.dayStartHour]);

  const savedFilterCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!pickingSavedFilter || savedFilters.length === 0) return map;
    const filterCtx = { subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour };
    const searchCtx = { projectNames, tagNames, subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour };
    for (const filter of savedFilters) {
      const pool = filter.quickFilters.length > 0
        ? applyQuickFilters(allOpenTasks, filter.quickFilters, filterCtx)
        : allOpenTasks;
      const matched = filter.query.trim()
        ? searchTasks(pool, filter.query, searchCtx)
        : pool;
      map.set(filter.id, withoutNestedSubtasks(matched).length);
    }
    return map;
  }, [pickingSavedFilter, savedFilters, allOpenTasks, subtaskProgress, nowMs, prefs.dayStartHour, projectNames, tagNames]);

  const scopeRoots = useMemo(() => {
    if (activeSavedFilter) {
      const filterCtx = { subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour };
      const pool = activeSavedFilter.quickFilters.length > 0
        ? applyQuickFilters(allOpenTasks, activeSavedFilter.quickFilters, filterCtx)
        : allOpenTasks;
      const matched = activeSavedFilter.query.trim()
        ? searchTasks(pool, activeSavedFilter.query, {
          projectNames, tagNames, subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour,
        })
        : pool;
      return withoutNestedSubtasks(matched);
    }
    if (effectiveScope === 'all') return roots;
    return roots.filter((task) => task.project_id === (selected?.id ?? null));
  }, [
    activeSavedFilter, allOpenTasks, roots, effectiveScope, selected?.id,
    subtaskProgress, nowMs, prefs.dayStartHour, projectNames, tagNames,
  ]);

  const tasks = useMemo(() => {
    const narrowed = listFilter === 'all' ? scopeRoots : scopeRoots.filter((task) => {
      if (listFilter === 'due') {
        const d = dueDate(task);
        if (!d) return false;
        return Temporal.PlainDate.compare(d, logicalToday(task.timezone, prefs.dayStartHour, nowInstant)) <= 0;
      }
      if (listFilter === 'undated') return !task.due_at;
      if (listFilter === 'priority') return task.priority < 4;
      return (subtaskProgress.get(task.id)?.total ?? 0) > 0;
    });
    return sortTasks(narrowed);
  }, [scopeRoots, listFilter, prefs.dayStartHour, nowInstant, subtaskProgress, sortTasks]);

  // Group All Tasks ('all') by project when sorted manually so every project reads cleanly with its own heading and + button.
  const allProjectGroups = useMemo(() => {
    if (effectiveScope !== 'all' || sort !== 'manual') return null;
    const known = new Set(orderedProjects.map((p) => p.id));
    const byProj = new Map<string | null, Task[]>();
    for (const task of tasks) {
      const key = task.project_id && known.has(task.project_id) ? task.project_id : null;
      const list = byProj.get(key) ?? [];
      list.push(task);
      byProj.set(key, list);
    }
    const ordered: { key: string; projectId: string | null; name: string; icon: IconName; tasks: Task[] }[] = [];
    const inboxTasks = byProj.get(null);
    if (inboxTasks?.length) {
      ordered.push({ key: 'proj-inbox', projectId: null, name: '미분류', icon: 'inbox', tasks: inboxTasks.sort(byPosition) });
    }
    for (const project of orderedProjects) {
      const projTasks = byProj.get(project.id);
      if (projTasks?.length) {
        ordered.push({
          key: 'proj-' + project.id,
          projectId: project.id,
          name: project.name,
          icon: projectMeta[project.id]?.icon ?? 'hash',
          tasks: projTasks.sort(byPosition),
        });
      }
    }
    return ordered;
  }, [effectiveScope, sort, tasks, orderedProjects, projectMeta]);

  // All completed root tasks in the currently selected project (used for progress bar & checklist reset).
  const projectCompletedRoots = useMemo(() => {
    if (!selected) return [];
    return (completedAll ?? [])
      .filter((task) => !task.parent_task_id && task.project_id === selected.id)
      .sort((a, b) => Date.parse(b.completed_at ?? '') - Date.parse(a.completed_at ?? ''));
  }, [completedAll, selected]);

  const hasAnyCompletedInScope = useMemo(() => {
    if (activeSavedFilter || isChecklistProject) return false;
    const targetProjectId = selected?.id ?? null;
    return (completedAll ?? []).some(
      (task) => !task.parent_task_id && !!task.completed_at && (effectiveScope === 'all' || task.project_id === targetProjectId),
    );
  }, [activeSavedFilter, isChecklistProject, completedAll, effectiveScope, selected]);

  const completedInScope = useMemo(() => {
    if (activeSavedFilter) {
      if (!activeSavedFilter.includeCompleted) return [];
      const filterCtx = { subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour };
      const pool = activeSavedFilter.quickFilters.length > 0
        ? applyQuickFilters(completedAll ?? [], activeSavedFilter.quickFilters, filterCtx)
        : (completedAll ?? []);
      if (activeSavedFilter.query.trim()) {
        return searchTasks(pool, activeSavedFilter.query, {
          projectNames, tagNames, subtaskProgress, nowMs, dayStartHour: prefs.dayStartHour,
        }).slice(0, 50);
      }
      return [...pool]
        .sort((a, b) => Date.parse(b.completed_at ?? '') - Date.parse(a.completed_at ?? ''))
        .slice(0, 50);
    }
    if (isChecklistProject) {
      return projectCompletedRoots;
    }
    const targetProjectId = selected?.id ?? null;
    const days = doneWindow === 'all' ? null : doneWindow === 'today' ? 1 : Number(doneWindow);
    const since = days === null
      ? 0
      : logicalDayStart(Temporal.PlainDate.from(todayKey).subtract({ days: days - 1 }), zone, prefs.dayStartHour).epochMilliseconds;
    return (completedAll ?? [])
      .filter((task) => !task.parent_task_id
        && (effectiveScope === 'all' || task.project_id === targetProjectId)
        && Date.parse(task.completed_at ?? '') >= since)
      .sort((a, b) => Date.parse(b.completed_at ?? '') - Date.parse(a.completed_at ?? ''))
      .slice(0, 50);
  }, [
    activeSavedFilter, isChecklistProject, projectCompletedRoots, completedAll, effectiveScope, selected,
    doneWindow, todayKey, zone, subtaskProgress, nowMs, prefs.dayStartHour, projectNames, tagNames,
  ]);
  const doneWindowLabel = isChecklistProject ? '전체' : (doneWindows.find((item) => item.value === doneWindow)?.short ?? '');
  const completedExpanded = isChecklistProject ? !checklistDoneCollapsed : showCompleted;
  const completedEntries = useMemo<CompletedEntry[]>(() => completedInScope.flatMap((task) => (task.completed_at ? [{
    key: completedEntryKey(task.id, task.completed_at), task, completedAt: task.completed_at, isRecurring: false,
  }] : [])), [completedInScope]);
  // When it was done (respecting dayStartHour), and outside a single list which list it was on.
  const completedMeta = useCallback((entry: CompletedEntry) => {
    const logicalDay = logicalDateForInstant(entry.completedAt, zone, prefs.dayStartHour);
    const day = logicalDay ? formatDate(logicalDay, nowDate) : '';
    const list = !selected && entry.task.project_id ? projectNames.get(entry.task.project_id) : undefined;
    if (day && list) return `${day} · #${list}`;
    return day || (list ? `#${list}` : undefined);
  }, [zone, prefs.dayStartHour, nowDate, selected, projectNames]);

  const projectProgress = useMemo(() => {
    if (!selected || selectedMeta?.showProgress === false) return null;
    const done = projectCompletedRoots.length;
    if (done === 0) return null;
    const total = scopeRoots.length + done;
    if (total === 0) return null;
    return { done, total };
  }, [selected, selectedMeta?.showProgress, projectCompletedRoots.length, scopeRoots.length]);

  const completedCountsByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const task of completedAll ?? []) {
      if (!task.parent_task_id && task.project_id) {
        map.set(task.project_id, (map.get(task.project_id) ?? 0) + 1);
      }
    }
    return map;
  }, [completedAll]);

  const filterCounts = useMemo(() => {
    let due = 0;
    let undated = 0;
    let priority = 0;
    let checklist = 0;
    for (const task of scopeRoots) {
      const d = dueDate(task);
      if (d && Temporal.PlainDate.compare(d, logicalToday(task.timezone, prefs.dayStartHour, nowInstant)) <= 0) due += 1;
      if (!task.due_at) undated += 1;
      if (task.priority < 4) priority += 1;
      if ((subtaskProgress.get(task.id)?.total ?? 0) > 0) checklist += 1;
    }
    return { all: scopeRoots.length, due, undated, priority, checklist } as Record<ListFilter, number>;
  }, [scopeRoots, prefs.dayStartHour, nowInstant, subtaskProgress]);

  const counts = useMemo(() => {
    const map = new Map<string | null, number>();
    for (const task of roots) map.set(task.project_id, (map.get(task.project_id) ?? 0) + 1);
    return map;
  }, [roots]);

  // Memoize per-section task arrays so TaskRows never receives freshly filtered arrays on unrelated renders.
  const tasksBySection = useMemo(() => {
    const map = new Map<string, Task[]>();
    if (!hasSections) return map;
    for (const section of projectSections) map.set(section.id, []);
    for (const task of tasks) {
      if (task.section_id && map.has(task.section_id)) {
        map.get(task.section_id)!.push(task);
      }
    }
    return map;
  }, [hasSections, projectSections, tasks]);

  const unsectionedTasks = useMemo(() => {
    if (!hasSections) return tasks;
    const validIds = new Set(projectSections.map((s) => s.id));
    return tasks.filter((t) => !t.section_id || !validIds.has(t.section_id));
  }, [hasSections, tasks, projectSections]);

  const selectScope = useCallback((next: Scope) => {
    clearSelection();
    setListFilter('all');
    setChecklistDoneCollapsed(false);
    setScope(next);
  }, [setScope, clearSelection]);

  const selectFilter = useCallback((next: ListFilter) => {
    clearSelection();
    setListFilter(next);
  }, [clearSelection]);

  const toggleSectionCollapse = (id: string) => {
    haptic.tap();
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }, [refetch]);

  const openCreate = useCallback(() => {
    setProjectName('');
    setProjectColor(PROJECT_COLORS[(projects?.length ?? 0) % PROJECT_COLORS.length]);
    setProjectIcon('hash');
    setEditor({ mode: 'create' });
  }, [projects?.length]);

  const openRename = () => {
    if (!selected) return;
    setProjectMenu(false);
    setProjectName(selected.name);
    const meta = projectMeta[selected.id];
    setProjectColor(meta?.color ?? PROJECT_COLORS[0]);
    setProjectIcon(meta?.icon ?? 'hash');
    setEditor({ mode: 'rename', id: selected.id });
  };

  const saveProject = () => {
    const trimmed = projectName.trim();
    if (!trimmed || !editor) return;
    const duplicate = (projects ?? []).some((item) => item.name.toLowerCase() === trimmed.toLowerCase()
      && (editor.mode === 'create' || item.id !== editor.id));
    if (duplicate) {
      showToast('같은 이름의 목록이 이미 있습니다.', { tone: 'error' });
      return;
    }
    haptic.success();
    const chosenColor = projectColor;
    const chosenIcon = projectIcon;
    if (editor.mode === 'create') {
      projectActions.create(trimmed, (created) => {
        setProjectMeta(created.id, { color: chosenColor, icon: chosenIcon });
        selectScope(created.id);
      });
      showToast(`#${trimmed} 목록을 만들었습니다.`);
    } else {
      projectActions.rename(editor.id, trimmed);
      patchProjectMeta(editor.id, { color: chosenColor, icon: chosenIcon });
      showToast(`#${trimmed} 목록을 수정했습니다.`);
    }
    setEditor(null);
  };

  const deleteSelected = () => {
    if (!selected) return;
    const removedName = selected.name;
    const removedId = selected.id;
    setConfirmDelete(false);
    selectScope('inbox');
    projectActions.remove(removedId);
    deleteProjectMeta(removedId);
    showToast(`#${removedName} 목록을 삭제했습니다.`);
  };

  const openEditSavedFilter = (target: SavedFilter) => {
    setSavedViewMenu(false);
    setFilterEditName(target.name);
    const currentIcon = savedFilterIcon(target.icon);
    setFilterEditIcon(SAVED_FILTER_ICONS.includes(currentIcon) ? currentIcon : 'filter');
    setEditingFilter(target);
  };

  const saveEditedFilter = () => {
    if (!editingFilter) return;
    const trimmed = filterEditName.trim();
    if (!trimmed) return;
    haptic.success();
    renameFilter(editingFilter.id, trimmed, filterEditIcon);
    setEditingFilter(null);
    showToast(`‘${trimmed}’ 필터를 수정했습니다.`);
  };

  // The drawer opens a list, a saved filter, 미분류 or 전체 here (`scope`), or 새 목록 (`create`); `at` differs on every tap,
  // so the same list can be opened twice. Local modal/filter state updates cleanly while the external scope preference
  // write and URL param cleanup run in an effect.
  const params = useLocalSearchParams<{ scope?: string; filter?: string; create?: string; at?: string }>();
  const [appliedLink, setAppliedLink] = useState('');
  if (params.at && params.at !== appliedLink) {
    setAppliedLink(params.at);
    if (params.scope) {
      setListFilter(params.filter === 'undated' ? 'undated' : 'all');
      if (params.filter === 'undated') setCollapsedSections(new Set());
      setChecklistDoneCollapsed(false);
    }
    if (params.create === '1') {
      setProjectName('');
      setProjectColor(PROJECT_COLORS[(projects?.length ?? 0) % PROJECT_COLORS.length]);
      setProjectIcon('hash');
      setEditor({ mode: 'create' });
    }
  }
  const appliedScopeLinkRef = useRef('');
  useEffect(() => {
    if (!params.at || params.at === appliedScopeLinkRef.current) return;
    appliedScopeLinkRef.current = params.at;
    if (params.scope) {
      clearSelection();
      setScope(params.scope);
    }
    router.setParams({ scope: undefined, filter: undefined, create: undefined, at: undefined });
  }, [params.at, params.scope, setScope, clearSelection]);

  const samePinProjects = useMemo(() => {
    if (!selected) return [];
    const pinnedFlag = Boolean(projectMeta[selected.id]?.pinned);
    return orderedProjects.filter((p) => Boolean(projectMeta[p.id]?.pinned) === pinnedFlag);
  }, [selected, orderedProjects, projectMeta]);

  const selectedProjectGroupIndex = selected ? samePinProjects.findIndex((p) => p.id === selected.id) : -1;
  const canMoveProjectUp = selectedProjectGroupIndex > 0;
  const canMoveProjectDown = selectedProjectGroupIndex >= 0 && selectedProjectGroupIndex < samePinProjects.length - 1;

  const moveSelectedProject = (delta: -1 | 1) => {
    if (!selected) return;
    const currentList = queryClient.getQueryData<Project[]>(keys.projects) ?? (projects ?? []);
    const ordered = orderProjects(currentList, projectMeta);
    const pinnedFlag = Boolean(projectMeta[selected.id]?.pinned);
    const group = ordered.filter((p) => Boolean(projectMeta[p.id]?.pinned) === pinnedFlag);
    const idx = group.findIndex((p) => p.id === selected.id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= group.length) return;
    const nextGroup = [...group];
    [nextGroup[idx], nextGroup[target]] = [nextGroup[target], nextGroup[idx]];
    const updates = nextGroup
      .map((p, i) => ({ id: p.id, position: (i + 1) * 1024, prev: p.position }))
      .filter((u) => u.position !== u.prev);
    if (updates.length === 0) return;
    const posMap = new Map(updates.map((u) => [u.id, u.position]));
    queryClient.setQueryData<Project[]>(keys.projects, (list) =>
      list?.map((p) => (posMap.has(p.id) ? { ...p, position: posMap.get(p.id)! } : p)),
    );
    haptic.tap();
    const seq = ++projectReorderSeq.current;
    projectReorderQueue.current = projectReorderQueue.current.then(async () => {
      try {
        for (const u of updates) await api.updateProject(u.id, { position: u.position });
        if (projectReorderSeq.current === seq) {
          await queryClient.invalidateQueries({ queryKey: keys.projects });
        }
      } catch {
        await queryClient.invalidateQueries({ queryKey: keys.projects });
        showToast('목록 순서를 변경하지 못했습니다.', { tone: 'error' });
      }
    });
  };

  const resetProjectChecklist = () => {
    if (!selected || projectCompletedRoots.length === 0) return;
    const toReset = [...projectCompletedRoots];
    haptic.success();
    for (const task of toReset) taskActions.reopen(task);
    showToast(`체크 ${toReset.length}개를 초기화했습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const task of toReset) taskActions.complete(task);
      },
    });
  };

  const openCreateSection = () => {
    if (!selected) return;
    setProjectMenu(false);
    setSectionName('');
    setSectionEditor({ mode: 'create' });
  };

  const saveSection = () => {
    const trimmed = sectionName.trim();
    if (!trimmed || !sectionEditor || !selected) return;
    const duplicate = projectSections.some((s) => s.name.toLowerCase() === trimmed.toLowerCase()
      && (sectionEditor.mode === 'create' || s.id !== sectionEditor.section.id));
    if (duplicate) {
      showToast('같은 이름의 섹션이 이미 있습니다.', { tone: 'error' });
      return;
    }
    haptic.success();
    if (sectionEditor.mode === 'create') {
      const nextPos = projectSections.reduce((max, s) => Math.max(max, s.position), 0) + 1024;
      sectionActions.create(selected.id, trimmed, nextPos);
      showToast(`‘${trimmed}’ 섹션을 만들었습니다.`);
    } else {
      sectionActions.rename(sectionEditor.section.id, trimmed);
      showToast(`섹션 이름을 ‘${trimmed}’${josa(trimmed, '으로/로')} 바꿨습니다.`);
    }
    setSectionEditor(null);
  };

  const managingSectionIndex = managingSection ? projectSections.findIndex((s) => s.id === managingSection.id) : -1;
  const canMoveSectionUp = managingSectionIndex > 0;
  const canMoveSectionDown = managingSectionIndex >= 0 && managingSectionIndex < projectSections.length - 1;

  const moveSection = (section: Section, delta: -1 | 1) => {
    if (!selected) return;
    const currentSections = (queryClient.getQueryData<Section[]>(keys.sections) ?? (sections ?? []))
      .filter((s) => s.project_id === selected.id)
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, 'ko'));
    const idx = currentSections.findIndex((s) => s.id === section.id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= currentSections.length) return;
    const reordered = [...currentSections];
    [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
    const updates = reordered
      .map((s, i) => ({ id: s.id, position: (i + 1) * 1024, prev: s.position }))
      .filter((u) => u.position !== u.prev);
    if (updates.length === 0) return;
    const posMap = new Map(updates.map((u) => [u.id, u.position]));
    queryClient.setQueryData<Section[]>(keys.sections, (list) =>
      list?.map((s) => (posMap.has(s.id) ? { ...s, position: posMap.get(s.id)! } : s)),
    );
    haptic.tap();
    const seq = ++sectionReorderSeq.current;
    sectionReorderQueue.current = sectionReorderQueue.current.then(async () => {
      try {
        for (const u of updates) await api.updateSection(u.id, { position: u.position });
        if (sectionReorderSeq.current === seq) {
          await queryClient.invalidateQueries({ queryKey: keys.sections });
        }
      } catch {
        await queryClient.invalidateQueries({ queryKey: keys.sections });
        showToast('섹션 순서를 변경하지 못했습니다.', { tone: 'error' });
      }
    });
  };

  // Scope and active filter decide the queue once. Drop any item already scheduled elsewhere.
  const offerTriage = effectiveScope === 'inbox' && listFilter === 'all' && scopeRoots.length > 0;
  const offerDates = !offerTriage && tasks.some(t => !t.due_at && !t.recurrence_rule);
  const remainingDates = useMemo(() => {
    if (!dateQueue) return [];
    const eligible = new Set(tasks.filter(t => !t.due_at && !t.recurrence_rule).map(taskIdOf));
    return dateQueue.filter(id => eligible.has(id));
  }, [dateQueue, tasks]);
  const dateTask = remainingDates.length ? byId.get(remainingDates[0]) : null;
  // While more items remain, keep undo inline so a toast cannot cover the date controls.
  const closeDates = () => {
    if (lastDate) showToast(lastDate.label, { actionLabel: '실행 취소', onAction: lastDate.undo });
    setDateQueue(null);
    setLastDate(null);
  };
  const assignDate = (day: Temporal.PlainDate) => {
    if (!dateTask) return;
    const last = remainingDates.length === 1;
    const undo = flow.reschedule(dateTask, day, undefined, { silent: !last });
    setLastDate(last ? null : {
      id: dateTask.id,
      label: formatDate(day, nowDate) + ' · ' + dateTask.title,
      undo: () => {
        // The item may have been changed on another device since this sheet was opened.
        const latest = queryClient.getQueryData<Task[]>(keys.tasks)?.find(t => t.id === dateTask.id);
        if (latest?.all_day && !latest.recurrence_rule && dueDate(latest)?.equals(day)) undo();
      },
    });
    setDateQueue(last ? null : remainingDates.slice(1));
  };

  // Inbox rapid-triage helpers: track remaining task IDs so mid-triage mutations never stall the index.
  const openTriage = () => {
    if (scopeRoots.length === 0) return;
    haptic.tap();
    setTriageQueue(scopeRoots.map((t) => t.id));
    setTriageStartCount(scopeRoots.length);
  };

  const closeTriage = () => {
    setTriageQueue(null);
    setTriageStartCount(0);
  };

  const remainingTriage = useMemo(
    () => (triageQueue ? triageQueue.filter((id) => byId.has(id)) : null),
    [triageQueue, byId],
  );
  const triageTask = remainingTriage && remainingTriage.length > 0 ? byId.get(remainingTriage[0]) ?? null : null;
  const triageTotal = Math.max(triageStartCount, remainingTriage?.length ?? 0);
  const triageStep = remainingTriage
    ? Math.min(triageTotal, Math.max(1, triageTotal - remainingTriage.length + 1))
    : 0;
  const triageSaturday = useMemo(() => nowDate.add({ days: (6 - nowDate.dayOfWeek + 7) % 7 || 7 }), [nowDate]);

  const advanceTriage = useCallback((finishedId?: string) => {
    if (!triageQueue) return;
    const currentId = finishedId ?? remainingTriage?.[0];
    const nextQueue = triageQueue.filter((id) => id !== currentId && byId.has(id));
    if (nextQueue.length === 0) {
      setTriageQueue(null);
      setTriageStartCount(0);
      // Defer if the final item raised an Undo toast (complete/delete), so the safety net is never clobbered (UX law 5).
      showToast('미분류 정리를 마쳤습니다.', { deferIfAction: true });
    } else {
      setTriageQueue(nextQueue);
    }
  }, [triageQueue, remainingTriage, byId]);

  const title = effectiveScope === 'all'
    ? '전체'
    : activeSavedFilter
      ? activeSavedFilter.name
      : selected?.name ?? '미분류';

  // The drawer and four actions leave little room for long names at larger text sizes.
  const { width, fontScale } = useWindowDimensions();
  const separateTitle = !!(selected || activeSavedFilter) && title.length * 20 * fontScale > width - 220;
  const chipLimit = Math.max(5, Math.floor((width - 150) / (13 * Math.max(1, fontScale))));
  const shortName = (name: string) => name.length > chipLimit ? Array.from(name).slice(0, chipLimit - 1).join('').trimEnd() + '…' : name;

  const visibleTasks = useMemo(() => {
    if (allProjectGroups && allProjectGroups.length > 0) {
      return allProjectGroups.flatMap((group) => (!selectedIds && collapsedSections.has(group.key) ? [] : group.tasks));
    }
    if (hasSections) {
      return [
        ...unsectionedTasks,
        ...projectSections.flatMap((section) => (!selectedIds && collapsedSections.has(section.id) ? [] : (tasksBySection.get(section.id) ?? []))),
      ];
    }
    return tasks;
  }, [allProjectGroups, collapsedSections, hasSections, projectSections, selectedIds, tasks, tasksBySection, unsectionedTasks]);

  useAssistantSource(isFocused, {
    screen: 'inbox', view: [title, filterOptions.find(item => item.value === listFilter)?.label, sortLabels[sort]].join(' · '),
    listId: selected?.id, filterId: activeSavedFilter?.id, taskIds: [...(selectedIds ?? [])],
    taskRows: visibleTasks.slice(0, 80).map(taskIdOf),
  });
  const scopeOrder = useMemo<Scope[]>(
    () => ['all', 'inbox', ...orderedProjects.map((p) => p.id), ...pinnedViews.map((v) => VIEW_PREFIX + v.id)],
    [orderedProjects, pinnedViews],
  );

  // The local bucket list is a screen, not a task scope or keyboard shortcut.
  const scopeIndex = scopeOrder.indexOf(effectiveScope);
  const anySheetOpen = pickingSort || projectMenu || savedViewMenu || listMenu || pickingSavedFilter || showTemplates || pickingDoneWindow
    || !!editor || !!sectionEditor || !!managingSection || confirmDelete
    || !!confirmSectionDelete || !!confirmFilterDelete || !!editingFilter || managingTags || !!triageQueue || !!dateQueue
    || !!sheets.scheduling || !!sheets.menu;

  const cursor = useListCursor(visibleTasks, taskIdOf, {
    enabled: isFocused && !anySheetOpen,
    scrollRef,
    estimatedRowHeight: 64,
    headerOffset: 100,
  });

  const reorderTask = useCallback((task: Task, delta: -1 | 1) => {
    const list = hasSections
      ? (task.section_id && tasksBySection.has(task.section_id)
        ? (tasksBySection.get(task.section_id) ?? [])
        : unsectionedTasks)
      : tasks;
    const idx = list.findIndex((t) => t.id === task.id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const ordered = [...list];
    [ordered[idx], ordered[target]] = [ordered[target], ordered[idx]];
    model.reorder(positionsFor(ordered, task));
    haptic.tap();
  }, [hasSections, model, tasks, tasksBySection, unsectionedTasks]);

  const onBeforeTaskKey = useCallback((event: HardwareKeyEvent) => {
    if (event.editing) return false;
    if (matchesCombo(event, '[')) {
      const idx = scopeOrder.indexOf(effectiveScope);
      const nextIdx = idx <= 0 ? scopeOrder.length - 1 : idx - 1;
      selectScope(scopeOrder[nextIdx]);
      haptic.tap();
      return true;
    }
    if (matchesCombo(event, ']')) {
      const idx = scopeOrder.indexOf(effectiveScope);
      const nextIdx = idx < 0 || idx >= scopeOrder.length - 1 ? 0 : idx + 1;
      selectScope(scopeOrder[nextIdx]);
      haptic.tap();
      return true;
    }
    if (matchesCombo(event, 'shift+[') || matchesCombo(event, 'shift+]')) {
      const dir = matchesCombo(event, 'shift+[') ? -1 : 1;
      const idx = FILTER_ORDER.indexOf(listFilter);
      const nextIdx = (idx + dir + FILTER_ORDER.length) % FILTER_ORDER.length;
      selectFilter(FILTER_ORDER[nextIdx]);
      haptic.tap();
      return true;
    }
    if (matchesCombo(event, 'shift+p')) {
      if (!event.repeat) openCreate();
      return true;
    }
    if (matchesCombo(event, 'shift+b')) {
      if (!event.repeat) setShowTemplates(true);
      return true;
    }
    if (matchesCombo(event, 'shift+o')) {
      if (!event.repeat) setPickingSort(true);
      return true;
    }
    if (matchesCombo(event, 'r')) {
      if (!event.repeat) {
        void refresh();
        showToast('새로고침했습니다.');
      }
      return true;
    }
    return false;
  }, [effectiveScope, listFilter, openCreate, refresh, scopeOrder, selectFilter, selectScope]);

  useTaskShortcuts(cursor, {
    enabled: isFocused && !anySheetOpen,
    selecting: !!selectedIds,
    onToggleSelect: toggleSelect,
    onStartSelect: startSelect,
    onSchedule: sheets.setScheduling,
    onOpenMenu: sheets.setMenu,
    onToggleSubtasks: model.toggleSubtasks,
    onAddSubtask: model.addSubtask,
    onReorder: canSortManually ? reorderTask : undefined,
    onBefore: onBeforeTaskKey,
  });

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'mod+enter')) {
        if (event.repeat) return true;
        if (editor) {
          saveProject();
          return true;
        }
        if (sectionEditor) {
          saveSection();
          return true;
        }
        if (editingFilter) {
          saveEditedFilter();
          return true;
        }
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: isFocused && (!!editor || !!sectionEditor || !!editingFilter) },
  );

  const triageDueDate = triageTask ? dueDate(triageTask) : null;
  const activeSavedFilterCriteria = activeSavedFilter ? describeSavedFilter(activeSavedFilter) : '';
  const deleteProjectMessage = (() => {
    if (!selected) return '삭제한 목록은 되돌릴 수 없습니다.';
    const openCount = counts.get(selected.id) ?? 0;
    const doneCount = projectCompletedRoots.length;
    if (openCount > 0 && doneCount > 0) {
      return `할 일 ${openCount}개와 완료 기록 ${doneCount}개가 함께 삭제됩니다. 되돌릴 수 없습니다.`;
    }
    if (openCount > 0) return `할 일 ${openCount}개가 함께 삭제됩니다. 되돌릴 수 없습니다.`;
    if (doneCount > 0) return `완료 기록 ${doneCount}개가 함께 삭제됩니다. 되돌릴 수 없습니다.`;
    return '삭제한 목록은 되돌릴 수 없습니다.';
  })();

  const moreActive = selecting
    || listFilter !== 'all'
    || (activeSavedFilter ? sort !== 'manual' && sort !== 'schedule' : sort !== 'manual');

  return (
    <TaskSelectionContext.Provider value={selection}><Screen>
      <Header
        menu title={separateTitle ? '목록' : title}
        right={(
          <View style={styles.headerActions}>
            <AssistantButton />
            <IconButton name="search" label="검색" onPress={() => router.push('/search')} color={colors.textMuted} />
            <IconButton
              name="more-horizontal" label="더 보기"
              onPress={() => {
                haptic.tap();
                setListMenu(true);
              }}
              color={moreActive ? colors.accentText : colors.textMuted} />
            <IconButton name="settings" label="설정" onPress={() => router.push('/settings')} color={colors.textMuted} />
          </View>
        )} />

      {separateTitle ? (
        <Txt variant="bodyStrong" accessibilityRole="header" textBreakStrategy="balanced" lineBreakStrategyIOS="hangul-word" numberOfLines={2} style={styles.scopeTitle}>{title}</Txt>
      ) : null}
      <View style={styles.chipStripRow}>
        <ChoiceRail activeIndex={scopeIndex > 0 ? scopeIndex + 1 : scopeIndex}>
          <Chip
            icon="layers" label={'전체' + (roots.length ? ' ' + roots.length : '')} selected={effectiveScope === 'all'}
            onPress={() => selectScope('all')} />
          <Chip icon="star" label="버킷리스트" onPress={() => router.push('/bucket-list')} />
          <Chip
            icon="inbox" label={'미분류' + (counts.get(null) ? ' ' + counts.get(null) : '')} selected={effectiveScope === 'inbox'}
            onPress={() => selectScope('inbox')} />
          {orderedProjects.map((project) => {
            const meta = projectMeta[project.id];
            const isSelected = selected?.id === project.id;
            const count = counts.get(project.id) ? ' ' + counts.get(project.id) : '';
            return (
              <Pressable
                key={project.id}
                accessibilityRole="button"
                accessibilityLabel={project.name + count}
                accessibilityHint="길게 눌러 목록 관리"
                accessibilityState={{ selected: isSelected }}
                delayLongPress={350}
                onPress={() => {
                  haptic.tap();
                  selectScope(project.id);
                }}
                onLongPress={() => {
                  haptic.medium();
                  selectScope(project.id);
                  setProjectMenu(true);
                }}
                style={({ pressed }) => [styles.projectChipWrap, pressed && { opacity: 0.72 }]}>
                <Chip
                  icon={meta?.icon ?? 'hash'}
                  color={listColor(meta?.color, isDark)}
                  label={(meta?.pinned ? '· ' : '') + shortName(project.name) + count}
                  selected={isSelected} />
              </Pressable>
            );
          })}
          {pinnedViews.map((view) => {
            const viewScope = VIEW_PREFIX + view.id;
            const viewCount = savedFilterCounts.get(view.id) ?? 0;
            return (
              <Chip
                key={view.id}
                icon={savedFilterIcon(view.icon)}
                label={shortName(view.name) + (viewCount ? ' ' + viewCount : '')}
                accessibilityLabel={viewCount ? `${view.name} ${viewCount}` : view.name}
                selected={effectiveScope === viewScope}
                onPress={() => selectScope(viewScope)} />
            );
          })}
        </ChoiceRail>
        <View style={[styles.addListWrap, { backgroundColor: colors.background }]}>
          <View style={[styles.chipStripDivider, { backgroundColor: colors.border }]} />
          <IconButton
            name="plus" label="새 목록 만들기" size={18} color={colors.textMuted}
            onPress={openCreate}
            style={{ width: 32, height: 32, backgroundColor: colors.surfaceMuted }} />
        </View>
      </View>

      {activeSavedFilter ? (
        <View style={styles.progressRow}>
          <Icon name={savedFilterIcon(activeSavedFilter.icon)} size={13} color={colors.textFaint} />
          <Txt variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
            {activeSavedFilterCriteria || '조건 없음'}
          </Txt>
          <Txt variant="caption" tone="faint" tabular>{scopeRoots.length}개</Txt>
        </View>
      ) : null}

      {projectProgress ? (
        <View style={styles.progressRow} accessibilityLabel={`진행 ${projectProgress.done}/${projectProgress.total}`}>
          <ProjectPie value={projectProgress.done / projectProgress.total} size={16} />
          <Txt variant="smallStrong" tone="muted" tabular>
            {projectProgress.done}/{projectProgress.total}
          </Txt>
          {isChecklistProject ? (
            <Txt variant="caption" tone="faint">체크리스트</Txt>
          ) : null}
        </View>
      ) : null}

      {scopeRoots.length > 0 || listFilter !== 'all' ? (
        <View style={styles.chipStripRow}>
          <ChoiceRail filters activeIndex={FILTER_ORDER.indexOf(listFilter)}>
            {filterOptions.map((option) => (
              <FilterPill
                key={option.value} label={option.label}
                count={filterCounts[option.value]}
                selected={listFilter === option.value}
                onPress={() => selectFilter(option.value)} />
            ))}
          </ChoiceRail>
          {!selecting && (offerTriage || offerDates) ? (
            <Pressable accessibilityRole="button" accessibilityLabel={offerTriage ? '미분류 정리' : '날짜 정리'} hitSlop={{ top: 3, bottom: 3 }}
              accessibilityHint={offerTriage ? '한 번에 한 항목씩 목록과 우선순위, 날짜를 정합니다.' : '날짜 없는 일을 우선순위순으로 하나씩 보고 앞으로 7일 중 날짜를 정합니다.'}
              onPress={() => {
                if (offerTriage) openTriage();
                else {
                  haptic.tap();
                  setDateQueue(unscheduledIds(tasks));
                }
              }}
              style={({ pressed }) => [styles.planButton, { backgroundColor: colors.accentSoft, opacity: pressed ? 0.6 : 1 }]}>
              <Icon name={offerTriage ? 'zap' : 'calendar'} color={colors.accentText} size={14} />
              <Txt variant="smallStrong" tone="accent">{offerTriage ? '정리' : '날짜 정리'}</Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {!selecting && !activeSavedFilter ? (
        <PasteBanner accept="tasks" locationLabel={pasteLoc} onPaste={handlePaste} />
      ) : null}

      {isLoading ? <Loading /> : (
        <SortScrollContext.Provider value={sortScroll}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView
          ref={scrollRef}
          scrollEventThrottle={16}
          scrollEnabled={scrollEnabled}
          onScroll={onScroll}
          onScrollBeginDrag={onScrollBeginDrag}
          onLayout={onScrollLayout}
          onContentSizeChange={onContentSizeChange}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: selectedIds ? 180 : FAB_CLEARANCE, flexGrow: 1 }}
          refreshControl={<RefreshControl enabled={scrollEnabled} refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}>
          <View style={styles.cards}>
          {tasks.length === 0 && listFilter !== 'all' ? (
            <EmptyTaskCard title="일치하는 할 일 없음"
              action={{ label: '필터 해제', icon: 'x', onPress: () => selectFilter('all') }} />
          ) : allProjectGroups && allProjectGroups.length > 0 ? (
            allProjectGroups.map((group) => {
              const collapsed = !selectedIds && collapsedSections.has(group.key);
              const groupDone = group.projectId ? (completedCountsByProject.get(group.projectId) ?? 0) : 0;
              const showPie = !!group.projectId && groupDone > 0 && projectMeta[group.projectId]?.showProgress !== false;
              const groupTotal = group.tasks.length + groupDone;
              return (
                <SectionCard key={group.key} header={(
                  <View style={styles.sectionHeader}>
                    <Pressable
                      accessibilityRole="button" accessibilityLabel={`${group.name} ${collapsed ? '펼치기' : '접기'}`}
                      onPress={() => toggleSectionCollapse(group.key)}
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={15} color={colors.textFaint} />
                      {showPie ? (
                        <ProjectPie value={groupDone / groupTotal} size={16} />
                      ) : (
                        <Icon
                          name={group.icon} size={14}
                          color={group.projectId ? (listColor(projectMeta[group.projectId]?.color, isDark) ?? colors.textFaint) : colors.textFaint} />
                      )}
                      <Txt variant="section">{group.name}</Txt>
                      <Txt variant="small" tone="faint" tabular>
                        {showPie ? `${groupDone}/${groupTotal}` : group.tasks.length}
                      </Txt>
                    </Pressable>
                    <IconButton
                      name="plus" label={group.name + '에 할 일 추가'} size={16} color={colors.textMuted}
                      onPress={() => quickAdd.open({ projectId: group.projectId })}
                      style={{ width: 32, height: 32 }} />
                  </View>
                )}>
                  {!collapsed ? (
                    <TaskRows
                      model={model} tasks={group.tasks} hideProject selectedIds={selectedIds}
                      onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                  ) : null}
                </SectionCard>
              );
            })
          ) : hasSections ? (
            <>
              {unsectionedTasks.length > 0 ? (
                <SectionCard>
                  <TaskRows
                    key={effectiveScope} model={model} tasks={unsectionedTasks} sortable={canSortManually} hideProject
                    selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                </SectionCard>
              ) : null}
              {projectSections.map((section) => {
                const sectionTasks = tasksBySection.get(section.id) ?? [];
                if (listFilter !== 'all' && sectionTasks.length === 0) return null;
                const collapsed = !selectedIds && collapsedSections.has(section.id);
                return (
                  <SectionCard key={section.id} header={(
                    <View style={styles.sectionHeader}>
                      <Pressable
                        accessibilityRole="button" accessibilityLabel={`${section.name} 섹션 ${collapsed ? '펼치기' : '접기'}`}
                        onPress={() => toggleSectionCollapse(section.id)}
                        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={15} color={colors.textFaint} />
                        <Txt variant="section">{section.name}</Txt>
                        <Txt variant="small" tone="faint" tabular>{sectionTasks.length}</Txt>
                      </Pressable>
                      <IconButton
                        name="plus" label={section.name + '에 할 일 추가'} size={16} color={colors.textMuted}
                        onPress={() => quickAdd.open({ projectId: selected!.id, sectionId: section.id })}
                        style={{ width: 32, height: 32 }} />
                      <IconButton
                        name="more-horizontal" label={section.name + ' 섹션 관리'} size={16} color={colors.textFaint}
                        onPress={() => setManagingSection(section)}
                        style={{ width: 32, height: 32 }} />
                    </View>
                  )}>
                    {!collapsed ? (
                      sectionTasks.length > 0 ? (
                        <TaskRows
                          model={model} tasks={sectionTasks} sortable={canSortManually} hideProject
                          selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
                      ) : (
                        <Pressable
                          onPress={() => quickAdd.open({ projectId: selected!.id, sectionId: section.id })}
                          style={styles.emptySection}>
                          <Icon name="plus" size={14} color={colors.textFaint} />
                          <Txt variant="small" tone="faint">할 일 추가</Txt>
                        </Pressable>
                      )
                    ) : null}
                  </SectionCard>
                );
              })}
              {listFilter === 'all' ? (
                <Pressable
                  accessibilityRole="button" accessibilityLabel="새 섹션 추가" onPress={openCreateSection}
                  style={({ pressed }) => [styles.addSectionBtn, { opacity: pressed ? 0.6 : 1 }]}>
                  <Icon name="plus" size={15} color={colors.textFaint} />
                  <Txt variant="smallStrong" tone="muted">섹션 추가</Txt>
                </Pressable>
              ) : null}
            </>
          ) : tasks.length ? (
            <>
              <SectionCard>
                <TaskRows
                  key={effectiveScope + '-' + listFilter} model={model} tasks={tasks} sortable={canSortManually} hideProject={!!selected}
                  selectedIds={selectedIds} onToggleSelect={toggleSelect} focusedTaskId={cursor.focusedId} />
              </SectionCard>
              {selected ? (
                <Pressable
                  accessibilityRole="button" accessibilityLabel="섹션 추가" onPress={openCreateSection}
                  style={({ pressed }) => [styles.addSectionBtn, { opacity: pressed ? 0.6 : 1 }]}>
                  <Icon name="bookmark" size={14} color={colors.textMuted} />
                  <Txt variant="small" tone="muted">섹션 추가</Txt>
                </Pressable>
              ) : null}
            </>
          ) : isChecklistProject && projectCompletedRoots.length > 0 ? (
            <View style={styles.checklistAllDone}>
              <Icon name="check-circle" size={24} color={colors.accentText} />
              <Txt variant="bodyStrong">모두 완료</Txt>
            </View>
          ) : (
            <EmptyTaskCard
              title={activeSavedFilter ? '일치하는 할 일 없음' : effectiveScope === 'inbox' ? '미분류 할 일 없음' : '할 일 없음'}
              action={activeSavedFilter
                ? { label: '전체 보기', icon: 'layers', onPress: () => selectScope('all') }
                : { label: '할 일 추가', icon: 'plus', onPress: () => quickAdd.open({ projectId: selected?.id ?? null }) }}>
              {!activeSavedFilter ? (
                <View style={styles.emptyActions}>
                  <Button label="템플릿" kind="secondary" icon="bookmark" onPress={() => setShowTemplates(true)} />
                  {selected ? <Button label="섹션 추가" kind="ghost" icon="plus" onPress={openCreateSection} /> : null}
                </View>
              ) : null}
            </EmptyTaskCard>
          )}

          {!selectedIds && isChecklistProject && projectCompletedRoots.length > 0 ? (
            <View style={{ paddingHorizontal: CARD_INSET }}>
              <Button
                label={`초기화 (${projectCompletedRoots.length})`}
                kind="secondary" icon="rotate-ccw"
                onPress={resetProjectChecklist} />
            </View>
          ) : null}

          {!selectedIds && completedEntries.length > 0 ? (
            <CompletedEntriesCard
              entries={completedEntries} open={completedExpanded} metaOf={completedMeta}
              header={(
                <Pressable
                  accessibilityRole="button" accessibilityLabel={`완료한 일 ${completedEntries.length}개 ${completedExpanded ? '접기' : '펼치기'}`}
                  accessibilityState={{ expanded: completedExpanded }}
                  onPress={() => {
                    haptic.tap();
                    if (isChecklistProject) setChecklistDoneCollapsed((c) => !c);
                    else setShowCompleted((open) => !open);
                  }}
                  style={({ pressed }) => [styles.completedToggle, { flex: 1, opacity: pressed ? 0.6 : 1 }]}>
                  <Icon name={completedExpanded ? 'chevron-down' : 'chevron-right'} size={15} color={colors.textFaint} />
                  <Txt variant="smallStrong" tone="muted" tabular>완료 {completedEntries.length}</Txt>
                </Pressable>
              )}
              headerRight={!isChecklistProject && !activeSavedFilter ? (
                <Pressable
                  accessibilityRole="button" accessibilityLabel={`완료한 일 표시 기간 ${doneWindowLabel}`} hitSlop={10}
                  onPress={() => {
                    haptic.tap();
                    setPickingDoneWindow(true);
                  }}
                  style={({ pressed }) => ({ paddingVertical: space.sm, opacity: pressed ? 0.5 : 1 })}>
                  <Txt variant="caption" tone="faint">{doneWindowLabel}</Txt>
                </Pressable>
              ) : undefined} />
          ) : !selectedIds && hasAnyCompletedInScope ? (
            <SectionCard
              folded
              header={(
                <View style={styles.emptyCompletedHeader}>
                  <Txt variant="smallStrong" tone="faint" tabular style={{ flex: 1 }}>완료 0</Txt>
                  <Pressable
                    accessibilityRole="button" accessibilityLabel={`완료한 일 표시 기간 ${doneWindowLabel}`} hitSlop={10}
                    onPress={() => {
                      haptic.tap();
                      setPickingDoneWindow(true);
                    }}
                    style={({ pressed }) => [styles.doneWindowBtn, { opacity: pressed ? 0.5 : 1 }]}>
                    <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>{doneWindowLabel}</Txt>
                    <Icon name="chevron-down" size={12} color={colors.accentText} />
                  </Pressable>
                </View>
              )} />
          ) : null}
          </View>
        </ScrollView>
        </KeyboardAvoidingView>
        </SortScrollContext.Provider>
      )}

      <SelectionBatchBar selection={selection} inView={visibleTasks} />

      <Sheet visible={listMenu} onClose={() => setListMenu(false)}>
        {canPasteTasks && clipboard ? (
          <Row
            icon="clipboard"
            label={`${clipboardSummaryLabel(clipboard)} 붙여넣기`}
            detail={pasteLoc || undefined}
            onPress={() => {
              setListMenu(false);
              handlePaste();
            }} />
        ) : null}
        {savedFilters.length > 0 ? (
          <Row
            icon="filter" label="저장된 필터"
            onPress={() => {
              setListMenu(false);
              setPickingSavedFilter(true);
            }} />
        ) : null}
        <Row
          icon="sliders" label="보기 옵션"
          detail={activeSavedFilter && sort === 'manual' ? sortLabels.schedule : sort !== 'manual' ? sortLabels[sort] : undefined}
          onPress={() => {
            setListMenu(false);
            setPickingSort(true);
          }} />
        {selecting || tasks.length > 0 ? (
          <Row
            icon="check-square" label={selecting ? '선택 취소' : '여러 개 선택'}
            onPress={() => {
              haptic.tap();
              setListMenu(false);
              if (selecting) clearSelection();
              else selection.enter();
            }} />
        ) : null}
        {effectiveScope === 'inbox' && scopeRoots.length >= 2 ? (
          <Row
            icon="zap" label="미분류 정리"
            onPress={() => {
              setListMenu(false);
              openTriage();
            }} />
        ) : null}
        <Row
          icon="bookmark" label="체크리스트 템플릿"
          onPress={() => {
            setListMenu(false);
            setShowTemplates(true);
          }} />
        <Row
          icon="tag" label="태그 관리"
          onPress={() => {
            setListMenu(false);
            setManagingTags(true);
          }} />
        {selected ? (
          <Row
            icon="edit-2" label="목록 관리"
            onPress={() => {
              setListMenu(false);
              setProjectMenu(true);
            }} />
        ) : activeSavedFilter ? (
          <Row
            icon="edit-2" label="필터 관리"
            onPress={() => {
              setListMenu(false);
              setSavedViewMenu(true);
            }} />
        ) : null}
      </Sheet>

      <Sheet visible={pickingSavedFilter} onClose={() => setPickingSavedFilter(false)} title="저장된 필터">
        {pickingSavedFilter ? (
          <PlainScroll style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
            {savedFilters.map((filter) => {
              const criteria = describeSavedFilter(filter);
              const matchCount = savedFilterCounts.get(filter.id) ?? 0;
              const detail = criteria ? `${criteria} · ${matchCount}개` : `${matchCount}개`;
              return (
                <Row
                  key={filter.id} icon={savedFilterIcon(filter.icon)} label={filter.name} detail={detail}
                  trailing={effectiveScope === VIEW_PREFIX + filter.id ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                  onPress={() => {
                    haptic.tap();
                    setPickingSavedFilter(false);
                    selectScope(VIEW_PREFIX + filter.id);
                  }} />
              );
            })}
          </PlainScroll>
        ) : null}
      </Sheet>

      {showTemplates ? (
        <TemplatesSheet
          visible onClose={() => setShowTemplates(false)}
          projectId={selected?.id ?? null} />
      ) : null}

      <Sheet visible={!!dateQueue} onClose={closeDates} title="날짜 정리">
        {lastDate ? (
          <View style={styles.lastDate}>
            <Icon name="check-circle" size={15} color={colors.accentText} />
            <Txt variant="small" tone="muted" tabular numberOfLines={1} style={{ flex: 1 }}>{lastDate.label}</Txt>
            <Pressable accessibilityRole="button" accessibilityLabel="실행 취소" hitSlop={8}
              onPress={() => {
                lastDate.undo();
                setDateQueue([lastDate.id, ...remainingDates]);
                setLastDate(null);
              }}>
              <Txt variant="smallStrong" tone="accent">실행 취소</Txt>
            </Pressable>
          </View>
        ) : null}
        {dateTask ? (
          <AssignDate key={dateTask.id + todayKey} task={dateTask} today={nowDate}
            projectName={dateTask.project_id ? projectNames.get(dateTask.project_id) : undefined}
            remaining={remainingDates.length} allOpenTasks={allOpenTasks}
            onSkip={() => remainingDates.length === 1 ? closeDates() : setDateQueue(remainingDates.slice(1))}
            onAssign={assignDate} />
        ) : <Button kind="secondary" label="닫기" onPress={closeDates} />}
      </Sheet>

      <Sheet visible={!!triageQueue} onClose={closeTriage} title="미분류 정리">
        {triageTask ? (
          <PlainScroll keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ gap: space.md }}>
            <View style={{ gap: 6 }}>
              <View style={styles.progressHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <ProjectPie value={triageTotal > 0 ? triageStep / triageTotal : 1} size={16} />
                  <Txt variant="caption" tone="muted" tabular>
                    {triageStep}/{triageTotal}
                  </Txt>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="건너뛰기" hitSlop={8} onPress={() => advanceTriage(triageTask.id)}>
                  <Txt variant="caption" tone="muted">건너뛰기</Txt>
                </Pressable>
              </View>
              <ProgressBar value={triageTotal > 0 ? triageStep / triageTotal : 1} height={4} />
            </View>

            <View style={[styles.triageCard, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
              <Txt variant="bodyStrong" numberOfLines={2}>
                <PriorityMark priority={triageTask.priority} />{triageTask.title}
              </Txt>
              {triageTask.notes?.trim() ? (
                <Txt variant="small" tone="muted" numberOfLines={2}>{triageTask.notes.trim()}</Txt>
              ) : null}
              <Txt variant="caption" tone="faint">
                {(triageTask.project_id ? '#' + (projectNames.get(triageTask.project_id) ?? '') : '미분류')
                  + (triageDueDate ? ' · ' + formatDate(triageDueDate, nowDate) : ' · 날짜 없음')}
              </Txt>
            </View>

            <View style={{ gap: 6 }}>
              <Txt variant="caption" tone="muted">목록</Txt>
              <PlainScroll horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                <Chip
                  icon="inbox" label="미분류" selected={triageTask.project_id === null}
                  onPress={() => taskActions.update(triageTask.id, { project_id: null, section_id: null })} />
                {orderedProjects.map((project) => {
                  const meta = projectMeta[project.id];
                  return (
                    <Chip
                      key={project.id}
                      icon={meta?.icon ?? 'hash'}
                      color={listColor(meta?.color, isDark)}
                      label={project.name}
                      selected={triageTask.project_id === project.id}
                      onPress={() => taskActions.update(triageTask.id, { project_id: project.id, section_id: null })} />
                  );
                })}
              </PlainScroll>
            </View>

            <View style={{ gap: 6 }}>
              <Txt variant="caption" tone="muted">언제</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Chip
                  icon="sun" label="오늘"
                  selected={!!triageDueDate && triageDueDate.equals(nowDate)}
                  onPress={() => flow.reschedule(triageTask, nowDate)} />
                <Chip
                  icon="sunrise" label="내일"
                  selected={!!triageDueDate && triageDueDate.equals(nowDate.add({ days: 1 }))}
                  onPress={() => flow.reschedule(triageTask, nowDate.add({ days: 1 }))} />
                <Chip
                  icon="coffee" label="주말"
                  selected={!!triageDueDate && triageDueDate.equals(triageSaturday)}
                  onPress={() => flow.reschedule(triageTask, triageSaturday)} />
                <Chip
                  icon="slash" label="없음"
                  selected={!triageDueDate}
                  onPress={() => flow.reschedule(triageTask, null)} />
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Txt variant="caption" tone="muted">우선순위</Txt>
              <PriorityPicker
                value={triageTask.priority}
                onChange={(priority) => {
                  haptic.tap();
                  taskActions.update(triageTask.id, { priority });
                }} />
            </View>

            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.xs }}>
              <Button
                label="완료" kind="secondary" icon="check" style={{ flex: 1, paddingHorizontal: space.xs }}
                onPress={() => {
                  const id = triageTask.id;
                  flow.complete(triageTask);
                  advanceTriage(id);
                }} />
              <Button
                label="삭제" kind="danger" icon="trash-2" style={{ flex: 1, paddingHorizontal: space.xs }}
                accessibilityHint="하위 작업도 함께 삭제합니다. 삭제 직후 실행 취소할 수 있습니다."
                onPress={() => {
                  const id = triageTask.id;
                  flow.remove(triageTask);
                  advanceTriage(id);
                }} />
              <Button
                label={(remainingTriage?.length ?? 0) <= 1 ? '마치기' : '다음'}
                icon={(remainingTriage?.length ?? 0) <= 1 ? 'check-circle' : 'arrow-right'}
                style={{ flex: 1.2, paddingHorizontal: space.xs }}
                onPress={() => advanceTriage(triageTask.id)} />
            </View>
          </PlainScroll>
        ) : (
          <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.lg }}>
            <Icon name="check-circle" size={28} color={colors.accentText} />
            <Txt variant="bodyStrong">정리 완료</Txt>
            <Button label="닫기" kind="secondary" onPress={closeTriage} style={{ alignSelf: 'stretch' }} />
          </View>
        )}
      </Sheet>

      <Sheet visible={pickingDoneWindow} onClose={() => setPickingDoneWindow(false)} title="표시 기간">
        {doneWindows.map((item) => (
          <Row
            key={item.value} label={item.label}
            trailing={doneWindow === item.value ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
            onPress={() => {
              haptic.tap();
              setDoneWindow(item.value);
              setPickingDoneWindow(false);
            }} />
        ))}
        <Divider style={{ marginVertical: space.xs }} />
        <Row
          icon="check-circle" label="완료한 일"
          trailing={<Icon name="chevron-right" size={18} color={colors.textFaint} />}
          onPress={() => {
            setPickingDoneWindow(false);
            router.push('/completed');
          }} />
      </Sheet>

      <Sheet visible={pickingSort} onClose={() => setPickingSort(false)} title="보기 옵션">
        {/* A saved filter mixes lists, so it has no order of its own to drag: 직접 정렬 is not offered there, and the
            schedule order it then shows is the one checked. */}
        {(['manual', 'smart', 'schedule', 'priority', 'title'] as SortMode[]).filter((option) => !(activeSavedFilter && option === 'manual')).map((option) => (
          <Row
            key={option}
            icon={option === 'manual' ? 'menu' : option === 'smart' ? 'zap' : option === 'schedule' ? 'calendar' : option === 'priority' ? 'flag' : 'type'}
            label={sortLabels[option]}
            trailing={(activeSavedFilter && sort === 'manual' ? 'schedule' : sort) === option ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
            onPress={() => {
              haptic.tap();
              setSort(option);
              setPickingSort(false);
            }} />
        ))}
      </Sheet>

      <Sheet visible={projectMenu && !!selected} onClose={() => setProjectMenu(false)} title={selected ? '#' + selected.name : ''}>
        <PlainScroll style={{ maxHeight: 480 }} showsVerticalScrollIndicator={false}>
          <Row icon="plus" label="섹션 추가" onPress={openCreateSection} />
          <Row
            icon="bookmark" label="템플릿 추가"
            onPress={() => {
              setProjectMenu(false);
              setShowTemplates(true);
            }} />
          <Row icon="edit-2" label="목록 편집" onPress={openRename} />
          <Divider style={{ marginVertical: space.xs }} />
          <Row
            icon="check-square" label="체크리스트 모드"
            trailing={(
              <AppSwitch
                value={!!selectedMeta?.checklistMode}
                onValueChange={(val) => {
                  if (!selected) return;
                  haptic.tap();
                  patchProjectMeta(selected.id, { checklistMode: val });
                }} />
            )} />
          <Row
            icon="bookmark" label="상단 고정"
            trailing={(
              <AppSwitch
                value={!!selectedMeta?.pinned}
                onValueChange={(val) => {
                  if (!selected) return;
                  haptic.tap();
                  patchProjectMeta(selected.id, { pinned: val });
                }} />
            )} />
          <Row
            icon="bar-chart-2" label="진행률 표시"
            trailing={(
              <AppSwitch
                value={selectedMeta?.showProgress !== false}
                onValueChange={(val) => {
                  if (!selected) return;
                  haptic.tap();
                  patchProjectMeta(selected.id, { showProgress: val });
                }} />
            )} />
          {canMoveProjectUp || canMoveProjectDown ? <Divider style={{ marginVertical: space.xs }} /> : null}
          {canMoveProjectUp ? (
            <Row
              icon="arrow-up" label="위로 이동"
              onPress={() => moveSelectedProject(-1)} />
          ) : null}
          {canMoveProjectDown ? (
            <Row
              icon="arrow-down" label="아래로 이동"
              onPress={() => moveSelectedProject(1)} />
          ) : null}
          <Divider style={{ marginVertical: space.xs }} />
          <Row
            icon="trash-2" label="목록 삭제" tone="danger"
            onPress={() => {
              setProjectMenu(false);
              setConfirmDelete(true);
            }} />
        </PlainScroll>
      </Sheet>

      <Sheet visible={savedViewMenu && !!activeSavedFilter} onClose={() => setSavedViewMenu(false)} title={activeSavedFilter?.name ?? ''}>
        {activeSavedFilter ? (
          <>
            {activeSavedFilterCriteria ? (
              <Txt variant="small" tone="muted" style={{ marginBottom: space.sm }}>
                {activeSavedFilterCriteria} · {scopeRoots.length}개
              </Txt>
            ) : null}
            <Row
              icon="edit-2" label="필터 편집"
              onPress={() => openEditSavedFilter(activeSavedFilter)} />
            <Row
              icon="bookmark" label={activeSavedFilter.pinned ? '고정 해제' : '목록에 고정'}
              onPress={() => {
                const target = activeSavedFilter;
                const willPin = !target.pinned;
                setSavedViewMenu(false);
                haptic.tap();
                toggleSavedFilterPin(target.id);
                showToast(willPin ? `‘${target.name}’ 필터를 목록에 고정했습니다.` : `‘${target.name}’ 고정을 해제했습니다.`);
              }} />
            <Row
              icon="trash-2" label="필터 삭제" tone="danger"
              onPress={() => {
                setSavedViewMenu(false);
                setConfirmFilterDelete(activeSavedFilter);
              }} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={!!editingFilter} onClose={() => setEditingFilter(null)} title="필터 편집">
        <View style={{ gap: space.md }}>
          <TextInput
            value={filterEditName} onChangeText={setFilterEditName} autoFocus maxLength={60}
            placeholder="필터 이름" placeholderTextColor={colors.textFaint}
            returnKeyType="done" onSubmitEditing={saveEditedFilter} accessibilityLabel="필터 이름"
            style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
          <View style={{ gap: 6 }}>
            <Txt variant="caption" tone="muted">아이콘</Txt>
            <View style={styles.iconGrid}>
              {SAVED_FILTER_ICONS.map((ic) => {
                const active = filterEditIcon === ic;
                return (
                  <Pressable
                    key={ic} accessibilityRole="button" accessibilityLabel={'아이콘 ' + ic}
                    onPress={() => {
                      haptic.tap();
                      setFilterEditIcon(ic);
                    }}
                    style={[
                      styles.iconPick,
                      {
                        borderColor: active ? colors.accent : colors.border,
                        backgroundColor: active ? colors.accentSoft : 'transparent',
                      },
                    ]}>
                    <Icon name={ic} size={17} color={active ? colors.accentText : colors.textMuted} />
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="취소" kind="secondary" onPress={() => setEditingFilter(null)} style={{ flex: 1 }} />
            <Button label="저장" disabled={!filterEditName.trim()} onPress={saveEditedFilter} style={{ flex: 1 }} />
          </View>
        </View>
      </Sheet>

      <Sheet visible={!!managingSection} onClose={() => setManagingSection(null)} title={managingSection?.name ?? ''}>
        <Row
          icon="plus" label="할 일 추가"
          onPress={() => {
            const target = managingSection;
            setManagingSection(null);
            if (target && selected) quickAdd.open({ projectId: selected.id, sectionId: target.id });
          }} />
        <Row
          icon="edit-2" label="이름 변경"
          onPress={() => {
            if (!managingSection) return;
            setSectionName(managingSection.name);
            setSectionEditor({ mode: 'rename', section: managingSection });
            setManagingSection(null);
          }} />
        {canMoveSectionUp ? (
          <Row
            icon="arrow-up" label="위로 이동"
            onPress={() => {
              if (!managingSection) return;
              moveSection(managingSection, -1);
            }} />
        ) : null}
        {canMoveSectionDown ? (
          <Row
            icon="arrow-down" label="아래로 이동"
            onPress={() => {
              if (!managingSection) return;
              moveSection(managingSection, 1);
            }} />
        ) : null}
        <Row
          icon="trash-2" label="섹션 삭제" tone="danger"
          onPress={() => {
            if (!managingSection) return;
            setConfirmSectionDelete(managingSection);
            setManagingSection(null);
          }} />
      </Sheet>

      {/* A section is deleted on the server for good (its tasks stay in the list); a saved filter is gone for good too. */}
      <ConfirmSheet
        visible={!!confirmSectionDelete && !managingSection}
        title={`‘${confirmSectionDelete?.name ?? ''}’ 섹션을 삭제할까요?`}
        message="할 일은 목록에 남고, 섹션만 사라집니다."
        onConfirm={() => {
          if (!confirmSectionDelete) return;
          haptic.warning();
          sectionActions.remove(confirmSectionDelete.id);
          showToast(`‘${confirmSectionDelete.name}’ 섹션을 삭제했습니다.`);
        }}
        onClose={() => setConfirmSectionDelete(null)} />
      <ConfirmSheet
        visible={!!confirmFilterDelete && !savedViewMenu}
        title={`‘${confirmFilterDelete?.name ?? ''}’ 필터를 삭제할까요?`}
        message="할 일은 그대로 남고, 저장한 필터만 사라집니다."
        onConfirm={() => {
          if (!confirmFilterDelete) return;
          haptic.warning();
          if (activeSavedFilter?.id === confirmFilterDelete.id) selectScope('inbox');
          deleteSavedFilter(confirmFilterDelete.id);
          showToast(`‘${confirmFilterDelete.name}’ 필터를 삭제했습니다.`);
        }}
        onClose={() => setConfirmFilterDelete(null)} />
      {managingTags ? <TagManageSheet visible onClose={() => setManagingTags(false)} /> : null}

      <Sheet visible={!!sectionEditor} onClose={() => setSectionEditor(null)} title={sectionEditor?.mode === 'rename' ? '섹션 이름' : '새 섹션'}>
        <View style={{ gap: space.md }}>
          <TextInput
            value={sectionName} onChangeText={setSectionName} autoFocus maxLength={120}
            placeholder="섹션 이름" placeholderTextColor={colors.textFaint}
            returnKeyType="done" onSubmitEditing={saveSection} accessibilityLabel="섹션 이름"
            style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="취소" kind="secondary" onPress={() => setSectionEditor(null)} style={{ flex: 1 }} />
            <Button
              label={sectionEditor?.mode === 'rename' ? '저장' : '만들기'} loading={sectionActions.creating}
              disabled={!sectionName.trim()} onPress={saveSection} style={{ flex: 1 }} />
          </View>
        </View>
      </Sheet>

      <Sheet visible={!!editor} onClose={() => setEditor(null)} title={editor?.mode === 'rename' ? '목록 편집' : '새 목록'}>
        <View style={{ gap: space.md }}>
          <TextInput
            value={projectName} onChangeText={setProjectName} autoFocus maxLength={120}
            placeholder="목록 이름" placeholderTextColor={colors.textFaint}
            returnKeyType="done" onSubmitEditing={saveProject} accessibilityLabel="목록 이름"
            style={[type.body, styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
          <View style={{ gap: 6 }}>
            <Txt variant="caption" tone="muted">색상</Txt>
            <View style={styles.swatchRow}>
              {LIST_COLORS.map((swatch) => {
                const active = listColorEntry(projectColor)?.id === swatch.id;
                return (
                  <Pressable
                    key={swatch.id} accessibilityRole="radio" accessibilityLabel={'색상 ' + swatch.label} accessibilityState={{ selected: active }}
                    onPress={() => {
                      haptic.tap();
                      setProjectColor(swatch.stored);
                    }}
                    style={[
                      styles.swatch,
                      { backgroundColor: isDark ? swatch.dark : swatch.light, borderColor: active ? colors.text : 'transparent' },
                    ]}>
                    {active ? <Icon name="check" size={14} color={colors.background} /> : null}
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={{ gap: 6 }}>
            <Txt variant="caption" tone="muted">아이콘</Txt>
            <View style={styles.iconGrid}>
              {PROJECT_ICONS.map((ic) => {
                const active = projectIcon === ic;
                return (
                  <Pressable
                    key={ic} accessibilityRole="button" accessibilityLabel={'아이콘 ' + ic}
                    onPress={() => {
                      haptic.tap();
                      setProjectIcon(ic);
                    }}
                    style={[
                      styles.iconPick,
                      {
                        borderColor: active ? colors.accent : colors.border,
                        backgroundColor: active ? colors.accentSoft : 'transparent',
                      },
                    ]}>
                    <Icon name={ic} size={17} color={active ? listColor(projectColor, isDark) ?? colors.accentText : colors.textMuted} />
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label="취소" kind="secondary" onPress={() => setEditor(null)} style={{ flex: 1 }} />
            <Button
              label={editor?.mode === 'rename' ? '저장' : '만들기'} loading={projectActions.creating}
              disabled={!projectName.trim()} onPress={saveProject} style={{ flex: 1 }} />
          </View>
        </View>
      </Sheet>

      <ConfirmSheet
        visible={confirmDelete && !!selected}
        title={`#${selected?.name ?? ''} 목록을 삭제할까요?`}
        message={deleteProjectMessage}
        onConfirm={() => {
          haptic.warning();
          deleteSelected();
        }}
        onClose={() => setConfirmDelete(false)} />

      <TaskListSheets sheets={sheets} onStartSelect={startSelect} />
    </Screen></TaskSelectionContext.Provider>
  );
}

/** A mini circular progress pie (outer ring + clockwise inner pie wedge). */
function ProjectPie({ value, size = 16 }: { value: number; size?: number }) {
  const { colors } = useTheme();
  const ratio = Math.max(0, Math.min(1, value));
  const cx = size / 2;
  const outerR = cx - 1.25;
  const pieR = (cx - 2.75) / 2;
  const pieStroke = pieR * 2;
  const circ = 2 * Math.PI * pieR;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <Circle cx={cx} cy={cx} r={outerR} fill="none" stroke={ratio > 0 ? colors.accent : colors.control} strokeWidth={1.5} />
      {ratio > 0 ? (
        <Circle
          cx={cx} cy={cx} r={pieR} fill="none" stroke={colors.accent} strokeWidth={pieStroke}
          strokeDasharray={`${circ * ratio} ${circ}`} transform={`rotate(-90 ${cx} ${cx})`} />
      ) : null}
    </Svg>
  );
}

/** Restore the selected chip into view after a drawer jump, keyboard navigation or a resize. */
function ChoiceRail({ activeIndex, filters, children }: { activeIndex: number; filters?: boolean; children: ReactNode }) {
  const scroll = useRef<ScrollViewInstance>(null);
  const width = useRef(0);
  const positions = useRef(new Map<number, { x: number; width: number }>());
  // Initial measurements may arrive after a deep link has already switched the active list.
  const selectedIndex = useRef(activeIndex);
  const reveal = useCallback(() => {
    const item = positions.current.get(selectedIndex.current);
    if (!width.current || !item) return;
    const inset = Math.max(space.sm, (width.current - item.width) / 2);
    // Keep the first choices visible when the selected one already fits with them.
    const overflow = item.x + item.width + space.sm - width.current;
    // On narrow screens reveal Inbox with the adjacent bucket shortcut still in view.
    const offset = !filters && selectedIndex.current === 2 ? overflow : item.x - inset;
    scroll.current?.scrollTo({ x: overflow <= 0 ? 0 : Math.max(0, offset), animated: false });
  }, [filters]);
  useLayoutEffect(() => {
    selectedIndex.current = activeIndex;
    reveal();
  }, [activeIndex, reveal]);

  return (
    <PlainScroll ref={scroll} horizontal showsHorizontalScrollIndicator={false}
      style={filters ? styles.filterScroll : styles.listScroll}
      onContentSizeChange={reveal}
      onLayout={({ nativeEvent }) => { width.current = nativeEvent.layout.width; reveal(); }}
      contentContainerStyle={filters ? styles.filterRail : styles.listRail}>
      {Children.map(children, (child, index) => (
        <View style={styles.railItem} onLayout={({ nativeEvent }) => {
          positions.current.set(index, nativeEvent.layout);
          if (index === selectedIndex.current) reveal();
        }}>
          {child}
        </View>
      ))}
    </PlainScroll>
  );
}

/** A filter inside the chosen list: plain text, the selected one on a quiet fill, so it never reads as a second list row. */
function FilterPill({ label, count, selected, onPress }: { label: string; count?: number; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={count ? `${label} ${count}` : label} accessibilityState={{ selected }} hitSlop={{ top: 6, bottom: 6 }}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.filterPill,
        { backgroundColor: selected ? colors.surface : 'transparent', borderColor: selected ? colors.border : 'transparent', opacity: pressed ? 0.6 : 1 },
      ]}>
      <Txt variant="smallStrong" tone={selected ? 'accent' : 'muted'} style={{ fontWeight: selected ? '700' : '500' }}>{label}</Txt>
      {count ? <Txt variant="metaStrong" tone={selected ? 'accent' : 'muted'} tabular>{count}</Txt> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  scopeTitle: {
    paddingHorizontal: space.lg, paddingBottom: space.xs,
    ...Platform.select({ web: { textWrap: 'balance', wordBreak: 'keep-all', overflowWrap: 'anywhere' } }),
  },
  emptyActions: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap', justifyContent: 'center', paddingHorizontal: space.sm },
  chipStripRow: { flexDirection: 'row', alignItems: 'center', paddingBottom: space.xs },
  addListWrap: { flexDirection: 'row', alignItems: 'center', flexShrink: 0, gap: space.sm, paddingLeft: space.xs, paddingRight: space.md },
  chipStripDivider: { width: StyleSheet.hairlineWidth, height: 18 },
  projectChipWrap: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, paddingTop: 2, paddingBottom: space.xs },
  progressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  listScroll: { flex: 1 },
  listRail: { paddingLeft: CARD_INSET, paddingRight: space.md, gap: space.sm, alignItems: 'center', minHeight: 42 },
  filterScroll: { flex: 1 },
  lastDate: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: space.sm, minHeight: 38 },
  planButton: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 38, borderRadius: radius.md,
    paddingHorizontal: space.sm, marginLeft: space.xs, marginRight: CARD_INSET },
  railItem: { minHeight: 44, justifyContent: 'center' },
  filterRail: { paddingHorizontal: CARD_INSET, gap: 2, alignItems: 'center' },
  filterPill: { minHeight: 38, minWidth: 44, justifyContent: 'center', paddingHorizontal: 9, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 4 },
  triageCard: {
    borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: 4,
  },
  checklistAllDone: {
    alignItems: 'center', gap: 6, paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.md,
  },
  input: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
  swatchRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  swatch: {
    width: 30, height: 30, borderRadius: 15, borderWidth: 2, alignItems: 'center', justifyContent: 'center',
  },
  iconGrid: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  iconPick: {
    width: 38, height: 38, borderRadius: radius.md, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center',
  },
  cards: { gap: CARD_GAP, paddingTop: 2 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm, minHeight: 40 },
  emptySection: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.xl, paddingVertical: 12,
  },
  addSectionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, paddingVertical: space.md,
  },
  completedToggle: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, paddingVertical: space.sm,
  },
  emptyCompletedHeader: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, minHeight: 38, gap: space.sm,
  },
  doneWindowBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: space.xs, paddingHorizontal: 4,
  },
});
