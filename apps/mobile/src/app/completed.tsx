import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler, Platform, Pressable, ScrollView as PlainScroll, type ScrollViewInstance, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View,
} from 'react-native';
import { RefreshControl, ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyDone, EmptySearch, OfflineArt } from '@/components/art';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { closeActiveSwipe } from '@/components/SortableList';
import {
  Button, Chip, EMPTY_ART, EmptyState, Header, Icon, IconButton, Loading, Row, safeBack, Screen, SectionCard, Sheet, Txt,
} from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { useCompletedTasks, useProjects, useSubtaskProgress, useTagNames, useTaskActions, useTaskIndex, useWithArchivedCompletions } from '@/data/tasks';
import { orderProjects } from '@/features/drawer/model';
import { KEY_PRIORITY, matchesCombo, useKeyboard, useKeyHandler, useListCursor, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { completionDismissKey, repeatedOccurrence, useDismissedCompletions } from '@/features/tasks/dismissedCompletions';
import { listColor } from '@/features/tasks/listColors';
import { useProjectMetaMap } from '@/features/tasks/projectMeta';
import { CompletedInspectSheet } from '@/features/tasks/CompletedInspectSheet';
import { type CompletedEntry, CompletedTaskRow, useCompletedEntryActions } from '@/features/tasks/CompletedTaskRow';
import { api } from '@/lib/api';
import { useLogicalTodayKey } from '@/lib/clock';
import {
  deviceTimeZone, formatDate, formatTime, logicalDayStart, sameInstant, Temporal,
  weekStart,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { searchTasks } from '@/lib/search';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { CARD_GAP, CARD_INSET, fontFamily, radius, space, useTheme } from '@/theme';

const PAGE = 60;
const RECURRING_LOOKBACK_DAYS = 90;

type PeriodFilter = 'all' | 'today' | 'week' | 'month';
type ProjectFilter = 'all' | 'inbox' | string;

interface LogbookEntry extends CompletedEntry {
  logicalDayKey: string;
  timeMinutes: number;
}

const entryIdOf = (entry: LogbookEntry) => entry.key;

function decorateCompletion(iso: string, zone: string, dayStartHour: number): { logicalDayKey: string; timeMinutes: number } {
  const zoned = Temporal.Instant.from(iso).toZonedDateTimeISO(zone);
  const baseDate = zoned.toPlainDate();
  const logicalDate = dayStartHour > 0 && zoned.hour < dayStartHour ? baseDate.subtract({ days: 1 }) : baseDate;
  return { logicalDayKey: logicalDate.toString(), timeMinutes: zoned.hour * 60 + zoned.minute };
}

/**
 * 완료한 일: finished tasks (and recent repeat occurrences), newest first, by day, on the shared 완료한 일 rows: tap shows
 * the record, a long press or 선택 selects (Android back ends it), swipes reopen or reveal [삭제], every delete has an undo.
 */
export default function Completed() {
  const { colors, isDark } = useTheme();
  // At large text it would cut the title. The 이번 주 filter below says the same number.
  const { width, fontScale } = useWindowDimensions();
  const roomForCount = width / Math.max(1, fontScale) >= 260;
  const insets = useSafeAreaInsets();
  const isFocused = useScreenFocused();
  useScreenContext('completed', isFocused);
  const { blurActiveInput } = useKeyboard();
  const prefs = usePersonalPrefs();
  const zone = deviceTimeZone();
  const todayKey = useLogicalTodayKey(prefs.dayStartHour, zone);
  const now = useMemo(() => Temporal.PlainDate.from(todayKey), [todayKey]);
  const dayRefMs = useMemo(
    () => logicalDayStart(now, zone, prefs.dayStartHour).epochMilliseconds + 12 * 3_600_000,
    [now, zone, prefs.dayStartHour],
  );
  const sinceDateKey = useMemo(() => now.subtract({ days: RECURRING_LOOKBACK_DAYS }).toString(), [now]);
  const sinceIso = useMemo(
    () => logicalDayStart(Temporal.PlainDate.from(sinceDateKey), zone, prefs.dayStartHour).toString(),
    [sinceDateKey, zone, prefs.dayStartHour],
  );

  const query = useCompletedTasks();
  const dismissedCompletions = useDismissedCompletions();
  const completionsQuery = useQuery({
    queryKey: [...keys.done, 'logbook', sinceDateKey, prefs.dayStartHour],
    queryFn: () => api.completionsSince(sinceIso),
    meta: { persist: false },
  });
  const completions = useWithArchivedCompletions(completionsQuery.data, Date.parse(sinceIso));
  const { data: projects } = useProjects();
  const projectMeta = useProjectMetaMap();
  const orderedProjects = useMemo(() => orderProjects(projects ?? [], projectMeta), [projects, projectMeta]);
  const { progress: subtaskProgress } = useSubtaskProgress();
  const tagNames = useTagNames();
  const taskActions = useTaskActions();
  const completed = useCompletedEntryActions();
  const [search, setSearch] = useState('');
  const [period, setPeriod] = useState<PeriodFilter>('all');
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('all');
  const [pickingProject, setPickingProject] = useState(false);
  const [hideSubtasks, setHideSubtasks] = useState(true);
  const filterKey = `${period}|${projectFilter}|${hideSubtasks ? '1' : '0'}|${search}`;
  const [pageState, setPageState] = useState<{ key: string; count: number }>({ key: filterKey, count: PAGE });
  const shown = pageState.key === filterKey ? pageState.count : PAGE;
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [inspecting, setInspecting] = useState<LogbookEntry | null>(null);
  const searchInput = useRef<TextInputInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const selecting = selectedIds !== null;

  useEffect(() => {
    if (!selecting || !isFocused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedIds(null);
      return true;
    });
    return () => sub.remove();
  }, [selecting, isFocused]);

  const names = useMemo(() => new Map((projects ?? []).map((project) => [project.id, project.name])), [projects]);
  // A finished subtask names its parent, which is already loaded: an open task, or one in this completed list.
  const { byId: openById } = useTaskIndex();
  const doneById = useMemo(
    () => new Map((query.data ?? []).map((task) => [task.id, task])),
    [query.data],
  );
  const parentTitles = useMemo(() => {
    const titles = new Map<string, string>();
    const list = query.data ?? [];
    if (!list.some((task) => task.parent_task_id)) return titles;
    for (const task of list) {
      if (!task.parent_task_id) continue;
      const parent = openById.get(task.parent_task_id) ?? doneById.get(task.parent_task_id);
      if (parent) titles.set(task.id, parent.title);
    }
    return titles;
  }, [query.data, openById, doneById]);

  // Merge one-off completed tasks with recurring task completion history chronologically, decorating each once.
  const allEntries = useMemo<LogbookEntry[]>(() => {
    const entries: LogbookEntry[] = [];
    for (const task of query.data ?? []) {
      if (!task.completed_at) continue;
      const { logicalDayKey, timeMinutes } = decorateCompletion(task.completed_at, zone, prefs.dayStartHour);
      entries.push({ key: task.id, task, completedAt: task.completed_at, isRecurring: false, logicalDayKey, timeMinutes });
    }
    const seenRecurring = new Set<string>();
    const met = new Set<string>();
    for (const completion of completions) {
      if (!completion.task.recurrence_rule || repeatedOccurrence(met, completion)) continue;
      const current = openById.get(completion.task.id);
      // Skip a recurring occurrence whose completion was undone (the task moved back to that slot).
      if (current && sameInstant(current.due_at, completion.occurrence_due_at)) continue;
      const dedupeKey = completionDismissKey(completion.task.id, completion.completed_at);
      if (dismissedCompletions.has(dedupeKey) || seenRecurring.has(dedupeKey)) continue;
      seenRecurring.add(dedupeKey);
      const { logicalDayKey, timeMinutes } = decorateCompletion(completion.completed_at, zone, prefs.dayStartHour);
      entries.push({
        key: `rec-${dedupeKey}`,
        task: completion.task,
        completedAt: completion.completed_at,
        isRecurring: true,
        logicalDayKey,
        timeMinutes,
      });
    }
    return entries.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
  }, [query.data, completions, dismissedCompletions, openById, zone, prefs.dayStartHour]);

  const weekStartKey = useMemo(() => weekStart(now, prefs.startOfWeek).toString(), [now, prefs.startOfWeek]);
  const monthStartKey = useMemo(() => now.with({ day: 1 }).toString(), [now]);

  // Apply non-period filters (subtasks visibility, project filter, search) first so period pill counts ALWAYS match
  // the exact number of rendered rows when each period is selected.
  const baseFiltered = useMemo<LogbookEntry[]>(() => {
    let pool = allEntries.filter((entry) => {
      if (hideSubtasks && entry.task.parent_task_id) return false;
      if (projectFilter !== 'all') {
        const effectiveProjectId = entry.task.project_id
          ?? (entry.task.parent_task_id
            ? (openById.get(entry.task.parent_task_id) ?? doneById.get(entry.task.parent_task_id))?.project_id ?? null
            : null);
        if (projectFilter === 'inbox' && effectiveProjectId !== null) return false;
        if (projectFilter !== 'inbox' && effectiveProjectId !== projectFilter) return false;
      }
      return true;
    });

    if (search.trim()) {
      // Evaluate search query against each entry's task while preserving recurring entries.
      const matchedTaskIds = new Set(
        searchTasks(
          pool.map((entry) => entry.task),
          search,
          {
            projectNames: names,
            tagNames,
            subtaskProgress,
            nowMs: dayRefMs,
            dayStartHour: prefs.dayStartHour,
          },
        ).map((task) => task.id),
      );
      pool = pool.filter((entry) => matchedTaskIds.has(entry.task.id));
    }
    return pool;
  }, [
    allEntries, hideSubtasks, projectFilter, openById, doneById, search, names, tagNames,
    subtaskProgress, dayRefMs, prefs.dayStartHour,
  ]);

  // Header week count uses the same subtask visibility & logical-day boundary as the rendered list.
  const weekDoneCount = useMemo(() => {
    let count = 0;
    for (const entry of allEntries) {
      if (hideSubtasks && entry.task.parent_task_id) continue;
      if (entry.logicalDayKey >= weekStartKey) count++;
    }
    return count;
  }, [allEntries, hideSubtasks, weekStartKey]);

  const periodCounts = useMemo<Record<PeriodFilter, number>>(() => {
    let today = 0;
    let week = 0;
    let month = 0;
    for (const entry of baseFiltered) {
      const day = entry.logicalDayKey;
      if (day === todayKey) today++;
      if (day >= weekStartKey) week++;
      if (day >= monthStartKey) month++;
    }
    return { all: baseFiltered.length, today, week, month };
  }, [baseFiltered, todayKey, weekStartKey, monthStartKey]);

  const filtered = useMemo<LogbookEntry[]>(() => {
    if (period === 'all') return baseFiltered;
    return baseFiltered.filter((entry) => {
      if (period === 'today') return entry.logicalDayKey === todayKey;
      if (period === 'week') return entry.logicalDayKey >= weekStartKey;
      return entry.logicalDayKey >= monthStartKey;
    });
  }, [baseFiltered, period, todayKey, weekStartKey, monthStartKey]);

  // Never split a single day card across the pagination cutoff: extend through the end of the boundary day.
  const effectiveShown = useMemo(() => {
    if (shown >= filtered.length) return filtered.length;
    const boundaryDay = filtered[shown - 1].logicalDayKey;
    let end = shown;
    while (end < filtered.length && filtered[end].logicalDayKey === boundaryDay) {
      end += 1;
    }
    return end;
  }, [filtered, shown]);

  const days = useMemo(() => {
    const groups = new Map<string, LogbookEntry[]>();
    for (let i = 0; i < effectiveShown; i += 1) {
      const entry = filtered[i];
      const list = groups.get(entry.logicalDayKey);
      if (list) list.push(entry);
      else groups.set(entry.logicalDayKey, [entry]);
    }
    return [...groups];
  }, [filtered, effectiveShown]);

  const shownEntries = useMemo(() => days.flatMap(([, entries]) => entries), [days]);

  const selectedEntries = useMemo(
    () => (selecting ? shownEntries.filter((entry) => selectedIds.has(entry.key)) : []),
    [shownEntries, selectedIds, selecting],
  );
  const reopenableEntries = useMemo(
    () => selectedEntries.filter((entry) => !entry.isRecurring),
    [selectedEntries],
  );
  const allSelected = selecting && shownEntries.length > 0 && shownEntries.every((entry) => selectedIds.has(entry.key));

  const anySheetOpen = !!inspecting || pickingProject || confirmDeleteSelected;
  const cursor = useListCursor(shownEntries, entryIdOf, {
    enabled: isFocused && !anySheetOpen && !selecting,
    scrollRef,
    estimatedRowHeight: 62,
  });

  const total = filtered.length;
  const hasAnyFilters = period !== 'all' || projectFilter !== 'all' || !hideSubtasks || !!search.trim();

  const reopenSelected = () => {
    if (reopenableEntries.length === 0) return;
    const targets = [...reopenableEntries];
    setSelectedIds(null);
    if (targets.length === 1) {
      completed.reopen(targets[0]);
      return;
    }
    haptic.tap();
    for (const entry of targets) taskActions.reopen(entry.task);
    showToast(`할 일 ${targets.length}개를 다시 열었습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        const open = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        for (const entry of targets) {
          const current = open.find((item) => item.id === entry.task.id);
          if (current) taskActions.complete(current, entry.completedAt);
        }
      },
    });
  };

  const deleteSelectedEntries = () => {
    if (selectedEntries.length === 0) return;
    haptic.warning();
    const targets = [...selectedEntries];
    setSelectedIds(null);
    completed.remove(targets);
  };

  const toggleSelect = useCallback((entry: CompletedEntry) => {
    haptic.tap();
    setSelectedIds((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(entry.key)) next.delete(entry.key);
      else next.add(entry.key);
      return next;
    });
  }, []);

  const handleStartSelect = useCallback((target: CompletedEntry) => {
    setSelectedIds(new Set([target.key]));
  }, []);

  const handleDeleteOne = useCallback((target: CompletedEntry) => {
    completed.remove([target]);
  }, [completed]);

  const handleInspect = useCallback((target: CompletedEntry) => {
    setInspecting(target as LogbookEntry);
  }, []);

  const closeInspect = useCallback(() => setInspecting(null), []);

  const refreshAll = async () => {
    await Promise.all([query.refetch(), completionsQuery.refetch()]);
  };

  const selectedProjectLabel = projectFilter === 'all'
    ? '목록'
    : projectFilter === 'inbox'
      ? '미분류'
      : names.get(projectFilter) ?? '목록';

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        if (event.repeat) return true;
        if (event.editing) {
          blurActiveInput();
        } else if (selecting) {
          setSelectedIds(null);
        } else if (search) {
          setSearch('');
        } else {
          safeBack();
        }
        return true;
      }
      if (event.editing) return false;
      if (selecting) {
        if (matchesCombo(event, 'mod+a')) {
          if (!event.repeat) {
            haptic.tap();
            setSelectedIds(allSelected ? new Set() : new Set(shownEntries.map((entry) => entry.key)));
          }
          return true;
        }
        if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
          if (!event.repeat && selectedEntries.length > 0) {
            setConfirmDeleteSelected(true);
          }
          return true;
        }
        return false;
      }

      if (matchesCombo(event, '/')) {
        searchInput.current?.focus();
        return true;
      }
      if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) {
        cursor.move(1);
        return true;
      }
      if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) {
        cursor.move(-1);
        return true;
      }
      if (matchesCombo(event, 'enter')) {
        if (cursor.focusedItem) {
          if (!event.repeat) setInspecting(cursor.focusedItem);
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'space') || matchesCombo(event, 'x')) {
        if (cursor.focusedItem && !cursor.focusedItem.isRecurring) {
          if (!event.repeat) completed.reopen(cursor.focusedItem);
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 'delete')) {
        if (cursor.focusedItem) {
          if (!event.repeat) completed.remove([cursor.focusedItem]);
          return true;
        }
        return false;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused && !anySheetOpen },
  );

  return (
    <Screen>
      <Header
        title={selecting ? `${selectedEntries.length}개 선택` : '완료한 일'}
        left={selecting ? (
          <IconButton name="x" label="선택 취소" onPress={() => setSelectedIds(null)} />
        ) : (
          <IconButton name="arrow-left" label="뒤로" onPress={() => safeBack()} />
        )}
        right={selecting ? (
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={allSelected ? '전체 해제' : '전체 선택'}
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedIds(allSelected ? new Set() : new Set(shownEntries.map((entry) => entry.key)));
              }}
              style={({ pressed }) => [styles.headerTextBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="smallStrong" tone="accent">{allSelected ? '전체 해제' : '전체 선택'}</Txt>
            </Pressable>
          </View>
        ) : allEntries.length > 0 ? (
          <View style={styles.headerActions}>
            {roomForCount ? <Txt variant="small" tone="faint" tabular>이번 주 {weekDoneCount}</Txt> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="완료 기록 여러 개 선택"
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedIds(new Set());
              }}
              style={({ pressed }) => [styles.headerTextBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="smallStrong" tone="accent">선택</Txt>
            </Pressable>
          </View>
        ) : undefined} />
      {query.isPending ? <Loading /> : query.isError ? (
        <EmptyState
          icon="cloud-off" art={<OfflineArt size={EMPTY_ART} />} title="불러오지 못함"
          action={<Button label="다시 시도" kind="secondary" onPress={() => void refreshAll()} />} />
      ) : (
        <>
          {allEntries.length > 0 ? (
            <View style={{ gap: space.sm, paddingBottom: space.sm }}>
              <View style={{ paddingHorizontal: CARD_INSET }}>
                <View style={[styles.searchField, { backgroundColor: colors.surfaceMuted }]}>
                  <Icon name="search" size={16} color={colors.textMuted} />
                  <TextInput
                    ref={searchInput}
                    value={search} onChangeText={setSearch} placeholder="검색" placeholderTextColor={colors.textFaint}
                    autoCorrect={false} returnKeyType="search" accessibilityLabel="완료한 일 검색"
                    style={[{ fontFamily, flex: 1, color: colors.text, fontSize: 15, paddingVertical: 8 }, Platform.select({ web: { outlineStyle: 'none' } as object, default: {} })]} />
                  {search ? <IconButton name="x" label="지우기" size={16} color={colors.textMuted} onPress={() => setSearch('')} style={{ width: 32, height: 32 }} /> : null}
                </View>
              </View>
              <PlainScroll
                horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ paddingHorizontal: CARD_INSET, gap: 6 }}>
                <Chip
                  label={periodCounts.all ? `전체 ${periodCounts.all}` : '전체'}
                  selected={period === 'all'}
                  onPress={() => setPeriod('all')} />
                <Chip
                  label={periodCounts.today ? `오늘 ${periodCounts.today}` : '오늘'}
                  selected={period === 'today'}
                  onPress={() => setPeriod('today')} />
                <Chip
                  label={periodCounts.week ? `이번 주 ${periodCounts.week}` : '이번 주'}
                  selected={period === 'week'}
                  onPress={() => setPeriod('week')} />
                <Chip
                  label={periodCounts.month ? `이번 달 ${periodCounts.month}` : '이번 달'}
                  selected={period === 'month'}
                  onPress={() => setPeriod('month')} />
                <Chip
                  icon={projectFilter !== 'all' && projectFilter !== 'inbox' ? (projectMeta[projectFilter]?.icon ?? 'hash') : 'folder'}
                  color={projectFilter !== 'all' && projectFilter !== 'inbox' ? listColor(projectMeta[projectFilter]?.color, isDark) : undefined}
                  label={selectedProjectLabel}
                  selected={projectFilter !== 'all'}
                  onPress={() => setPickingProject(true)} />
                <Chip
                  icon="layers" label="하위 포함" selected={!hideSubtasks}
                  onPress={() => setHideSubtasks((prev) => !prev)} />
              </PlainScroll>
            </View>
          ) : null}

          <ScrollView
            ref={scrollRef}
            onScrollBeginDrag={closeActiveSwipe}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: selecting ? space.xxl * 3 : space.xxl * 2, flexGrow: 1 }}
            refreshControl={<RefreshControl refreshing={query.isRefetching || completionsQuery.isRefetching} onRefresh={() => void refreshAll()} tintColor={colors.accent} colors={[colors.accent]} />}>
            {days.length === 0 ? (
              <EmptyState
                icon={hasAnyFilters ? 'search' : 'check-circle'}
                art={hasAnyFilters ? <EmptySearch size={EMPTY_ART} /> : <EmptyDone size={EMPTY_ART} />}
                title={hasAnyFilters ? '일치하는 기록 없음' : '완료한 일 없음'}
                action={hasAnyFilters ? (
                  <Button
                    label="필터 해제" kind="secondary"
                    onPress={() => {
                      setSearch('');
                      setPeriod('all');
                      setProjectFilter('all');
                      setHideSubtasks(true);
                    }} />
                ) : undefined} />
            ) : <View style={styles.cards}>{days.map(([day, entries]) => (
              <SectionCard key={day} title={formatDate(Temporal.PlainDate.from(day), now)} count={entries.length}>
                {entries.map((entry, index) => {
                  const { task } = entry;
                  const project = task.project_id ? names.get(task.project_id) : undefined;
                  const parentTitle = parentTitles.get(task.id);
                  return (
                    <CompletedTaskRow
                      key={entry.key} entry={entry} last={index === entries.length - 1}
                      meta={formatTime(entry.timeMinutes, prefs.timeFormat)
                        + (parentTitle ? ' · ' + parentTitle : project ? ' · #' + project : '')}
                      selecting={selecting} selected={selecting && selectedIds.has(entry.key)}
                      focused={!selecting && cursor.isFocused(entry.key)}
                      onPress={handleInspect}
                      onToggleSelect={toggleSelect}
                      onStartSelect={handleStartSelect}
                      onReopen={completed.reopen}
                      onDelete={handleDeleteOne} />
                  );
                })}
              </SectionCard>
            ))}</View>}
            {total > effectiveShown ? (
              <Pressable accessibilityRole="button" onPress={() => setPageState({ key: filterKey, count: effectiveShown + PAGE })} style={{ padding: space.lg, alignItems: 'center' }}>
                <Txt variant="smallStrong" tone="accent">더 보기</Txt>
              </Pressable>
            ) : null}
          </ScrollView>

          {selecting ? (
            <View
              style={[
                styles.selectBar,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderTopColor: colors.border,
                  paddingBottom: Math.max(insets.bottom, space.md),
                },
              ]}>
              <Button
                label={reopenableEntries.length > 0 ? `다시 열기 (${reopenableEntries.length})` : '다시 열기'}
                kind="secondary"
                icon="rotate-ccw"
                disabled={reopenableEntries.length === 0}
                onPress={reopenSelected}
                style={styles.selectActionBtn}
              />
              <Button
                label={selectedEntries.length > 0 ? `삭제 (${selectedEntries.length})` : '삭제'}
                kind="danger"
                icon="trash-2"
                disabled={selectedEntries.length === 0}
                onPress={deleteSelectedEntries}
                style={styles.selectActionBtn}
              />
            </View>
          ) : null}
        </>
      )}

      <Sheet visible={pickingProject} onClose={() => setPickingProject(false)} title="목록">
        {pickingProject ? (
          <PlainScroll style={{ maxHeight: 360 }}>
            <Row
              icon="layers" label="전체"
              trailing={projectFilter === 'all' ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
              onPress={() => {
                haptic.tap();
                setProjectFilter('all');
                setPickingProject(false);
              }} />
            <Row
              icon="inbox" label="미분류"
              trailing={projectFilter === 'inbox' ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
              onPress={() => {
                haptic.tap();
                setProjectFilter('inbox');
                setPickingProject(false);
              }} />
            {orderedProjects.map((project) => {
              const meta = projectMeta[project.id];
              const iconColor = listColor(meta?.color, isDark) ?? colors.textMuted;
              return (
                <Row
                  key={project.id}
                  leading={<Icon name={meta?.icon ?? 'hash'} size={20} color={iconColor} />}
                  label={project.name}
                  trailing={projectFilter === project.id ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                  onPress={() => {
                    haptic.tap();
                    setProjectFilter(project.id);
                    setPickingProject(false);
                  }} />
              );
            })}
          </PlainScroll>
        ) : null}
      </Sheet>

      <CompletedInspectSheet
        entry={inspecting} onClose={closeInspect}
        onReopen={completed.reopen} onDelete={handleDeleteOne} />

      <ConfirmSheet
        visible={confirmDeleteSelected}
        title={selectedEntries.length === 1 ? '완료 기록 삭제' : `완료 기록 ${selectedEntries.length}개 삭제`}
        message="선택한 완료 기록을 삭제합니다."
        onConfirm={deleteSelectedEntries}
        onClose={() => setConfirmDeleteSelected(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  cards: { gap: CARD_GAP, paddingTop: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingRight: space.xs },
  headerTextBtn: { paddingVertical: 6, paddingHorizontal: 4 },
  searchField: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, paddingLeft: space.md, paddingRight: space.xs },
  selectBar: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth,
  },
  selectActionBtn: { flex: 1, minHeight: 42, paddingHorizontal: space.md },
});
