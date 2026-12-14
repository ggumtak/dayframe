import { useFocusEffect } from 'expo-router';
import { type RefObject, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  AppState, BackHandler, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View,
} from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Card, Chip, Divider, Icon, IconButton, Loading, Row, Sheet, Txt } from '@/components/ui';
import type { PlainDate } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { CARD_GAP, CARD_INSET, radius, space, useTheme } from '@/theme';

import { DiaryCalendarSheet, DiarySearchSheet } from './DiarySheets';
import { formatDiaryDateStamp, formatDiaryStreamDate, parsePlainDate } from './model';
import { type RewriteEntry, savedRewrites } from './rewrite';
import { RewriteEditor, type RewriteEditorActions } from './RewriteEditor';
import { chooseRewrite, removeRewrite, rewrites } from './rewriteStore';
import { RewriteWeek } from './RewriteWeek';

export type RewriteDiaryActions = {
  flush: () => void;
  openMenu: () => void;
  openCalendar: () => void;
  scrollTo: () => void;
};

type Panel = 'menu' | 'calendar' | 'search' | 'archive' | 'original' | 'versions' | 'delete';

/** Mounted for one date only. A reveal is local to this visit, never a property of the stored day. */
export function RewriteDiaryView({ today, date, onSelectDate, actionsRef }: {
  today: PlainDate;
  date: string;
  onSelectDate: (iso: string) => void;
  actionsRef: RefObject<RewriteDiaryActions | null>;
}) {
  const { colors } = useTheme();
  const map = rewrites.useValue();
  const loaded = rewrites.useHydrated();
  const entry = map[date];
  const day = parsePlainDate(date) ?? today;
  const isToday = date === today.toString();
  const scroll = useRef<ScrollViewInstance>(null);
  const editor = useRef<RewriteEditorActions>(null);
  const [sheet, setSheet] = useState<{ name: Panel; target?: RewriteEntry } | null>(null);
  // A reveal or destructive choice belongs to the exact entry the owner opened.
  // A replacement received from sync must not appear in that same open sheet.
  if (sheet?.target && sheet.target !== entry) setSheet(null);
  const panel = sheet?.name;
  const [editing, setEditing] = useState(false);
  const [autoFocus, setAutoFocus] = useState(false);
  const calendar = useMemo(() => {
    if (panel !== 'calendar') return undefined;
    const dots = new Set<string>();
    const marks = new Map<string, 'partial'>();
    for (const item of Object.values(map)) {
      if (item.rewrite) dots.add(item.date);
      else marks.set(item.date, 'partial');
    }
    return { dots, marks };
  }, [map, panel]);

  const close = () => setSheet(null);
  const flush = useCallback(() => editor.current?.flush(), []);
  const open = useCallback((name: Panel) => {
    flush();
    Keyboard.dismiss();
    if (name === 'original' || name === 'delete' || name === 'versions') {
      const target = rewrites.get()[date];
      setSheet(target ? { name, target } : null);
    } else setSheet({ name });
  }, [date, flush]);

  const select = useCallback((iso: string) => {
    flush();
    Keyboard.dismiss();
    setSheet(null);
    setEditing(false);
    setAutoFocus(false);
    scroll.current?.scrollTo({ y: 0, animated: false });
    onSelectDate(iso);
  }, [flush, onSelectDate]);

  useImperativeHandle(actionsRef, () => ({
    flush, openMenu: () => open('menu'), openCalendar: () => open('calendar'), scrollTo: () => select(today.toString()),
  }), [flush, open, select, today]);

  useFocusEffect(useCallback(() => {
    const hide = () => {
      flush();
      setSheet(current => current?.name === 'original' ? null : current);
    };
    const state = AppState.addEventListener('change', next => { if (next !== 'active') hide(); });
    return () => {
      hide();
      state.remove();
    };
  }, [flush]));

  const closeEdit = useCallback(() => {
    flush();
    Keyboard.dismiss();
    setEditing(false);
    setAutoFocus(false);
  }, [flush]);
  useFocusEffect(useCallback(() => {
    if (!editing) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { closeEdit(); return true; });
    return () => back.remove();
  }, [editing, closeEdit]));

  const search = useCallback((query: string) => savedRewrites(map, query), [map]);
  const reveal = () => open('original');
  const showSaved = !!entry?.rewrite && !editing;

  function finish(action: 'cover' | 'save') {
    setAutoFocus(action === 'cover');
    setEditing(false);
    scroll.current?.scrollTo({ y: 0, animated: false });
    if (action === 'save') showToast(editing ? '수정했어요.' : '한 줄 남겼어요.');
  }

  function remove() {
    editor.current?.discard();
    setEditing(false);
    setAutoFocus(false);
    removeRewrite(date);
    haptic.medium();
    showToast('우정잉 일기를 삭제했어요.');
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.grow}>
      <ScrollView ref={scroll} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.page}>
        <View style={styles.row}>
          <View style={styles.date}>
            <IconButton name="chevron-left" label="전날" color={colors.textMuted} size={18}
              onPress={() => select(day.subtract({ days: 1 }).toString())} />
            <Pressable accessibilityRole="button" accessibilityLabel={formatDiaryDateStamp(day) + ' 날짜 선택'}
              onPress={() => open('calendar')} style={({ pressed }) => [styles.stamp, pressed && { opacity: 0.65 }]}>
              <Txt variant="smallStrong" tone={isToday ? 'muted' : 'accent'} tabular style={styles.shrink}>
                {formatDiaryStreamDate(day, today)}
              </Txt>
              <Icon name="chevron-down" size={14} color={colors.textMuted} />
            </Pressable>
            {!isToday ? <IconButton name="chevron-right" label="다음 날" color={colors.textMuted} size={18}
              onPress={() => select(day.add({ days: 1 }).toString())} /> : null}
          </View>
          <View style={styles.tools}>
            {!isToday ? <Chip label="오늘" onPress={() => select(today.toString())} /> : null}
            <IconButton name="search" label="우정잉 일기 검색" size={18} color={colors.textMuted} onPress={() => open('search')} />
          </View>
        </View>

        {!loaded ? <Loading /> : (
          <>
            <Card style={styles.card}>
              {showSaved ? (
                <>
                  <View style={styles.row}>
                    <View style={styles.title}>
                      <Icon name="check-circle" size={17} color={colors.accentText} />
                      <Txt variant="section">다시 쓴 하루</Txt>
                    </View>
                    <Chip icon="edit-2" label={entry.draft ? '이어서 수정' : '수정'}
                      onPress={() => { setAutoFocus(true); setEditing(true); }} />
                  </View>
                  <Txt style={styles.line}>{entry.rewrite}</Txt>
                  <View style={styles.coverRow}>
                    <View style={[styles.bar, { backgroundColor: colors.redaction, borderColor: colors.control }]} />
                    <Chip label="원문 보기" icon="eye" onPress={reveal} />
                  </View>
                </>
              ) : (
                <RewriteEditor key={entry?.original ? 'covered' : 'raw'} date={date} entry={entry}
                  actions={editor} autoFocus={autoFocus} onReveal={reveal} onCloseEdit={closeEdit} onFinish={finish} />
              )}
              {entry?.otherVersions?.length ? (
                <Button label={`다른 기록 · ${entry.otherVersions.length}개`} kind="ghost" onPress={() => open('versions')} />
              ) : null}
            </Card>
            <RewriteWeek map={map} today={today} selected={date} onSelect={select} onArchive={() => open('archive')} />
          </>
        )}
      </ScrollView>

      <Sheet visible={panel === 'menu'} onClose={close} title="우정잉 일기">
        <ScrollView style={styles.shrink}>
          <Row icon="calendar" label="날짜 선택" onPress={() => open('calendar')} />
          <Row icon="search" label="우정잉 일기 검색" onPress={() => open('search')} />
          {!isToday ? <Row icon="sun" label="오늘로 이동" onPress={() => select(today.toString())} /> : null}
          {entry ? (
            <>
              <Divider />
              <Row icon="trash-2" label="이 날짜 기록 삭제" tone="danger" onPress={() => open('delete')} />
            </>
          ) : null}
        </ScrollView>
      </Sheet>
      <DiaryCalendarSheet visible={panel === 'calendar'} onClose={close}
        today={today} selected={day} dots={calendar?.dots} marks={calendar?.marks} dotLabel="우정잉 일기 완료"
        onSelect={d => select(d.toString())} onToday={isToday ? undefined : () => select(today.toString())} />
      <DiarySearchSheet visible={panel === 'archive' || panel === 'search'} autoFocus={panel === 'search'}
        kind="우정잉 일기" today={today} search={search} onSelect={select} onClose={close} />

      {/* Sheet keeps its last children while exiting. Unmount the whole reveal immediately instead. */}
      {panel === 'original' && entry?.original ? (
        <Sheet visible onClose={close} title="원문">
          <ScrollView style={styles.shrink}>
            <Txt style={styles.line}>{entry.original}</Txt>
          </ScrollView>
          <Button kind="secondary" label="다시 가리기" onPress={close} style={{ marginTop: space.md }} />
        </Sheet>
      ) : null}
      <Sheet visible={panel === 'versions'} onClose={close} title="이 날짜의 다른 기록">
        <ScrollView style={styles.shrink}>
          {entry?.otherVersions?.map((version, index) => (
            <View key={index} style={styles.card}>
              {index ? <Divider /> : null}
              <Txt>{version.rewrite || (version.original ? '다시 쓰는 중' : '덮기 전 초안')}</Txt>
              <Button label={version.rewrite ? '이 글로 바꾸기' : '이 초안 이어 쓰기'} kind="secondary"
                onPress={() => { closeEdit(); close(); chooseRewrite(date, index); }} />
            </View>
          ))}
        </ScrollView>
      </Sheet>
      <ConfirmSheet visible={panel === 'delete'} onClose={close} onConfirm={remove}
        title={`${day.year === today.year ? '' : day.year + '년 '}${day.month}월 ${day.day}일 우정잉 일기를 삭제할까요?`}
        message={entry?.otherVersions?.length ? '이날의 원문과 다른 기록까지 모두 삭제돼요.'
          : entry?.original ? '원문과 다시 쓴 글이 모두 삭제돼요.' : '삭제한 초안은 되돌릴 수 없어요.'} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  page: { paddingHorizontal: CARD_INSET, gap: CARD_GAP, paddingBottom: space.xl },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.xs },
  date: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%' },
  stamp: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44, flexShrink: 1 },
  tools: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto', gap: space.xs },
  card: { gap: space.md },
  title: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  line: { lineHeight: 28, paddingVertical: space.sm },
  coverRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  bar: { flex: 1, height: 18, borderRadius: radius.sm / 2, borderWidth: 1 },
});
