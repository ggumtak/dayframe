import { router, useLocalSearchParams } from 'expo-router';
import { type Ref, useImperativeHandle, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View, useWindowDimensions } from 'react-native';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Divider, Header, Icon, IconButton, Loading, Row, Screen, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { useSession } from '@/data/session';
import { useTasks } from '@/data/tasks';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import type { BucketWish } from '@/features/bucket/bucket';
import { Branch } from '@/features/growth/Branch';
import { Action, styles, useWishes } from '@/features/growth/controls';
import { Evidence, History, selectedPair } from '@/features/growth/Evidence';
import { currentWeek, dayLabel, duration, entryLabel, hasWriting, type Journal, resumeFrom, weekOf } from '@/features/growth/journal';
import type { Commitment, Entry, Practice } from '@/features/growth/model';
import { NewPractice, PracticeActions, PracticeEditor, ResumePractice } from '@/features/growth/PracticeEditor';
import { PracticeTimer, SessionEditor } from '@/features/growth/SessionEditor';
import { useGrowth } from '@/features/growth/useGrowth';
import { CalendarPicker, WeekCard, type WeekDraft, WeekEditor, WeekHistory } from '@/features/growth/Week';
import { useAddShortcut, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { PlansSection } from '@/features/reading/PlansSection';
import { BackToRecords } from '@/features/records/BackToRecords';
import { TAB_LABELS } from '@/features/settings/tabBar';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { useTabScrollTop } from '@/lib/tabScroll';
import { CARD_GAP, CARD_INSET, space, useTheme } from '@/theme';

type Panel =
  | { kind: 'choose' | 'timer' | 'history' | 'weeks' }
  | { kind: 'new'; wish?: BucketWish }
  | { kind: 'entry'; initial?: Entry }
  | { kind: 'edit' | 'actions'; initial: Practice }
  | { kind: 'compare'; side: 0 | 1 }
  | { kind: 'week'; draft: WeekDraft }
  | { kind: 'schedule'; item: Commitment };

const titles = { choose: '내 연습', timer: '이어서 연습하기', history: '연습 기록', new: '새 연습',
  entry: '연습 기록 남기기', edit: '연습 수정', actions: '연습 관리', compare: '기록 고르기',
  week: '한 가지 다짐', weeks: '다짐 모아보기', schedule: '빈 시간' };

export default function GrowthTab() {
  const { account } = useSession();
  return account ? <Growth key={account.id} owner={account.id} /> : null;
}

function Growth({ owner }: { owner: string }) {
  const focused = useScreenFocused();
  useScreenContext('growth', focused);
  useAssistantSource(focused, { screen: 'growth' });
  const { log, retry, failed } = useGrowth(owner);
  const { wishes, error } = useWishes(owner);
  const params = useLocalSearchParams<{ practice?: string; wish?: string; entry?: string; at?: string; from?: string }>();
  const ready = !params.wish || !!wishes || error;
  const { colors } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const practice = useRef<{ create(): void }>(null);
  useTabScrollTop('growth', scroll);
  const canCreate = ready && !!log?.practices.length;
  const create = () => practice.current?.create();
  useAddShortcut(canCreate ? create : undefined);
  return (
    <Screen maxWidth={1024}>
      <Header title={TAB_LABELS.growth} left={params.from === 'search' ? <BackToRecords /> : undefined} right={<View style={styles.row}>
        {canCreate ? <IconButton label="새 연습" name="plus" color={colors.textMuted}
          onPress={create} /> : null}
        <AssistantButton />
        <IconButton label="설정" name="settings" color={colors.textMuted} onPress={() => router.push('/settings')} />
      </View>} />
      <ScreenKeyboardAvoid style={styles.flex}>
        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={local.scroll}>
          <PlansSection owner={owner} />
          {log && ready ? <PracticeSection key={params.at} owner={owner} log={log} wishes={wishes}
            actions={practice} onPick={() => scroll.current?.scrollTo({ y: 0, animated: false })}
            practiceId={params.practice} wishId={params.wish} entryId={params.entry} /> :
            failed ? <Card style={{ gap: space.md }}>
              <Txt accessibilityRole="alert">연습 기록을 열 수 없어요.</Txt>
              <Button label="다시 시도" onPress={retry} kind="secondary" />
            </Card> : <Loading />}
        </ScrollView>
      </ScreenKeyboardAvoid>
    </Screen>
  );
}

// Treat a new link as a fresh visit. Later syncs and edits must never reopen a sheet.
function PracticeSection({ owner, log, wishes, practiceId, wishId, entryId, actions, onPick }: {
  owner: string; log: Journal; wishes?: BucketWish[]; practiceId?: string; wishId?: string; entryId?: string;
  actions: Ref<{ create(): void }>; onPick: () => void;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const wide = width >= 840 && fontScale <= 1.4;
  const { dayStartHour, startOfWeek } = usePersonalPrefs();
  const today = useLogicalTodayKey(dayStartHour);
  const anchor = weekOf(today, startOfWeek);
  const week = currentWeek(log.weeks, today, anchor);
  const linked = wishId ? log.practices.find(v => v.wishId === wishId) : practiceId ? log.byId.get(practiceId) : undefined;
  const wish = wishId ? wishes?.find(v => v.id === wishId) : undefined;
  const [selected, select] = useState(linked?.id ?? log.practices[0]?.id);
  const [panel, show] = useState<Panel | undefined>(() => {
    if (!linked && wish && log.practices.length) return { kind: 'new', wish };
    const initial = linked && entryId ? log.byPractice.get(linked.id)?.find(e => e.id === entryId) : undefined;
    return initial ? { kind: 'entry', initial } : undefined;
  });
  const [choice, compare] = useState<[string, string]>();
  useImperativeHandle(actions, () => ({ create: () => show({ kind: 'new' }) }), []);
  const [missing, setMissing] = useState(!!(practiceId || wishId) && !linked && !wish);
  const close = () => show(undefined);
  function pick(id: string) {
    select(id);
    compare(undefined);
    close();
    setMissing(false);
    onPick();
  }

  const p = (selected && log.byId.get(selected)) || log.practices[0];
  const records = p ? log.byPractice.get(p.id) ?? [] : [];
  const first = records[0];
  const seconds = records.reduce((sum, e) => sum + (e.seconds ?? 0), 0);
  const context = resumeFrom(log, records);
  const next = context?.next;
  const annotate = first && (first.focusId || first.habitId) && first.day === today && !hasWriting(first)
    && !log.companion.get(first.id)?.did;
  const pair = selectedPair(records, p?.unit, choice);
  const open = (initial?: Entry) => {
    select(initial?.practiceId ?? p.id);
    show({ kind: 'entry', initial });
  };
  const weekly = (draft: WeekDraft) => show({ kind: 'week', draft });
  const placement = panel?.kind === 'schedule' ? log.weeks.find(v => v.id === panel.item.id) : undefined;
  const schedule = (item: Commitment) => show({ kind: 'schedule', item });
  const props = { owner, today, close, practice: p };
  const hero = p && (
    <Card style={local.hero}>
      <View style={styles.row}>
        <Pressable accessibilityLabel="연습 바꾸기" accessibilityRole="button" onPress={() => show({ kind: 'choose' })}
          style={[styles.flex, styles.row, { minHeight: 48 }]}>
          <Txt variant="heading" style={{ flexShrink: 1 }}>{p.name}</Txt>
          <Icon name="chevron-down" size={18} color={colors.textMuted} />
        </Pressable>
        <IconButton label="연습 관리" name="more-horizontal" color={colors.textMuted} onPress={() => show({ kind: 'actions', initial: p })} />
      </View>
      {p.goal ? <Txt variant="body" tone="muted">{p.goal}</Txt> : null}
      {p.target ? <Txt variant="small" tone="muted" tabular>{dayLabel(p.target, true)}까지</Txt> : null}
      <Branch count={records.length} />
      {first ? (
        <Pressable accessibilityRole="button" accessibilityLabel="연습 기록 전체 보기" onPress={() => show({ kind: 'history' })}
          style={[styles.wrap, local.counts]}>
          <Txt tone="accent" variant="bodyStrong" tabular>연습 {records.length}회</Txt>
          {seconds ? <Txt tone="muted" variant="smallStrong" tabular>· {duration(seconds)}</Txt> : null}
          <Icon name="chevron-right" size={15} color={colors.textMuted} />
        </Pressable>
      ) : null}
      {p.state ? <>
        <Txt variant="bodyStrong" tone="muted" style={styles.center}>{p.state === 'paused' ? '쉬는 중' : '보관 중'}</Txt>
        <ResumePractice owner={owner} practice={p} onDone={pick} />
      </> : <>
        {context ? <View style={{ gap: space.xs, paddingVertical: space.sm }}>
          <View style={styles.actionRow}>
            <Txt variant="eyebrow" tone="muted">{next ? '다음 연습' : '지난 연습'}</Txt>
            <Txt variant="meta" tone="muted">{dayLabel(context.day, context.day.slice(0, 4) !== today.slice(0, 4))} 기록</Txt>
          </View>
          <Txt variant="bodyStrong" numberOfLines={3}>{next || entryLabel(context)}</Txt>
        </View> : null}
        <Button label={first ? '이어서 연습하기' : '첫 기록 남기기'} icon={width < 344 || fontScale > 1.5 ? undefined : first ? 'play' : 'edit-3'}
          onPress={() => first ? show({ kind: 'timer' }) : open()} />
        {annotate ? <View style={styles.actionRow}>
          <Action label={first.focusId ? '집중 메모 추가' : '습관 메모 추가'} onPress={() => open(first)} />
          <Action label="새 기록" onPress={() => open()} />
        </View> : <Action label={first ? '기록 남기기' : '집중 시작'} onPress={() => first ? open() : show({ kind: 'timer' })} />}
      </>}
    </Card>
  );
  return (
    <>
      {missing ? <Txt tone="muted">연결을 확인할 수 없어요.</Txt> : null}
      {!p ? (
        <Card style={local.welcome}>
          <Branch count={0} />
          <Txt variant="heading" style={styles.center}>무엇을 연습해 볼까요?</Txt>
          <NewPractice owner={owner} wish={wish} onDone={pick} />
        </Card>
      ) : (
        <View style={wide ? local.columns : local.stack}>
          {wide ? <View style={styles.flex}>{hero}</View> : hero}
          <View style={[local.stack, wide && styles.flex]}>
            {(!p.state || week) ? <WeekCard key={week?.id ?? anchor} owner={owner} practice={p} log={log} anchor={anchor} item={week}
              edit={weekly} schedule={schedule} history={() => show({ kind: 'weeks' })} select={pick} /> : null}
            {pair.length === 2 ? <Evidence custom={!!choice} reset={() => compare(undefined)} rows={pair} open={open} history={() => show({ kind: 'history' })}
              choose={side => show({ kind: 'compare', side })} /> : null}
            {p.wishId || p.link ? <Connections practice={p} wishes={wishes} edit={() => show({ kind: 'edit', initial: p })} /> : null}
          </View>
        </View>
      )}
      <Sheet visible={!!panel} title={panel?.kind === 'entry' && panel.initial ? '연습 기록' : panel ? titles[panel.kind] : ''} onClose={close}>
        <ScrollView key={panel?.kind} keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }}
          contentContainerStyle={{ paddingBottom: space.sm }}>
          {panel?.kind === 'new' ? <NewPractice owner={owner} wish={panel.wish} onDone={pick} /> : null}
          {panel?.kind === 'choose' ? <>
            {log.practices.map(v => <Row key={v.id} label={v.name} radioChecked={v.id === p?.id}
              icon={v.pinned ? 'bookmark' : 'trending-up'} onPress={() => pick(v.id)}
              detail={v.state ? v.state === 'paused' ? '쉬는 중' : '보관 중' : (log.byPractice.get(v.id)?.length ?? 0) + '회'} />)}
            <Divider />
            <Row label="새 연습" icon="plus" onPress={() => show({ kind: 'new' })} />
          </> : null}
          {panel?.kind === 'actions' ? <PracticeActions owner={owner} practice={panel.initial} onDone={pick}
            edit={() => show({ kind: 'edit', initial: panel.initial })} /> : null}
          {panel?.kind === 'edit' ? <PracticeEditor owner={owner} today={today} practice={panel.initial}
            wishes={wishes} log={log} onDone={pick} /> : null}
          {panel?.kind === 'timer' && p ? <PracticeTimer {...props} next={next} manual={() => open()} /> : null}
          {panel?.kind === 'entry' && p ? <SessionEditor {...props} initial={panel.initial}
            copies={log.copies.filter((v): v is Entry => v.kind === 'entry' && v.id === panel.initial?.id)} /> : null}
          {panel?.kind === 'history' ? <History rows={records} log={log} open={open} /> : null}
          {panel?.kind === 'compare' ? <History rows={records.filter(v => v.id !== pair[1 - panel.side]?.id)}
            log={log} selecting open={v => {
              const other = pair[1 - panel.side];
              if (other) compare(records.indexOf(v) < records.indexOf(other) ? [other.id, v.id] : [v.id, other.id]);
              close();
            }} /> : null}
          {panel?.kind === 'week' ? <WeekEditor owner={owner} draft={panel.draft} log={log}
            today={today} close={close} scheduled={schedule} /> : null}
          {panel?.kind === 'weeks' ? <WeekHistory log={log} edit={weekly} /> : null}
          {panel?.kind === 'schedule' ? <CalendarPicker owner={owner} item={placement ?? panel.item} close={close} /> : null}
        </ScrollView>
      </Sheet>
    </>
  );
}

