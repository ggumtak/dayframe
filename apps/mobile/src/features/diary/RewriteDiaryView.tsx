import { router, useFocusEffect } from 'expo-router';
import { type RefObject, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  AppState, Keyboard, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View,
} from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Chip, Divider, Icon, IconButton, Loading, Row, Sheet, Txt } from '@/components/ui';
import { useAddShortcut } from '@/features/keyboard';
import { VoiceStrip } from '@/features/voice/VoiceInput';
import { useVoice, voice } from '@/features/voice/useVoice';
import { onBack } from '@/lib/back';
import type { PlainDate } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import { CARD_GAP, CARD_INSET, space, useTheme } from '@/theme';

import { DiaryCalendarSheet, DiarySearchSheet } from './DiarySheets';
import { formatDiaryDay, MAX_DIARY_CHARS, parsePlainDate } from './model';
import { type RewriteDay, rewriteEntries, type RewriteEntry, rewriteId, rewriteStatus, savedRewrites } from './rewrite';
import { useRewriteCover } from './RewriteCover';
import { RewriteEditor, type RewriteEditorActions } from './RewriteEditor';
import { RewriteHappiness } from './RewriteHappiness';
import { chooseRewrite, removeRewrite, rewrites } from './rewriteStore';
import { RewriteReminderRow, RewriteReminderSheet, RewriteWeek } from './RewriteWeek';

export type RewriteDiaryActions = {
  flush: () => void;
  prepareForSheet: () => void;
  openMenu: () => void;
  openCalendar: () => void;
  scrollTo: () => void;
};

type Panel = 'menu' | 'calendar' | 'search' | 'reminder' | 'archive' | 'versions' | 'entryMenu' | 'delete';

