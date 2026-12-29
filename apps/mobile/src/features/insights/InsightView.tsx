import * as Clipboard from 'expo-clipboard';
import { memo, type Ref, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Chip, Icon, IconButton, type IconName, Row, SectionCard, Segmented, SelectBox, Sheet, Txt } from '@/components/ui';
import { useBoxDraft } from '@/features/diary/boxDrafts';
import { dropEditDrafts, useEditDraft } from '@/features/diary/editDrafts';
import { EDIT_RESUMED, insightDraftKeys } from '@/features/diary/editDraftsModel';
import { formatDiaryDay } from '@/features/diary/model';
import { useWritingInput } from '@/features/diary/useWritingInput';
import { KEY_PRIORITY, matchesCombo, useAddShortcut, useKeyHandler, useSubmitShortcut } from '@/features/keyboard';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { toggleSelectAll, toggleSelected } from '@/features/tasks/batchUndo';
import { recordDay } from '@/features/records/find';
import { showCopied } from '@/lib/copiedToast';
import { deviceTimeZone, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import { showToast } from '@/lib/toast';
import { elevation, fontFamily, radius, space, type, useTheme } from '@/theme';

import * as copy from './copy';
import { ExtraFields, type ExtraFieldsHandle, useExtrasOpen } from './ExtraFields';
import {
  activeResolution, type Insight, INSIGHT_KIND_LABEL, type InsightKind, isVideoLink, searchInsights, shouldShowInsightSearch, sortInsights,
} from './model';
import { insights, keepInsight, removeInsight, removeInsights, resolutionSelection, restoreInsight, restoreInsights, saveInsightText, setResolution, updateInsights } from './store';
import { overLength, TooLong } from './TooLong';
import { useSaving } from './useSaving';
import { WrittenLines } from './WrittenLines';

const KINDS: InsightKind[] = ['insight', 'resolve'];

function dateLabel(iso: string): string {
  const zone = deviceTimeZone(), day = recordDay(Date.parse(iso), zone);
  return day ? formatDiaryDay(day, Temporal.Now.plainDateISO(zone)) : '';
}

function BatchButton({ icon, label, accessibilityLabel, color, disabled, onPress }: {
  icon: IconName; label: string; accessibilityLabel?: string; color?: string; disabled?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.batchBtn, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={18} color={color ?? colors.textMuted} />
      <Txt variant="caption" numberOfLines={1} style={{ color: color ?? colors.text }}>{label}</Txt>
    </Pressable>
  );
}

const MARKER_FAILED = '다짐이 바뀌어 표시를 바꾸지 못했어요.';
/** Only one 다짐 stands on 할 일 at a time. Taking it off keeps the 다짐. */
const TODAY_LABEL = { off: '할 일에 표시', on: '할 일에서 숨기기' };

/** Drawn again only when it changes itself: the list can hold years of entries. */
const InsightRow = memo(function InsightRow({
  item, active, isLast, selectable, selected, onPress, onToday,
}: {
  item: Insight; active: boolean; isLast: boolean; selectable?: boolean; selected?: boolean;
  onPress: (item: Insight) => void; onToday: (item: Insight) => void;
}) {
  const { colors } = useTheme();
  const label = active ? '하루의 다짐' : INSIGHT_KIND_LABEL[item.kind];
  const today = item.kind === 'resolve' && !selectable;
  return (
    <View style={{ borderBottomColor: colors.border, borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth }}>
    <Pressable
      accessibilityRole={selectable ? 'checkbox' : 'button'}
      accessibilityState={selectable ? { checked: !!selected } : undefined}
      accessibilityLabel={`${label}: ${item.text}`}
      onPress={() => onPress(item)}
      style={({ pressed }) => [styles.item, selectable && styles.itemSelectable, today && { paddingBottom: space.sm }, {
        backgroundColor: selectable && selected
          ? colors.accentSoft
          : pressed
            ? colors.surfaceMuted
            : 'transparent',
      }]}>
      {selectable ? <SelectBox selected={!!selected} size={22} /> : null}
      <View style={[styles.itemBody, selectable && styles.itemBodySelectable]}>
        <View style={styles.itemHead}>
          {item.pinned ? <Icon name="bookmark" size={13} color={colors.accentText} /> : null}
          <Txt variant="caption" tone={item.kind === 'resolve' ? 'accent' : 'muted'} style={{ fontWeight: '700' }}>
            {label}
          </Txt>
          <Txt variant="caption" tone="faint" tabular>{dateLabel(item.createdAt)}</Txt>
          {selectable ? null : <>
            <View style={{ flex: 1 }} />
            <Icon name="chevron-right" size={16} color={colors.textFaint} />
          </>}
        </View>
        <Txt variant="body" numberOfLines={4}>{item.text}</Txt>
      </View>
    </Pressable>
    {today ? (
      <Chip icon="sun" label={TODAY_LABEL[active ? 'on' : 'off']} accessibilityLabel={`${TODAY_LABEL[active ? 'on' : 'off']}: ${item.text}`}
        selected={active} onPress={() => onToday(item)} style={styles.today} />
    ) : null}
    </View>
  );
});

/**
 * 기록 > 노트함 > 깨달음: a quick box for a realisation or a resolution worth keeping for years, and the list of them,
 * pinned ones grouped at the top. Tap an entry to view full text, edit, pin, copy or delete it.
 */
export function InsightView({
  scrollRef,
  selecting = false,
  onExitSelecting,
  openId,
}: {
  scrollRef: RefObject<ScrollViewInstance | null>;
  selecting?: boolean;
  onExitSelecting?: () => void;
  /** Open from the start: the entry a search result led to. */
  openId?: string;
}) {
  const { colors } = useTheme();
  const { setFabHidden } = useQuickAdd();
  const all = insights.useValue();
  const selection = resolutionSelection.useValue();
  const active = activeResolution(all, selection);
  const putOnToday = useCallback((item: Insight) => {
    if (!setResolution(active === item ? null : item.id, selection)) showToast(MARKER_FAILED, { tone: 'error' });
  }, [active, selection]);
  const [kind, setKind] = useState<InsightKind>('insight');
  const draftRef = useRef('');
  const composerInput = useRef<TextInputInstance>(null);
  const [written, setWritten] = useState(false);
  const [long, setLong] = useState(0);
  const { saving, run } = useSaving();
  const canSave = written && !long && !saving;
  const composer = useWritingInput('');
  const extras = useRef<ExtraFieldsHandle>(null);
  const [extrasOpen, setExtrasOpen] = useExtrasOpen('box');
  const { keep: keepDraft, typed: typedDraft } = useBoxDraft(() => ({ insight: '', resolve: '', [kind]: draftRef.current }), (drafts) => {
    const text = drafts.insight ?? drafts.resolve;
    if (!text || draftRef.current) return;
    draftRef.current = text;
    composer.replaceText(text);
    setKind(drafts.insight ? 'insight' : 'resolve');
    setWritten(true);
    setLong(overLength(text));
  });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<InsightKind | null>(null);
  const [open, setOpen] = useState<Insight | null>(() => all.find(item => item.id === openId) ?? null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [kindSheetOpen, setKindSheetOpen] = useState(false);

  const [prevSelecting, setPrevSelecting] = useState(selecting);
  if (prevSelecting !== selecting) {
    setPrevSelecting(selecting);
    if (!selecting) {
      setSelectedIds(new Set());
      setKindSheetOpen(false);
    } else if (open) {
      setOpen(null);
    }
  }

  useEffect(() => {
    if (!selecting) return undefined;
    setFabHidden(true);
    return () => setFabHidden(false);
  }, [selecting, setFabHidden]);

  const shown = useMemo(
    () => sortInsights(searchInsights(all, query)).filter((item) => !filter || item.kind === filter),
    [all, query, filter],
  );
  const pinned = useMemo(() => shown.filter((item) => item.pinned), [shown]);
  const regular = useMemo(() => shown.filter((item) => !item.pinned), [shown]);
  const showSearch = shouldShowInsightSearch(all.length, query);

  const selectedItems = useMemo(
    () => (selecting ? sortInsights(all).filter((item) => selectedIds.has(item.id)) : []),
    [selecting, all, selectedIds],
  );
  const count = selectedItems.length;
  const allSelected = shown.length > 0 && shown.every((item) => selectedIds.has(item.id));
  const allSelectedPinned = count > 0 && selectedItems.every((item) => !!item.pinned);
  const commonKind: InsightKind | null = count > 0 && selectedItems.every((item) => item.kind === selectedItems[0].kind)
    ? selectedItems[0].kind
    : null;

  const exitSelecting = useCallback(() => {
    setSelectedIds(new Set());
    setKindSheetOpen(false);
    onExitSelecting?.();
  }, [onExitSelecting]);

  const toggleSelect = useCallback((id: string) => {
    haptic.tap();
    setSelectedIds((prev) => toggleSelected(prev, id));
  }, []);

  const pressRow = useCallback((item: Insight) => {
    if (selecting) return toggleSelect(item.id);
    haptic.tap();
    setOpen(item);
  }, [selecting, toggleSelect]);

  const toggleAll = useCallback(() => {
    haptic.tap();
    setSelectedIds((prev) => toggleSelectAll(prev, shown.map((item) => item.id)));
  }, [shown]);

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        exitSelecting();
        return true;
      }
      if (event.editing) return false;
      if (matchesCombo(event, 'mod+a')) {
        toggleAll();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen + 10, enabled: selecting && !kindSheetOpen },
  );

  const batchPin = () => {
    if (!count) return;
    haptic.tap();
    const nextPinned = !allSelectedPinned;
    const snapshot = selectedItems.map((item) => ({ id: item.id, pinned: !!item.pinned }));
    updateInsights(snapshot.map(({ id }) => ({ id, pinned: nextPinned })));
    showToast(
      nextPinned
        ? (count === 1 ? '맨 위에 고정했어요.' : `${count}개 고정했어요.`)
        : (count === 1 ? '고정을 해제했어요.' : `${count}개 고정을 해제했어요.`),
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          updateInsights(snapshot);
        },
      },
    );
    exitSelecting();
  };

  const batchChangeKind = (nextKind: InsightKind) => {
    if (!count) return;
    haptic.tap();
    const snapshot = selectedItems.map((item) => ({ id: item.id, kind: item.kind }));
    updateInsights(snapshot.map(({ id }) => ({ id, kind: nextKind })));
    setKindSheetOpen(false);
    const label = INSIGHT_KIND_LABEL[nextKind];
    showToast(
      count === 1 ? `${label}으로 바꿨어요.` : `${count}개를 ${label}으로 바꿨어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          haptic.light();
          updateInsights(snapshot);
        },
      },
    );
    exitSelecting();
  };

  const batchCopy = () => {
    if (!count) return;
    haptic.tap();
    const text = selectedItems.length === 1
      ? selectedItems[0].text
      : selectedItems.map((item) => `[${INSIGHT_KIND_LABEL[item.kind]}] ${item.text}`).join('\n\n');
    const doneMessage = count === 1 ? '복사했어요.' : `${count}개 복사했어요.`;
    void Clipboard.setStringAsync(text)
      .then(() => showCopied(doneMessage))
      .catch(() => showToast('복사하지 못했어요.', { tone: 'error' }));
    exitSelecting();
  };

  const batchDelete = () => {
    if (!count) return;
    haptic.warning();
    const removed = removeInsights(selectedItems.map((item) => item.id));
    const restoreDrafts = dropEditDrafts(removed.flatMap((item) => insightDraftKeys(item.id)));
    exitSelecting();
    if (removed.length > 0) {
      showToast(
        removed.length === 1 ? '삭제했어요.' : `${removed.length}개 삭제했어요.`,
        {
          actionLabel: '실행 취소',
          onAction: () => {
            haptic.light();
            restoreInsights(removed);
            restoreDrafts();
          },
        },
      );
    }
  };

  const save = async () => {
    if (!canSave) return;
    const notes = extras.current, text = draftRef.current;
    let item: Insight | null = null;
    if (!await run(async () => { item = await keepInsight(kind, text, notes?.read().now); }) || !item) return;
    haptic.success();
    // Something typed while it was being saved stays.
    if (draftRef.current === text) {
      draftRef.current = '';
      keepDraft();
      composer.replaceText('');
      notes?.clear();
      setExtrasOpen(false);
      setWritten(false);
    }
    const message = `${INSIGHT_KIND_LABEL[kind]}을 남겼어요.`;
    // A search or the other kind's filter leaves the new note out of the list below.
    if ((filter && filter !== kind) || !searchInsights([item], query).length) showToast(message, { why: 'unseen' });
    else sayDone(message);
  };
  // Nothing to save yet: the key puts the cursor where the text goes.
  useAddShortcut(canSave ? () => void save() : () => composerInput.current?.focus(), { typing: composerInput });
  useSubmitShortcut(() => void save(), { canSubmit: canSave, field: composerInput });

  return (
    // Same keyboard handling as 관찰일기 and 실수노트: the page shrinks above the keyboard so a long draft stays in view.
    <ScreenKeyboardAvoid>
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, selecting && { paddingBottom: 180 }]}>
        <View style={{ gap: space.sm }}>
          <View style={styles.row}>
            {KINDS.map((value) => (
              <Chip key={value} label={INSIGHT_KIND_LABEL[value]} selected={kind === value} onPress={() => { setKind(value); typedDraft(); }} />
            ))}
          </View>
          <TextInput
            ref={composerInput}
            {...composer.inputProps}
            onChangeText={(next) => {
              draftRef.current = next;
              typedDraft();
              composer.typedText(next);
              setWritten(Boolean(next.trim()));
              setLong(overLength(next));
            }}
            multiline scrollEnabled={false} textAlignVertical="top"
            placeholder={kind === 'insight' ? '오래 남겨 두고 싶은 깨달음' : '앞으로 지킬 다짐'} placeholderTextColor={colors.textFaint}
            accessibilityLabel={kind === 'insight' ? '깨달음 입력' : '다짐 입력'}
            style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
          <TooLong length={long} />
          {extrasOpen ? <ExtraFields ref={extras} id="box" /> : null}
          <View style={styles.actions}>
            {canSave && !extrasOpen ? <Button label={copy.addExtras} kind="ghost" onPress={() => setExtrasOpen(true)} style={styles.compact} /> : null}
            <Button label="남기기" kind="primary" disabled={!canSave} onPress={() => void save()} style={styles.compact} />
          </View>
        </View>

        {all.length || showSearch ? (
          <View style={{ gap: space.sm }}>
            {all.length ? (
              <Segmented value={filter ?? 'all'} onChange={(value) => setFilter(value === 'all' ? null : value)}
                options={[{ value: 'all', label: `전체 ${all.length}` }, ...KINDS.map((value) => ({ value, label: INSIGHT_KIND_LABEL[value] }))]} />
            ) : null}
            {showSearch ? (
              <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted }]}>
                <Icon name="search" size={16} color={colors.textFaint} />
                <TextInput
                  value={query} onChangeText={setQuery} placeholder="찾기" placeholderTextColor={colors.textFaint}
                  accessibilityLabel="깨달음 찾기" autoCorrect={false} returnKeyType="search"
                  style={[styles.searchInput, { color: colors.text }]} />
                {query ? (
                  <IconButton
                    name="x" label="검색어 지우기" size={16} color={colors.textFaint}
                    onPress={() => setQuery('')} style={styles.clearBtn} />
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={{ gap: space.md }}>
          {pinned.length > 0 ? (
            <SectionCard flush title="고정됨" count={pinned.length}>
              {pinned.map((item, index) => (
                <InsightRow
                  key={item.id}
                  item={item}
                  active={active === item}
                  isLast={index === pinned.length - 1}
                  selectable={selecting}
                  selected={selecting && selectedIds.has(item.id)}
                  onPress={pressRow}
                  onToday={putOnToday}
                />
              ))}
            </SectionCard>
          ) : null}
          {regular.length > 0 ? (
            <SectionCard flush title={pinned.length > 0 ? '기록' : undefined} count={pinned.length > 0 ? regular.length : undefined}>
              {regular.map((item, index) => (
                <InsightRow
                  key={item.id}
                  item={item}
                  active={active === item}
                  isLast={index === regular.length - 1}
                  selectable={selecting}
                  selected={selecting && selectedIds.has(item.id)}
                  onPress={pressRow}
                  onToday={putOnToday}
                />
              ))}
            </SectionCard>
          ) : null}
          {!all.length ? (
            <Txt variant="small" tone="muted" style={{ paddingVertical: space.lg }}>
              아직 깨달음이나 다짐이 없어요.
            </Txt>
          ) : !shown.length ? (
            <Txt variant="small" tone="muted" style={{ paddingVertical: space.lg }}>찾는 기록이 없어요.</Txt>
          ) : null}
        </View>

        <InsightSheet item={selecting ? null : open} onClose={() => setOpen(null)} />
      </ScrollView>

      {selecting ? (
        <View
          style={[
            styles.batchWrap,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              paddingBottom: space.sm,
            },
            elevation(colors, 2),
          ]}>
          <View style={styles.batchTopRow}>
            <Txt variant="smallStrong" tabular>{count}개 선택됨</Txt>
            <View style={{ flex: 1 }} />
            <Pressable accessibilityRole="button" hitSlop={8} onPress={toggleAll}>
              <Txt variant="smallStrong" tone="muted">{allSelected ? '모두 해제' : '모두 선택'}</Txt>
            </Pressable>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={exitSelecting} style={{ marginLeft: space.md }}>
              <Txt variant="smallStrong">닫기</Txt>
            </Pressable>
          </View>
          <View
            style={[styles.batchActions, { borderTopColor: colors.border, opacity: count ? 1 : 0.45 }]}
            pointerEvents={count ? 'auto' : 'none'}>
            <BatchButton
              icon="bookmark"
              label={allSelectedPinned ? '고정 해제' : '고정'}
              onPress={batchPin}
            />
            <BatchButton
              icon="repeat"
              label="유형 바꾸기"
              accessibilityLabel="깨달음 또는 다짐으로 유형 바꾸기"
              onPress={() => {
                haptic.tap();
                setKindSheetOpen(true);
              }}
            />
            <BatchButton
              icon="copy"
              label="복사"
              onPress={batchCopy}
            />
            <BatchButton
              icon="trash-2"
              label="삭제"
              color={colors.danger}
              onPress={batchDelete}
            />
          </View>
        </View>
      ) : null}

      <Sheet visible={selecting && kindSheetOpen} onClose={() => setKindSheetOpen(false)} title="유형 바꾸기">
        {KINDS.map((value) => (
          <Row
            key={value}
            icon={value === 'resolve' ? 'flag' : 'bookmark'}
            label={INSIGHT_KIND_LABEL[value]}
            trailing={commonKind === value ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
            onPress={() => batchChangeKind(value)}
          />
        ))}
      </Sheet>
    </ScreenKeyboardAvoid>
  );
}

/** Its two optional fields and the address it came with. Folded while empty. */
function SheetExtras({ ref, item, editable, onResumed }: { ref: Ref<ExtraFieldsHandle>; item: Insight; editable: boolean; onResumed: (resumed: boolean) => void }) {
  const [open, setOpen] = useExtrasOpen(item.id, !!(item.moment || item.meaning));
  const link = item.link;
  return (
    <>
      {open ? <ExtraFields ref={ref} id={item.id} saved={item} editable={editable} onResumed={onResumed} />
        : <Button label={copy.addExtras} kind="ghost" onPress={() => setOpen(true)} style={[styles.compact, { alignSelf: 'flex-start' }]} />}
      {link ? (
        <Chip icon={isVideoLink(link) ? 'youtube' : 'link'} label={isVideoLink(link) ? copy.videoLinked : copy.linked} style={{ alignSelf: 'flex-start' }}
          onPress={() => void Linking.openURL(link).catch(() => showToast('링크를 열지 못했어요.', { tone: 'error' }))} />
      ) : null}
    </>
  );
}

function InsightSheet({ item, onClose }: { item: Insight | null; onClose: () => void }) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const selection = resolutionSelection.useValue();
  const marked = !!item && selection?.id === item.id;
  const draftRef = useRef(item?.text ?? '');
  const currentKey = `${item?.id ?? ''}:${item?.text ?? ''}`;
  const [trackedKey, setTrackedKey] = useState(currentKey);
  const [markerFailed, setMarkerFailed] = useState(false);
  const [written, setWritten] = useState(() => Boolean(item?.text.trim()));
  const [long, setLong] = useState(0);
  const { saving, run } = useSaving();
  const canSave = written && !long && !saving;
  const extras = useRef<ExtraFieldsHandle>(null);
  const [extrasResumed, setExtrasResumed] = useState(false);
  const noteResumed = useCallback((yes: boolean) => { if (yes) setExtrasResumed(true); }, []);
  if (trackedKey !== currentKey) {
    setTrackedKey(currentKey);
    setExtrasResumed(false);
    setMarkerFailed(false);
    setWritten(Boolean(item?.text.trim()));
  }
  const editor = useWritingInput(item?.text ?? '');
  const replaceText = editor.replaceText;
  const { open: openEdit, typed: typedEdit, close: closeEdit, finish: finishEdit, from: editFrom, waiting: draftWaiting, resumed } = useEditDraft((text) => {
    draftRef.current = text;
    replaceText(text);
    setWritten(Boolean(text.trim()));
    setLong(overLength(text));
  });

  // However the sheet closes, what was typed and not saved is still there the next time.
  const itemId = item?.id, itemText = item?.text ?? '';
  useEffect(() => {
    if (!itemId) return undefined;
    openEdit(`insight:${itemId}`, itemText);
    return closeEdit;
  }, [itemId, itemText, openEdit, closeEdit]);

  const handleSave = async (patch?: Partial<Pick<Insight, 'pinned' | 'kind'>>) => {
    const from = editFrom();
    if (!item || from === null || saving) return;
    // Pinned or moved without touching the text: the draft goes on waiting, the saved text stays.
    // Too long to be saved as it is, it waits too.
    const waits = !!patch && (draftWaiting() || !!long), notes = extras.current, more = notes?.read(!!patch);
    let separate = false;
    if (!await run(async () => {
      separate = await saveInsightText({ ...item, text: waits ? item.text : from, ...more?.from }, { text: waits ? item.text : draftRef.current, ...more?.now }, patch);
    })) return;
    if (separate) showToast('작성한 글을 깨달음에 따로 저장했어요.', { why: 'unseen' });
    if (waits) closeEdit();
    else finishEdit();
    notes?.finish(!!patch);
    onClose();
  };
  useSubmitShortcut(() => void handleSave(), { canSubmit: canSave, enabled: !!item, layer: 'sheet' });

  return (
    <Sheet visible={!!item} onClose={onClose} title={item ? INSIGHT_KIND_LABEL[item.kind] : ''}>
      {item ? (
        <>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: Math.min(420, Math.round(windowHeight * 0.48)) }}
            contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }}>
            <TextInput
              {...editor.inputProps}
              onChangeText={(next) => {
                draftRef.current = next;
                typedEdit(next);
                editor.typedText(next);
                setWritten(Boolean(next.trim()));
                setLong(overLength(next));
              }}
              multiline scrollEnabled={false} textAlignVertical="top" editable={!saving}
              accessibilityLabel="내용 수정"
              style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
            <TooLong length={long} />
            <SheetExtras key={item.id} ref={extras} item={item} editable={!saving} onResumed={noteResumed} />
            <View style={styles.row}>
              {item.kind === 'resolve' ? (
                <Chip icon="sun" label={TODAY_LABEL[marked ? 'on' : 'off']}
                  selected={marked}
                  onPress={() => setMarkerFailed(!setResolution(marked ? null : item.id, selection))} />
              ) : null}
              <Chip
                icon="bookmark" label={item.pinned ? '고정 해제' : '맨 위에 고정'} selected={!!item.pinned}
                onPress={() => void handleSave({ pinned: !item.pinned })} />
              <Chip
                label={item.kind === 'insight' ? '다짐으로 바꾸기' : '깨달음으로 바꾸기'}
                onPress={() => void handleSave({ kind: item.kind === 'insight' ? 'resolve' : 'insight' })} />
              <Chip
                icon="copy" label="복사"
                onPress={() => {
                  const textToCopy = draftRef.current.trim() || item.text;
                  void Clipboard.setStringAsync(textToCopy).then(() => showCopied('복사했어요.')).catch(() => showToast('복사하지 못했어요.', { tone: 'error' }));
                }} />
              <Chip
                icon="trash-2" label="삭제" tone="danger"
                onPress={() => {
                  const removed = removeInsight(item.id);
                  closeEdit();
                  extras.current?.close();
                  const restoreDraft = dropEditDrafts(insightDraftKeys(item.id));
                  onClose();
                  if (removed) showToast('삭제했어요.', { actionLabel: '실행 취소', onAction: () => { restoreInsight(removed); restoreDraft(); } });
                }} />
            </View>
            {item.kind === 'resolve' ? <WrittenLines key={item.id} id={item.id} onOpen={onClose} /> : null}
            {markerFailed ? <Txt variant="small" tone="muted">{MARKER_FAILED}</Txt> : null}
          </ScrollView>
          {resumed || extrasResumed ? <Txt variant="small" tone="muted" style={{ marginTop: space.sm }}>{EDIT_RESUMED}</Txt> : null}
          <View style={styles.sheetActions}>
            <Button label="취소" kind="secondary" onPress={() => { finishEdit(); extras.current?.finish(); onClose(); }} style={{ flex: 1 }} />
            <Button label="저장" kind="primary" disabled={!canSave} onPress={() => void handleSave()} style={{ flex: 2 }} />
          </View>
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: space.xxl * 3, gap: space.lg },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: {
    ...(type.body as object), fontFamily, fontSize: 15, lineHeight: 22, minHeight: 96,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 40,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
  },
  searchInput: { flex: 1, fontFamily, fontSize: 15, paddingVertical: 8 },
  clearBtn: { width: 28, height: 28, borderRadius: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
  compact: { minHeight: 40, paddingHorizontal: space.lg },
  item: { paddingVertical: space.md, paddingHorizontal: space.lg, gap: 6 },
  today: { alignSelf: 'flex-start', marginLeft: space.lg, marginBottom: space.md },
  itemSelectable: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  itemBody: { gap: 6 },
  itemBodySelectable: { flex: 1, minWidth: 0 },
  itemHead: { flexWrap: 'wrap', flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sheetActions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  batchWrap: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    bottom: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  batchTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: 10,
  },
  batchActions: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
  },
  batchBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
  },
});