function Connections({ practice, wishes, edit }: { practice: Practice; wishes?: BucketWish[]; edit: () => void }) {
  const { data: tasks } = useTasks();
  const { data: habits } = useHabits();
  const { link, wishId } = practice;
  const wish = wishes?.find(v => v.id === wishId);
  const habit = link?.kind === 'habit' ? habits?.find(v => v.id === link.id && !v.archived_at) : undefined;
  const task = link?.kind === 'task' ? tasks?.find(v => v.id === link.id) : undefined;
  return (
    <Card style={{ paddingVertical: space.xs }}>
      {wishId ? <Row icon="star" label={wish?.title ?? '버킷리스트를 확인할 수 없어요.'} detail={wish ? '버킷리스트' : '연결 수정'} detailBelow
        onPress={wish ? () => router.navigate({ pathname: '/diary', params: { section: 'bucket', wish: wish.id, at: String(Date.now()) } }) : edit} /> : null}
      {link ? <Row icon="link" label={habit?.name ?? task?.title ?? '연결을 확인할 수 없어요.'}
        detail={habit ? '습관' : task ? '할 일' : '연결 수정'} detailBelow
        onPress={habit ? () => router.push({ pathname: '/habit/[id]', params: { id: habit.id } })
          : task ? () => router.push({ pathname: '/task/[id]', params: { id: task.id } }) : edit} /> : null}
    </Card>
  );
}

const local = StyleSheet.create({
  scroll: { paddingHorizontal: CARD_INSET, paddingBottom: space.xxl, paddingTop: space.xs, gap: CARD_GAP },
  welcome: { width: '100%', alignSelf: 'center', maxWidth: 520, paddingVertical: space.xl, gap: space.lg },
  hero: { gap: space.xs, paddingTop: space.sm, paddingBottom: space.xs },
  counts: { justifyContent: 'center', minHeight: 44 },
  columns: { flexDirection: 'row', gap: space.lg, alignItems: 'flex-start' },
  stack: { gap: CARD_GAP },
});
