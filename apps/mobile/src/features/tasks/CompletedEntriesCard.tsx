import { useFocusEffect } from 'expo-router';
import { memo, type ReactNode, useCallback, useMemo, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';

import { SectionCard, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import { CompletedInspectSheet } from './CompletedInspectSheet';
import { type CompletedEntry, CompletedTaskRow, useCompletedEntryActions } from './CompletedTaskRow';

/**
 * A card of finished tasks on a list screen (목록's 완료, 검색's 완료한 일), with the same rows and gestures as 오늘's
 * 완료 (DoneToday): tap shows the record, the check or a left-to-right swipe reopens (with undo), right-to-left reveals
 * [삭제] (with undo), and a long press, or 선택, selects (Android back and leaving the screen end it).
 */
export const CompletedEntriesCard = memo(function CompletedEntriesCard({ entries, header, headerRight, open = true, metaOf, onInspect }: {
  entries: readonly CompletedEntry[];
  /** The left part of the card's header line: a title, or a fold toggle. */
  header: ReactNode;
  /** Shown on the right of the header line when not selecting (a period picker). */
  headerRight?: ReactNode;
  /** False folds the rows away (the header stays). */
  open?: boolean;
  /** The faint second line of a row. */
  metaOf?: (entry: CompletedEntry) => string | undefined;
  /** Called when a record is opened (검색 keeps its query as a recent search). */
  onInspect?: (entry: CompletedEntry) => void;
}) {
  const { colors } = useTheme();
  const completed = useCompletedEntryActions();
  const [selectedKeys, setSelectedKeys] = useState<Set<string> | null>(null);
  const [inspecting, setInspecting] = useState<CompletedEntry | null>(null);
  const selecting = open && selectedKeys !== null;

  useFocusEffect(useCallback(() => {
    if (!selecting) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedKeys(null);
      return true;
    });
    return () => back.remove();
  }, [selecting]));
  useFocusEffect(useCallback(() => () => setSelectedKeys(null), []));

  const toggleSelect = useCallback((entry: CompletedEntry) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(entry.key)) next.delete(entry.key);
      else next.add(entry.key);
      return next;
    });
  }, []);
  const handleStartSelect = useCallback((start: CompletedEntry) => {
    setSelectedKeys(new Set([start.key]));
  }, []);
  const handleDeleteOne = useCallback((target: CompletedEntry) => {
    completed.remove([target]);
  }, [completed]);
  const closeInspect = useCallback(() => setInspecting(null), []);
  const inspect = useCallback((entry: CompletedEntry) => {
    onInspect?.(entry);
    setInspecting(entry);
  }, [onInspect]);

  const selectedEntries = useMemo(
    () => (selecting ? entries.filter((entry) => selectedKeys.has(entry.key)) : []),
    [entries, selectedKeys, selecting],
  );
  const reopenableSelected = useMemo(
    () => selectedEntries.filter((entry) => !entry.isRecurring),
    [selectedEntries],
  );

  if (!entries.length) return null;

  const allSelected = selecting && selectedEntries.length === entries.length;

  const headerLine = (
    <View style={styles.headerRow}>
      {selecting ? (
        <>
          <View style={[styles.headerLead, styles.selectedCount]}>
            <Txt variant="smallStrong" tone="muted" tabular numberOfLines={1}>{selectedEntries.length}개</Txt>
          </View>
          <View style={styles.selectActions}>
            <Pressable
              accessibilityRole="button" accessibilityLabel={allSelected ? '전체 해제' : '전체 선택'} hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedKeys(allSelected ? new Set() : new Set(entries.map((entry) => entry.key)));
              }}
              style={({ pressed }) => [styles.textBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="caption" tone="muted" style={styles.strong}>{allSelected ? '해제' : '전체'}</Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button" accessibilityLabel={`선택한 완료 기록 ${reopenableSelected.length}개 다시 열기`}
              disabled={reopenableSelected.length === 0} hitSlop={8}
              onPress={() => {
                const targets = [...reopenableSelected];
                setSelectedKeys(null);
                completed.reopenMany(targets);
              }}
              style={({ pressed }) => [
                styles.actionPill,
                { backgroundColor: colors.surfaceMuted, opacity: reopenableSelected.length === 0 ? 0.45 : pressed ? 0.7 : 1 },
              ]}>
              <Txt variant="caption" tone="default" style={styles.strong}>다시 열기</Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button" accessibilityLabel={`선택한 완료 기록 ${selectedEntries.length}개 삭제`}
              disabled={selectedEntries.length === 0} hitSlop={8}
              onPress={() => {
                const targets = [...selectedEntries];
                setSelectedKeys(null);
                completed.remove(targets);
              }}
              style={({ pressed }) => [
                styles.actionPill,
                { backgroundColor: colors.dangerSoft, opacity: selectedEntries.length === 0 ? 0.45 : pressed ? 0.7 : 1 },
              ]}>
              <Txt variant="caption" tone="danger" style={styles.strong}>삭제</Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button" accessibilityLabel="선택 끝내기" hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedKeys(null);
              }}
              style={({ pressed }) => [styles.textBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="caption" tone="muted" style={styles.strong}>닫기</Txt>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <View style={styles.headerLead}>{header}</View>
          <View style={styles.selectActions}>
            {headerRight}
            {open ? (
              <Pressable
                accessibilityRole="button" accessibilityLabel="완료 기록 여러 개 선택" hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  setSelectedKeys(new Set());
                }}
                style={({ pressed }) => [styles.textBtn, { opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="caption" tone="faint" style={styles.strong}>선택</Txt>
              </Pressable>
            ) : null}
          </View>
        </>
      )}
    </View>
  );

  return (
    <SectionCard header={headerLine} folded={!open}>
      {open ? entries.map((entry, index) => (
        <CompletedTaskRow
          key={entry.key} entry={entry} meta={metaOf?.(entry)} last={index === entries.length - 1}
          selecting={selecting} selected={selecting && selectedKeys.has(entry.key)}
          onPress={inspect}
          onToggleSelect={toggleSelect}
          onStartSelect={handleStartSelect}
          onReopen={completed.reopen}
          onDelete={handleDeleteOne} />
      )) : null}

      <CompletedInspectSheet
        entry={inspecting} onClose={closeInspect}
        onReopen={completed.reopen} onDelete={handleDeleteOne} />
    </SectionCard>
  );
});

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.lg, minHeight: 34 },
  headerLead: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  selectedCount: { paddingLeft: space.lg },
  selectActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 0 },
  textBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  strong: { fontWeight: '700' },
  actionPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
});
