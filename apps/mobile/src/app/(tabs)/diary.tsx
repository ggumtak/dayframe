import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, type FlatList, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Divider, Header, IconButton, Loading, Row, safeBack, Screen, Segmented, Sheet, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { BucketListBody } from '@/features/bucket/BucketList';
import { type DiarySection, isCollection, isDiarySection, SECTION_OPTIONS, type WritingSection, WRITING_SECTIONS } from '@/features/diary/sections';
import { HandoffSheet } from '@/features/diary/HandoffSheet';
import { MistakeNoteView } from '@/features/diary/MistakeNoteView';
import {
  buildSaturdayReviewCopyText,
  diaryLinkDate,
  mistakesForWeek,
  parsePlainDate,
  weekSaturdayFor,
} from '@/features/diary/model';
import { type RewriteDiaryActions, RewriteDiaryView } from '@/features/diary/RewriteDiaryView';
import { organizeWeekWithSonnet } from '@/features/diary/sonnetOrganizer';
import { getDiaryMap, getMistakeStore, removeDiaryEntry, useDiaryMap, useMistakeStore } from '@/features/diary/store';
import { type ThoughtDiaryActions, ThoughtDiaryView } from '@/features/diary/ThoughtDiaryView';
import { InsightView } from '@/features/insights/InsightView';
import { INSIGHT_KIND_LABEL, sortInsights } from '@/features/insights/model';
import { insights } from '@/features/insights/store';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useScreenContext, useScreenFocused, viewStep } from '@/features/keyboard';
import { NotesBody } from '@/features/notes/NotesBody';
import { openNewNote } from '@/features/notes/open';
import * as noteCopy from '@/features/notes/copy';
import { BackToRecords } from '@/features/records/BackToRecords';
import { title as recordsTitle } from '@/features/records/copy';
import { TAB_LABELS } from '@/features/settings/tabBar';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { showCopied } from '@/lib/copiedToast';
import { deviceTimeZone, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { usePersistentState } from '@/lib/persist';
import { sayDone } from '@/lib/say';
import { useTabScrollTop } from '@/lib/tabScroll';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

export default function DiaryTab() {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  useScreenContext('diary', isFocused);
  const params = useLocalSearchParams<{ section?: string; date?: string; at?: string; review?: string; wish?: string; handoff?: string;
    week?: string; item?: string; from?: string }>();
  const prefs = usePersonalPrefs();
  const { account } = useSession();

  const [section, setSection] = usePersistentState<DiarySection>('dayframe-diary-section', 'thought', isDiarySection);
  const [visibleDateIso, setVisibleDateIso] = useState<string | null>(null);
  // One week of 실수노트, from a search result.
  const linkWeek = params.section === 'mistake' && params.week && parsePlainDate(params.week)?.dayOfWeek === 6 ? params.week : null;
  const [pinnedWeekSatIso, setPinnedWeekSatIso] = useState<string | null>(linkWeek);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(params.handoff === '1');
  const [deleteTargetDateIso, setDeleteTargetDateIso] = useState<string | null>(null);
  const [insightSelecting, setInsightSelecting] = useState(false);

  const thoughtListRef = useRef<FlatList<string>>(null);
  const mistakeScrollRef = useRef<ScrollViewInstance>(null);
  const thoughtActionsRef = useRef<ThoughtDiaryActions | null>(null);
  const rewriteActionsRef = useRef<RewriteDiaryActions | null>(null);
  const rewriteJump = useRef<{ date: string; id: string } | null>(null);
  const mistakeFlushRef = useRef<(() => void) | null>(null);

  // Day rollover hook ensures the quiet top-right date and current Saturday automatically roll over at midnight / dayStartHour.
  const timeZone = deviceTimeZone();
  const todayIso = useLogicalTodayKey(prefs.dayStartHour, timeZone);
  const today = useMemo(() => Temporal.PlainDate.from(todayIso), [todayIso]);
  const currentWeekSatIso = useMemo(() => weekSaturdayFor(today).toString(), [today]);

  // Honor deep links from CommandPalette or external navigation (e.g. /diary?date=2026-01-15 or /diary?section=mistake&at=...),
  // both on initial mount and when params change while the tab is already mounted.
  const { iso: linkDate, reviewTarget } = diaryLinkDate(params, todayIso);
  const [pinnedDateIso, setPinnedDateIso] = useState<string | null>(
    linkDate && linkDate !== todayIso ? linkDate : null,
  );
  const [deepLinkJump, setDeepLinkJump] = useState<{ iso: string; nonce: number } | null>(
    linkDate ? { iso: linkDate, nonce: 1 } : null,
  );
  const [reviewDate, setReviewDate] = useState(reviewTarget);
  const paramToken = JSON.stringify([params.section, params.date, params.at, params.review, params.wish, params.handoff]);
  const [sectionOverride, setSectionOverride] = useState<DiarySection | null>(
    isDiarySection(params.section) ? params.section : linkDate ? 'thought' : null,
  );
  const [seenParamToken, setSeenParamToken] = useState(paramToken);
  if (paramToken !== seenParamToken) {
    setSeenParamToken(paramToken);
    setCollectionOpen(false);
    setMenuOpen(false);
    setSearchOpen(false);
    setCalendarOpen(false);
    setHandoffOpen(params.handoff === '1');
    setReviewDate(reviewTarget);
    if (linkWeek) setPinnedWeekSatIso(linkWeek);
    if (isDiarySection(params.section)) {
      setSectionOverride(params.section);
      if (params.section !== 'insight') setInsightSelecting(false);
    } else if (linkDate) {
      setSectionOverride('thought');
      setInsightSelecting(false);
    }
    if (params.section === 'rewrite' && !linkDate) {
      setPinnedDateIso(null);
      setVisibleDateIso(null);
    } else if (linkDate) {
      setPinnedDateIso(linkDate === todayIso ? null : linkDate);
      setVisibleDateIso(null);
      setDeepLinkJump((prev) => ({ iso: linkDate, nonce: (prev?.nonce ?? 0) + 1 }));
    }
  }
  const activeSection: DiarySection = sectionOverride ?? section;
  const collection = isCollection(activeSection);
  const lastWriting = useRef<WritingSection>(isCollection(section) ? 'thought' : section);
  useEffect(() => {
    if (!isCollection(activeSection)) lastWriting.current = activeSection;
  }, [activeSection]);

  const handleChangeSection = useCallback((next: DiarySection) => {
    thoughtActionsRef.current?.flush();
    mistakeFlushRef.current?.();
    rewriteActionsRef.current?.flush();
    if (next === 'rewrite' && activeSection === 'thought' && visibleDateIso) {
      setPinnedDateIso(visibleDateIso < todayIso ? visibleDateIso : null);
      setVisibleDateIso(null);
    }
    setInsightSelecting(false);
    setReviewDate(null);
    setCollectionOpen(false);
    // Consume a deep link on manual navigation so the same link works again.
    if (params.section || params.date || params.wish || params.review || params.handoff) {
      router.setParams({ section: undefined, date: undefined, at: undefined, review: undefined, wish: undefined, handoff: undefined, week: undefined, item: undefined });
    }
    setSectionOverride(null);
    setSection(next);
  }, [activeSection, params.section, params.date, params.wish, params.review, params.handoff, setSection, todayIso, visibleDateIso]);

  const fromSearch = params.from === 'search';
  const leaveCollection = useCallback(() => {
    if (fromSearch) safeBack();
    else handleChangeSection(lastWriting.current);
  }, [fromSearch, handleChangeSection]);

  const handleExitInsightSelecting = useCallback(() => {
    setInsightSelecting(false);
  }, []);

  useFocusEffect(useCallback(() => {
    if (!collection) return undefined;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (insightSelecting) setInsightSelecting(false);
      else leaveCollection();
      return true;
    });
    return () => back.remove();
  }, [collection, insightSelecting, leaveCollection]));
  useFocusEffect(useCallback(() => () => setInsightSelecting(false), []));

  const thoughtTabScrollRef = useRef<{ scrollTo: () => void }>({
    scrollTo: () => {
      thoughtActionsRef.current?.flush();
      setPinnedDateIso(null);
      setVisibleDateIso(null);
      thoughtActionsRef.current?.scrollToDate(todayIso);
    },
  });
  useEffect(() => {
    thoughtTabScrollRef.current = {
      scrollTo: () => {
        thoughtActionsRef.current?.flush();
        setPinnedDateIso(null);
        setVisibleDateIso(null);
        thoughtActionsRef.current?.scrollToDate(todayIso);
      },
    };
  }, [todayIso]);

  const insightScrollRef = useRef<ScrollViewInstance>(null);
  const bucketScrollRef = useRef<ScrollViewInstance>(null);
  const noteListRef = useRef<FlatList>(null);
  const activeScrollRef = activeSection === 'bucket' ? bucketScrollRef : activeSection === 'note' ? noteListRef
    : activeSection === 'thought' ? thoughtTabScrollRef
    : activeSection === 'rewrite' ? rewriteActionsRef : activeSection === 'insight' ? insightScrollRef : mistakeScrollRef;
  useTabScrollTop('diary', activeScrollRef);

  const activeDateIso = pinnedDateIso ?? todayIso;
  const isViewingToday = activeDateIso === todayIso;
  const targetDiaryDateIso = visibleDateIso ?? activeDateIso;
  const rewriteDate = activeDateIso <= todayIso ? activeDateIso : todayIso;
  // No date, search terms, draft or other entry data from private sections.
  useAssistantSource(isFocused, activeSection === 'rewrite' || activeSection === 'bucket' || activeSection === 'note' ? { screen: activeSection } : {
    screen: 'diary', view: SECTION_OPTIONS.find(item => item.value === activeSection)?.label,
    date: activeSection === 'thought' ? targetDiaryDateIso : activeSection === 'mistake' ? (pinnedWeekSatIso ?? currentWeekSatIso) : undefined });
  const activeWeekSatIso = pinnedWeekSatIso ?? currentWeekSatIso;
  const isViewingCurrentWeek = activeWeekSatIso === currentWeekSatIso;

  const diaryMap = useDiaryMap();
  const mistakeStore = useMistakeStore();
  const insightList = insights.useValue();
  const hasCurrentDiary = Boolean(diaryMap[targetDiaryDateIso]?.content.trim());
  const hasCurrentDiaryEntry = hasCurrentDiary || Boolean(diaryMap[targetDiaryDateIso]?.otherTexts?.length);
  const activeWeekEntries = useMemo(
    () => mistakesForWeek(mistakeStore, activeWeekSatIso),
    [mistakeStore, activeWeekSatIso],
  );

  const deleteTargetLabel = useMemo(() => {
    if (!deleteTargetDateIso) return '';
    const date = parsePlainDate(deleteTargetDateIso);
    if (!date) return deleteTargetDateIso;
    return date.year === today.year ? `${date.month}월 ${date.day}일` : `${date.year}년 ${date.month}월 ${date.day}일`;
  }, [deleteTargetDateIso, today.year]);

  const handleSelectDate = useCallback((iso: string) => {
    setPinnedDateIso(iso === todayIso ? null : iso);
    setVisibleDateIso(null);
  }, [todayIso]);

  const handleReturnToday = useCallback(() => {
    setPinnedDateIso(null);
    setVisibleDateIso(null);
  }, []);

  const handleChangeWeek = useCallback((iso: string) => {
    setPinnedWeekSatIso(iso === currentWeekSatIso ? null : iso);
  }, [currentWeekSatIso]);

  const copyText = useCallback(async (text: string, doneMessage: string) => {
    try {
      const Clipboard = await import('expo-clipboard');
      await Clipboard.setStringAsync(text);
      showCopied(doneMessage);
    } catch {
      showToast('복사하지 못했습니다.', { tone: 'error' });
    }
  }, []);

  const flushThought = useCallback(() => thoughtActionsRef.current?.flush(), []);
  const openHandoff = useCallback(() => {
    haptic.tap();
    setHandoffOpen(true);
  }, []);
  const closeHandoff = useCallback(() => {
    setHandoffOpen(false);
    // Consume the link, so the same one opens the sheet again.
    if (params.handoff) router.setParams({ handoff: undefined });
  }, [params.handoff]);

  const handleOpenMenu = useCallback(() => {
    thoughtActionsRef.current?.flush();
    mistakeFlushRef.current?.();
    haptic.tap();
    if (activeSection === 'rewrite') rewriteActionsRef.current?.openMenu();
    else setMenuOpen(true);
  }, [activeSection]);

  // Hide ⋯ when the active section has no menu actions (empty insight list or empty current mistake week).
  const insightCount = insightList.length;
  const menuHasItems = activeSection === 'thought' || activeSection === 'rewrite'
    || (activeSection === 'insight' && (insightSelecting || insightCount > 0))
    || (activeSection === 'mistake' && (activeWeekEntries.length > 0 || !isViewingCurrentWeek));

  const handleDeleteCurrentDiary = useCallback(() => {
    if (!deleteTargetDateIso) return;
    haptic.medium();
    // Discard any pending debounce timer first so it cannot resurrect the deleted day.
    thoughtActionsRef.current?.discard(deleteTargetDateIso);
    removeDiaryEntry(deleteTargetDateIso);
    setDeleteTargetDateIso(null);
    sayDone('일기를 삭제했습니다.');
  }, [deleteTargetDateIso]);

  useKeyHandler(
    (event) => {
      if (event.modal || collectionOpen || reviewDate || menuOpen || calendarOpen || searchOpen || handoffOpen || !!deleteTargetDateIso) return false;
      if (activeSection === 'thought' && (matchesCombo(event, 'ctrl+1') || matchesCombo(event, 'ctrl+2'))) {
        if (!event.repeat) thoughtActionsRef.current?.quickInsert(event.key === '1' ? 'arrow' : 'timestamp');
        return true;
      }
      if (event.editing) return false;
      if (collection && !insightSelecting && matchesCombo(event, 'escape')) {
        if (!event.repeat) leaveCollection();
        return true;
      }
      const step = viewStep(event);
      if (step) {
        if (!event.repeat) {
          const order = SECTION_OPTIONS.map(option => option.value);
          handleChangeSection(order[(order.indexOf(activeSection) + step + order.length) % order.length]);
        }
        return true;
      }
      if ((activeSection === 'thought' || activeSection === 'mistake' || activeSection === 'rewrite') && matchesCombo(event, 't')) {
        if (!event.repeat) {
          if (activeSection === 'thought') {
            thoughtActionsRef.current?.flush();
            setPinnedDateIso(null);
            setVisibleDateIso(null);
            thoughtActionsRef.current?.scrollToDate(todayIso);
          } else if (activeSection === 'rewrite') {
            rewriteActionsRef.current?.scrollTo();
          } else {
            mistakeFlushRef.current?.();
            setPinnedWeekSatIso(null);
          }
        }
        return true;
      }
      if ((activeSection === 'thought' || activeSection === 'rewrite') && matchesCombo(event, 'd')) {
        if (!event.repeat) {
          if (activeSection === 'rewrite') rewriteActionsRef.current?.openCalendar();
          else setCalendarOpen(true);
        }
        return true;
      }
      if (activeSection === 'insight' && matchesCombo(event, 'v')) {
        if (!event.repeat && (insightSelecting || insightCount > 0)) {
          haptic.tap();
          setInsightSelecting((prev) => !prev);
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused },
  );

  return (
    <Screen>
      <Header
        title={activeSection === 'insight' ? '깨달음' : activeSection === 'bucket' ? '버킷리스트'
          : activeSection === 'note' ? noteCopy.title : TAB_LABELS.diary}
        left={fromSearch ? <BackToRecords /> : collection ? <IconButton name="arrow-left" label="기록으로 돌아가기" onPress={leaveCollection} /> : undefined}
        right={(
          <View style={styles.headerActions}>
            {!collection ? (
              <Pressable accessibilityRole="button" accessibilityLabel="모아보기" onPress={() => {
                rewriteActionsRef.current?.prepareForSheet();
                setCollectionOpen(true);
              }}
                style={({ pressed }) => [styles.collection, pressed && { backgroundColor: colors.surfaceMuted }]}>
                <Txt variant="smallStrong" tone="muted">모아보기</Txt>
              </Pressable>
            ) : null}
            <AssistantButton onOpen={() => {
              thoughtActionsRef.current?.flush();
              mistakeFlushRef.current?.();
              rewriteActionsRef.current?.flush();
            }} />
            {activeSection === 'note' ? <IconButton name="plus" label={noteCopy.write} onPress={() => openNewNote()} /> : null}
            {menuHasItems ? (
              <IconButton
                name="more-horizontal"
                label="더 보기"
                color={activeSection === 'insight' && insightSelecting ? colors.accentText : colors.textMuted}
                onPress={handleOpenMenu}
              />
            ) : null}
            {(collection && activeSection !== 'note') || activeSection === 'mistake' ? (
              <IconButton name="settings" label="설정" color={colors.textMuted} onPress={() => router.push('/settings')} />
            ) : null}
          </View>
        )}
      />

      {!collection ? (
        <View style={styles.segWrap}>
          <Segmented value={activeSection} options={WRITING_SECTIONS} onChange={handleChangeSection} />
        </View>
      ) : null}

      <Sheet visible={collectionOpen} onClose={() => setCollectionOpen(false)} title="모아보기">
        <Row icon="sun" label="깨달음" onPress={() => handleChangeSection('insight')} />
        <Row icon="star" label="버킷리스트" onPress={() => handleChangeSection('bucket')} />
        <Row icon="edit-3" label={noteCopy.title} onPress={() => handleChangeSection('note')} />
        <Row icon="search" label={recordsTitle} onPress={() => {
          setCollectionOpen(false);
          router.push('/records-search');
        }} />
      </Sheet>

      {activeSection === 'thought' ? (
        <ThoughtDiaryView
          today={today}
          timeZone={timeZone}
          activeDateIso={activeDateIso}
          isViewingToday={isViewingToday}
          jumpRequest={deepLinkJump}
          reviewDate={reviewDate}
          onReviewDateChange={setReviewDate}
          onRewrite={iso => { handleChangeSection('rewrite'); handleSelectDate(iso); }}
          onSelectDate={handleSelectDate}
          onDisplayDateChange={setVisibleDateIso}
          onReturnToday={handleReturnToday}
          calendarOpen={calendarOpen}
          onCalendarOpenChange={setCalendarOpen}
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
          onHandoff={openHandoff}
          listRef={thoughtListRef}
          actionsRef={thoughtActionsRef}
        />
      ) : activeSection === 'rewrite' ? (
        <RewriteDiaryView key={rewriteDate + paramToken} today={today} date={rewriteDate}
          onSelectDate={handleSelectDate} actionsRef={rewriteActionsRef} jumpRef={rewriteJump}
          entryId={params.section === 'rewrite' && params.date === rewriteDate ? params.item : undefined} />
      ) : activeSection === 'bucket' ? (
        account ? <BucketListBody key={account.id} owner={account.id} scrollRef={bucketScrollRef} focused={isFocused}
          wishId={params.wish} at={params.at ?? params.wish} /> : <Loading />
      ) : activeSection === 'note' ? (
        account ? <NotesBody key={account.id} owner={account.id} listRef={noteListRef} focused={isFocused} /> : <Loading />
      ) : activeSection === 'insight' ? (
        <InsightView
          scrollRef={insightScrollRef}
          selecting={insightSelecting}
          onExitSelecting={handleExitInsightSelecting}
          openId={params.section === 'insight' ? params.item : undefined}
        />
      ) : (
        <MistakeNoteView
          today={today}
          weekSaturdayIso={activeWeekSatIso}
          onChangeWeekSaturday={handleChangeWeek}
          scrollRef={mistakeScrollRef}
          flushAllRef={mistakeFlushRef}
          entryId={params.section === 'mistake' ? params.item : undefined}
        />
      )}

      {/* Header "더 보기" Sheet */}
      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)} title={TAB_LABELS.diary}>
        {menuOpen ? (
          activeSection === 'thought' ? (
            <>
              <Row icon="feather" label="AI 주제 받기" onPress={() => {
                setMenuOpen(false);
                thoughtActionsRef.current?.openPrompt();
              }} />
              <Row icon="settings" label="설정" onPress={() => {
                setMenuOpen(false);
                router.push('/settings');
              }} />
              {hasCurrentDiary ? (
                <Row
                  icon="copy"
                  label="본문 복사"
                  onPress={() => {
                    setMenuOpen(false);
                    thoughtActionsRef.current?.flush();
                    const content = getDiaryMap()[targetDiaryDateIso]?.content ?? '';
                    void copyText(content, '일기를 복사했습니다.');
                  }}
                />
              ) : null}
              {hasCurrentDiaryEntry ? (
                <>
                  <Divider />
                  <Row
                    icon="trash-2"
                    label="이 날짜 일기 삭제"
                    tone="danger"
                    onPress={() => {
                      setMenuOpen(false);
                      setDeleteTargetDateIso(targetDiaryDateIso);
                    }}
                  />
                </>
              ) : null}
            </>
          ) : activeSection === 'insight' ? (
            <>
              {insightSelecting || insightCount > 0 ? (
                <Row
                  icon="check-square"
                  label={insightSelecting ? '선택 취소' : '여러 개 선택'}
                  onPress={() => {
                    setMenuOpen(false);
                    haptic.tap();
                    setInsightSelecting((prev) => !prev);
                  }}
                />
              ) : null}
              {insightCount > 0 ? (
                <Row
                  icon="copy"
                  label="깨달음 전체 복사"
                  onPress={() => {
                    setMenuOpen(false);
                    const text = sortInsights(insights.get())
                      .map(item => `[${INSIGHT_KIND_LABEL[item.kind]}] ${item.text}`).join('\n\n');
                    void copyText(text || '기록 없음', '깨달음을 복사했습니다.');
                  }}
                />
              ) : null}
            </>
          ) : activeSection === 'mistake' ? (
            <>
              {activeWeekEntries.length > 0 ? (
                <Row
                  icon="refresh-cw"
                  label="AI로 다시 정리"
                  onPress={() => {
                    setMenuOpen(false);
                    void organizeWeekWithSonnet(activeWeekSatIso, { silent: false });
                  }}
                />
              ) : null}
              {!isViewingCurrentWeek ? (
                <Row
                  icon="calendar"
                  label="이번 주로 이동"
                  onPress={() => {
                    setMenuOpen(false);
                    mistakeFlushRef.current?.();
                    setPinnedWeekSatIso(null);
                  }}
                />
              ) : null}
              {activeWeekEntries.length > 0 ? (
                <Row
                  icon="copy"
                  label="복습 내용 복사"
                  onPress={() => {
                    setMenuOpen(false);
                    mistakeFlushRef.current?.();
                    const freshStore = getMistakeStore();
                    const freshEntries = mistakesForWeek(freshStore, activeWeekSatIso);
                    const sat = parsePlainDate(activeWeekSatIso) ?? weekSaturdayFor(today);
                    const text = buildSaturdayReviewCopyText(sat, freshEntries, freshStore.reviews[activeWeekSatIso]);
                    void copyText(text, '실수노트를 복사했습니다.');
                  }}
                />
              ) : null}
            </>
          ) : null
        ) : null}
      </Sheet>

      <HandoffSheet visible={handoffOpen && activeSection === 'thought'} onClose={closeHandoff} today={today} flush={flushThought} />

      <ConfirmSheet
        visible={!!deleteTargetDateIso}
        title={`${deleteTargetLabel} 일기를 삭제할까요?`}
        message="삭제한 일기는 되돌릴 수 없습니다."
        onConfirm={handleDeleteCurrentDiary}
        onClose={() => setDeleteTargetDateIso(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  collection: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.sm },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  segWrap: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xs,
  },
});