/** Mounted for one date only. A reveal is local to this visit, never a property of the stored day. */
export function RewriteDiaryView({ today, date, onSelectDate, actionsRef, jumpRef, entryId }: {
  today: PlainDate;
  date: string;
  onSelectDate: (iso: string) => void;
  actionsRef: RefObject<RewriteDiaryActions | null>;
  jumpRef: RefObject<{ date: string; id: string } | null>;
  /** The entry a search result opened. */
  entryId?: string;
}) {
  const { colors } = useTheme();
  const map = rewrites.useValue();
  const loaded = rewrites.useHydrated();
  const record = map[date];
  const entries = useMemo(() => rewriteEntries(record), [record]);
  const { hide, cover, row, endSweep, open: revealed, covering } = useRewriteCover(entries);
  const happiness = useRef<{ flush: () => void }>(null);
  const line = record?.happiness?.text ?? '';
  const saved = entries.filter(item => item.rewrite);
  const drafts = entries.filter(item => !item.rewrite);
  const day = parsePlainDate(date) ?? today;
  const isToday = date === today.toString();
  const scroll = useRef<ScrollViewInstance>(null);
  const editor = useRef<RewriteEditorActions>(null);
  const positions = useRef(new Map<string, number>());
  const linked = useRef(entryId);
  const [sheet, setSheet] = useState<{ name: Panel; target?: RewriteDay; id?: string } | null>(null);
  // A destructive choice belongs to the exact entry the owner opened.
  // A replacement received from sync must not appear in that same open sheet.
  if (sheet?.target && sheet.target !== record) setSheet(null);
  const panel = sheet?.name;
  const entry = entries.find(item => rewriteId(item) === sheet?.id);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const activeEdit = saved.find(item => rewriteId(item) === editing);
  const draft = drafts.find(item => rewriteId(item) === editing) ?? drafts[0];
  const [autoFocus, setAutoFocus] = useState(false);
  const calendar = useMemo(() => {
    if (panel !== 'calendar') return undefined;
    const dots = new Set<string>();
    const marks = new Map<string, 'partial'>();
    for (const item of Object.values(map)) {
      const status = rewriteStatus(item);
      if (status === 'done') dots.add(item.date);
      if (status === 'draft') marks.set(item.date, 'partial');
    }
    return { dots, marks };
  }, [map, panel]);

  const close = () => setSheet(null);
  const flush = useCallback(() => {
    editor.current?.flush();
    happiness.current?.flush();
  }, []);
  const prepareForSheet = useCallback(() => {
    flush();
    hide();
    Keyboard.dismiss();
  }, [flush, hide]);
  const open = useCallback((name: Panel, id?: string) => {
    prepareForSheet();
    if (id || name === 'delete') {
      const target = rewrites.get()[date];
      setSheet(target ? { name, target, id } : null);
    } else setSheet({ name });
  }, [date, prepareForSheet]);

  const select = useCallback((iso: string, id?: string) => {
    flush();
    hide();
    Keyboard.dismiss();
    setSheet(null);
    setEditing(null);
    setAdding(false);
    setAutoFocus(false);
    // The next date mounts a fresh scroll view. Carry only the selected id across that boundary.
    jumpRef.current = id && iso !== date ? { date: iso, id } : null;
    const y = id && iso === date ? positions.current.get(id) : 0;
    scroll.current?.scrollTo({ y: y ?? 0, animated: false });
    onSelectDate(iso);
  }, [date, flush, hide, jumpRef, onSelectDate]);

  useImperativeHandle(actionsRef, () => ({
    flush, prepareForSheet, openMenu: () => open('menu'), openCalendar: () => open('calendar'), scrollTo: () => select(today.toString()),
  }), [flush, prepareForSheet, open, select, today]);

  useFocusEffect(useCallback(() => {
    const leave = () => {
      hide();
      flush();
    };
    const state = AppState.addEventListener('change', next => { if (next !== 'active') leave(); });
    return () => {
      leave();
      state.remove();
    };
  }, [flush, hide]));

  const closeEdit = useCallback(() => {
    flush();
    hide();
    Keyboard.dismiss();
    setEditing(null);
    setAdding(false);
    setAutoFocus(false);
  }, [flush, hide]);
  useFocusEffect(useCallback(() => {
    if (!revealed && !editing && !adding) return;
    return onBack(() => {
      if (revealed) hide();
      else closeEdit();
      return true;
    });
  }, [revealed, editing, adding, hide, closeEdit]));

  const written = activeEdit ?? draft;
  const speech = useVoice(() => editor.current?.input() ?? null, {
    of: !written && !adding && saved.length ? undefined : written?.original ? rewriteId(written) : 'raw',
    max: MAX_DIARY_CHARS,
  });

  const search = useCallback((query: string) => savedRewrites(map, query), [map]);
  function begin(item?: RewriteEntry) {
    flush();
    hide();
    setEditing(item ? rewriteId(item) : null);
    setAdding(!item);
    setAutoFocus(true);
  }

  const another = loaded && saved.length && !activeEdit && !draft && !adding ? () => begin() : undefined;
  useAddShortcut(another);

  function finish(action: 'cover' | 'save', coveredEntry?: RewriteEntry) {
    setAutoFocus(action === 'cover');
    if (coveredEntry) cover(coveredEntry);
    if (action === 'save') {
      hide();
      setEditing(null);
      setAdding(false);
      sayDone(activeEdit ? '수정했어요.' : '한 줄 남겼어요.');
    }
  }

  function remove() {
    if (!sheet?.target || rewrites.get()[date] !== sheet.target) return;
    if (!sheet.id || sheet.id === editing || entry === draft) {
      voice?.drop(speech);
      editor.current?.discard();
      setEditing(null);
      setAdding(false);
      setAutoFocus(false);
    }
    removeRewrite(date, sheet.id);
    haptic.medium();
    sayDone('우정잉 일기를 삭제했어요.');
  }

  function versions(item?: RewriteEntry) {
    return item?.otherVersions?.length ? (
      <Button label={`다른 기록 · ${item.otherVersions.length}개`} kind="ghost"
        onPress={() => open('versions', rewriteId(item))} />
    ) : null;
  }

  function edit(item?: RewriteEntry) {
    return (
      <RewriteEditor key={item?.original ? 'covered-' + rewriteId(item) : 'raw'} date={date} entry={item}
        actions={editor} speech={speech} autoFocus={autoFocus} originalRow={item?.original ? row(item) : null}
        outgoingDraft={item && covering?.id === rewriteId(item) ? covering.original : undefined} endSweep={endSweep}
        onMenu={item && !item.rewrite ? () => open('entryMenu', rewriteId(item)) : undefined}
        onCloseEdit={closeEdit} onFinish={finish} />
    );
  }

  const dateLabel = formatDiaryDay(day, today, false);
  const only = entry ?? (entries.length === 1 ? entries[0] : undefined);
  const scope = only ? [only] : entries;
  const deleteMessage = !entry && line ? entries.length ? '이 날짜의 모든 글과 행복 기준이 삭제돼요.' : '삭제한 행복 기준은 되돌릴 수 없어요.'
    : scope.some(item => item.otherVersions?.length) ? '다른 기록까지 함께 삭제돼요.'
    : only && !only.original ? '삭제한 초안은 되돌릴 수 없어요.'
    : only && !only.rewrite ? '원래 글과 작성 중인 글이 모두 삭제돼요.'
    : scope.some(item => !item.rewrite || item.draft) ? '원래 글과 다시 쓴 글, 초안까지 삭제돼요.'
    : '원래 글과 다시 쓴 글이 모두 삭제돼요.';

  return (
    <ScreenKeyboardAvoid style={styles.grow}>
      <ScrollView ref={scroll} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
        onTouchStart={endSweep} onPointerDown={endSweep}
        contentContainerStyle={styles.page}>
        <View style={styles.dateRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={formatDiaryDay(day, today) + ' 날짜 선택'}
            onPress={() => open('calendar')} style={({ pressed }) => [styles.stamp, pressed && { opacity: 0.65 }]}>
            <Txt variant="bodyStrong" tabular style={styles.shrink}>{formatDiaryDay(day, today)}</Txt>
            <Icon name="chevron-down" size={16} color={colors.textMuted} />
          </Pressable>
          {!isToday ? (
            <Pressable accessibilityRole="button" accessibilityLabel="오늘" onPress={() => select(today.toString())}
              style={({ pressed }) => [styles.stamp, pressed && { opacity: 0.65 }]}>
              <Txt variant="smallStrong" tone="accent">오늘</Txt>
            </Pressable>
          ) : null}
          <View style={styles.steps}>
            <IconButton name="chevron-left" label="전날" color={colors.textMuted} style={styles.step}
              onPress={() => select(day.subtract({ days: 1 }).toString())} />
            {!isToday ? <IconButton name="chevron-right" label="다음 날" color={colors.textMuted} style={styles.step}
              onPress={() => select(day.add({ days: 1 }).toString())} /> : null}
          </View>
        </View>

        {!loaded ? <Loading /> : (
          <>
            {saved.map((item, index) => {
              const id = rewriteId(item);
              const number = `${index + 1}번째 글`;
              const modify = item.draft ? '이어서 수정' : '수정';
              return (
                <View key={id} onLayout={({ nativeEvent: { layout } }) => {
                  positions.current.set(id, layout.y);
                  if (linked.current === id || (jumpRef.current?.date === date && jumpRef.current.id === id)) {
                    linked.current = undefined;
                    jumpRef.current = null;
                    scroll.current?.scrollTo({ y: layout.y, animated: false });
                  }
                }}>
                  <Card style={styles.card}>
                    {item === activeEdit ? edit(item) : (
                      <>
                        <View style={styles.row}>
                          <View style={styles.title}>
                            <Icon name="check-circle" size={17} color={colors.accentText} />
                            <Txt variant="section">{saved.length > 1 ? `다시 쓴 글 · ${index + 1}` : '다시 쓴 글'}</Txt>
                          </View>
                          <View style={styles.tools}>
                            <Chip icon="edit-2" label={modify} onPress={() => begin(item)}
                              accessibilityLabel={saved.length > 1 ? number + ' ' + modify : modify} />
                            <IconButton name="more-horizontal" label={number + ' 더 보기'} size={18}
                              color={colors.textMuted} onPress={() => open('entryMenu', id)} />
                          </View>
                        </View>
                        <Txt style={styles.line}>{item.rewrite}</Txt>
                        {row(item, entries.length > 1 ? number : undefined)}
                      </>
                    )}
                    {versions(item)}
                  </Card>
                </View>
              );
            })}
            {!activeEdit && (draft || adding || !saved.length) ? (
              <View onLayout={event => {
                if (autoFocus && saved.length) scroll.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: false });
              }}>
                <Card style={styles.card}>
                  {drafts.length > 1 ? (
                    <View style={styles.row}>
                      {drafts.map((item, index) => (
                        <Chip key={rewriteId(item)} selected={item === draft} label={`초안 ${index + 1}`}
                          onPress={() => { if (item !== draft) begin(item); }} />
                      ))}
                    </View>
                  ) : null}
                  {edit(draft)}
                  {versions(draft)}
                </Card>
              </View>
            ) : !activeEdit ? (
              <Button kind="secondary" icon="plus" label="하나 더 쓰기" onPress={another} />
            ) : null}
            <RewriteHappiness date={date} stored={line} actions={happiness} endSweep={endSweep} />
            <RewriteWeek map={map} today={today} selected={date} onSelect={select} onArchive={() => open('archive')} />
          </>
        )}
      </ScrollView>
      <VoiceStrip target={speech} stop style={styles.voiceStrip} />

      <Sheet visible={panel === 'menu'} onClose={close} title="우정잉 일기">
        <ScrollView style={styles.shrink}>
          <Row icon="search" label="우정잉 일기 검색" onPress={() => open('search')} />
          <RewriteReminderRow onPress={() => open('reminder')} />
          <Row icon="settings" label="설정" onPress={() => { close(); router.push('/settings'); }} />
          {entries.length || line ? (
            <>
              <Divider />
              <Row icon="trash-2" label="이 날짜 기록 삭제" tone="danger" onPress={() => open('delete')} />
            </>
          ) : null}
        </ScrollView>
      </Sheet>
      <RewriteReminderSheet visible={panel === 'reminder'} onClose={close} />
      <Sheet visible={panel === 'entryMenu'} onClose={close} title={entry?.rewrite ? '다시 쓴 글' : '작성 중인 글'}>
        <Row icon="trash-2" label="이 글 삭제" tone="danger" onPress={() => open('delete', sheet?.id)} />
      </Sheet>
      <DiaryCalendarSheet visible={panel === 'calendar'} onClose={close}
        today={today} selected={day} dots={calendar?.dots} marks={calendar?.marks} dotLabel="우정잉 일기 완료"
        onSelect={d => select(d.toString())} onToday={isToday ? undefined : () => select(today.toString())} />
      <DiarySearchSheet visible={panel === 'archive' || panel === 'search'} autoFocus={panel === 'search'}
        archiveLine={panel === 'archive' ? iso => map[iso]?.happiness?.text : undefined}
        kind="우정잉 일기" today={today} search={search} onSelect={select} onClose={close} />

      <Sheet visible={panel === 'versions'} onClose={close} title="이 글의 다른 기록">
        <ScrollView style={styles.shrink}>
          {entry?.otherVersions?.map((version, index) => (
            <View key={index} style={styles.card}>
              {index ? <Divider /> : null}
              <Txt>{version.rewrite || (version.original ? '다시 쓰는 중' : '가리기 전 초안')}</Txt>
              <Button label={version.rewrite ? '이 글로 바꾸기' : '이 초안 이어 쓰기'} kind="secondary"
                onPress={() => { closeEdit(); close(); chooseRewrite(date, rewriteId(entry), index); }} />
            </View>
          ))}
        </ScrollView>
      </Sheet>
      <ConfirmSheet visible={panel === 'delete'} onClose={close} onConfirm={remove}
        title={entry ? '이 글을 삭제할까요?' : !entries.length ? `${dateLabel} 행복 기준을 삭제할까요?`
          : `${dateLabel} 기록 ${entries.length}개를 모두 삭제할까요?`}
        message={deleteMessage} />
    </ScreenKeyboardAvoid>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  page: { paddingHorizontal: CARD_INSET, gap: CARD_GAP, paddingBottom: space.xl },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.xs },
  // At the same place as the date of 관찰일기, so that nothing jumps between the two.
  dateRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: space.md, paddingTop: space.xs, paddingHorizontal: space.lg - CARD_INSET },
  stamp: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, minWidth: 44, flexShrink: 1 },
  steps: { flexDirection: 'row', marginLeft: 'auto', marginRight: -space.md },
  step: { width: 44, height: 44 },
  tools: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto', gap: space.xs },
  card: { gap: space.md },
  title: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  line: { lineHeight: 28, paddingVertical: space.sm },
  voiceStrip: { marginHorizontal: CARD_INSET, marginVertical: space.xs },
});
