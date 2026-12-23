import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { MonthCalendar } from '@/components/MonthCalendar';
import { Button, Chip, Row, Sheet, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { useParsedPreference, writePreference } from '@/features/settings/accountPreferences';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { DamagedRecord } from '@/features/sync/records';
import type { PlainDate } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import {
  buildDiaryFile, COPY_LIMIT, countText, currentPeriod, diaryStartPreference, emptyMessage, handoffFileName, LONG_DIARY,
  moveRangeEnd, type Period, periodOptions, periodRange, type Range, readDiaryStart, selectDays, unreadableIn, unreadableText,
} from './handoff';
import { saveDiaryFile } from './handoffFile';
import { parsePlainDate } from './model';
import { readyDiary, type ReadyDiary } from './store';

type Picking = 'start' | 'from' | 'to';
const PICK_TITLES: Record<Picking, string> = { start: '관찰일기 시작일', from: '담을 첫날', to: '담을 마지막 날' };
const UNREADABLE = {
  failed: '일기를 불러오지 못해서 아무것도 넘기지 않았어요.',
  damaged: '저장된 일기 일부를 읽지 못해 복사나 저장을 하지 않았어요. 앱이 지운 것은 없어요.',
};
type Unreadable = keyof typeof UNREADABLE;
const whyUnreadable = (error: unknown): Unreadable => error instanceof DamagedRecord ? 'damaged' : 'failed';
const dateLabel = (iso: string) => {
  const date = parsePlainDate(iso);
  return date ? `${date.year}년 ${date.month}월 ${date.day}일` : iso;
};
// The save screen can outlive this sheet. One file at a time.
let handing = false;

/** Reads the diary again, builds the text once and lets go of it. `diary` is what the sheet should now count. */
async function handOver(action: 'copy' | 'save', { flush, start, range, dayStartHour }: {
  flush: () => void; start: string; range: Range; dayStartHour: number;
}): Promise<{ done: boolean; diary?: ReadyDiary | Unreadable }> {
  if (handing) return { done: false };
  handing = true;
  const owner = claimedAccountId();
  const assertCurrent = () => { if (claimedAccountId() !== owner) throw new Error('changed'); };
  let diary: ReadyDiary | undefined;
  try {
    flush();
    try {
      diary = await readyDiary();
      assertCurrent();
    } catch (error) {
      const why = whyUnreadable(error);
      showToast(UNREADABLE[why], { tone: 'error' });
      return { done: false, diary: why };
    }
    const days = selectDays(diary.map, start, range);
    if (!days.length) return { done: false, diary };
    const missing = unreadableIn(diary.unreadable, range);
    const missed = missing.length ? '\n' + unreadableText(missing.length, true) : '';
    const file = buildDiaryFile(days, start, dayStartHour, missing);
    if (action === 'copy') {
      if (file.text.length > COPY_LIMIT) {
        showToast('기록이 길어서 복사할 수 없어요. 파일로 저장해 주세요.', { why: 'blocked' });
        return { done: false, diary };
      }
      const Clipboard = await import('expo-clipboard');
      if (!await Clipboard.setStringAsync(file.text, { android: { isSensitive: true } })) throw new Error('clipboard');
      showToast('복사했어요. AI 채팅에 붙여 넣어 주세요.' + missed, { why: 'unseen' });
    } else {
      if (!await saveDiaryFile(handoffFileName(days), file, assertCurrent)) return { done: false, diary };
      showToast('파일을 저장했어요. AI 채팅에 첨부해 주세요.' + missed, { why: 'unseen' });
    }
    return { done: true, diary };
  } catch {
    showToast(action === 'copy' ? '복사하지 못했습니다.' : '파일을 저장하지 못했어요. 다시 시도해 주세요.', { tone: 'error' });
    return { done: false, diary };
  } finally {
    handing = false;
  }
}

/** 'AI랑 같이 읽기': her diary as one text, handed over only by the two buttons here. */
export function HandoffSheet({ visible, onClose, today, flush }: {
  visible: boolean; onClose: () => void; today: PlainDate; flush: () => void;
}) {
  const [picking, setPicking] = useState<Picking | null>(null);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setPicking(null);
  }
  return (
    <Sheet visible={visible} onClose={onClose} onBack={picking ? () => setPicking(null) : undefined} title={picking ? PICK_TITLES[picking] : 'AI랑 같이 읽기'}>
      {visible ? <Handoff today={today} flush={flush} onClose={onClose} picking={picking} setPicking={setPicking} /> : null}
    </Sheet>
  );
}

function Handoff({ today, flush, onClose, picking, setPicking }: {
  today: PlainDate; flush: () => void; onClose: () => void;
  picking: Picking | null; setPicking: (next: Picking | null) => void;
}) {
  const todayIso = today.toString();
  const start = useParsedPreference(diaryStartPreference, readDiaryStart);
  const { dayStartHour } = usePersonalPrefs();
  const [chosen, setChosen] = useState<Period | null>(null);
  const [custom, setCustom] = useState<Required<Range> | null>(null);
  const [diary, setDiary] = useState<ReadyDiary | Unreadable | null>(null);
  const [busy, setBusy] = useState<'copy' | 'save' | null>(null);

  // Read once per opening; each button reads again, so nothing typed meanwhile is missed.
  useEffect(() => {
    let active = true;
    flush();
    readyDiary().then(value => { if (active) setDiary(value); }, error => { if (active) setDiary(whyUnreadable(error)); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const period = currentPeriod(chosen, start);
  const loaded = diary && typeof diary === 'object' ? diary.map : null;
  const first = loaded ? Object.keys(loaded).sort()[0] : undefined;
  const customRange = custom ?? { from: first && first < todayIso ? first : todayIso, to: todayIso };
  const range = periodRange(period, start, todayIso, customRange);
  const days = loaded ? selectDays(loaded, start, range) : [];
  const chars = countText(days);
  const missing = diary && typeof diary === 'object' ? unreadableIn(diary.unreadable, range).length : 0;

  const hand = async (action: 'copy' | 'save') => {
    setBusy(action);
    const result = await handOver(action, { flush, start, range, dayStartHour });
    if (result.diary) setDiary(result.diary);
    setBusy(null);
    if (result.done) onClose();
  };

  const chooseStart = (value: string) => {
    haptic.tap();
    setPicking(null);
    writePreference(diaryStartPreference, value).catch(() => showToast('관찰일기 시작일을 저장하지 못했어요.', { tone: 'error' }));
  };

  if (picking) {
    const selected = parsePlainDate(picking === 'start' ? start : customRange[picking]);
    return (
      <>
        <ScrollView style={{ flexShrink: 1 }}>
          <MonthCalendar key={picking} initial={selected ?? today} selected={selected} today={today} max={today}
            onSelect={day => {
              if (picking === 'start') return chooseStart(day.toString());
              setCustom(moveRangeEnd(customRange, picking, day.toString()));
              setPicking(null);
            }} />
        </ScrollView>
        <View style={styles.actions}>
          {picking === 'start' && start ? (
            <Button label="시작일 없애기" kind="ghost" onPress={() => chooseStart('')} style={{ flex: 1 }} />
          ) : null}
          <Button label="뒤로" kind="secondary" onPress={() => setPicking(null)} style={{ flex: 1 }} />
        </View>
      </>
    );
  }

  const nothing = !diary || (!!loaded && !days.length);
  return (
    <>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.content}>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {periodOptions(start).map(option => (
            <Chip key={option.value} radio label={option.label} selected={period === option.value} style={{ minHeight: 40 }}
              onPress={() => { haptic.tap(); setChosen(option.value); }} />
          ))}
        </View>
        <View>
          {period === 'custom' ? (
            <>
              <Row label={PICK_TITLES.from} detail={dateLabel(customRange.from)} onPress={() => setPicking('from')} />
              <Row label={PICK_TITLES.to} detail={dateLabel(customRange.to)} onPress={() => setPicking('to')} />
            </>
          ) : null}
          <Row label={PICK_TITLES.start} detail={start ? dateLabel(start) : '정하지 않음'} onPress={() => setPicking('start')} />
        </View>
        <View style={styles.count} accessibilityLiveRegion="polite">
          {typeof diary === 'string' ? <Txt variant="small">{UNREADABLE[diary]}</Txt>
            : loaded && days.length ? <Txt variant="bodyStrong" tabular>{`${days.length}일 · ${chars.toLocaleString('ko-KR')}자`}</Txt>
            : loaded && !missing ? <Txt variant="small">{emptyMessage(loaded, period, start)}</Txt> : null}
          {missing ? <Txt variant="small">{unreadableText(missing)}</Txt> : null}
          {chars > LONG_DIARY ? (
            <Txt variant="small">기록이 길어 AI가 일부만 읽을 수 있어요. 기간을 1~2개월로 줄여 보세요.</Txt>
          ) : null}
        </View>
        <View style={{ gap: space.xs }}>
          <Txt variant="small" tone="muted">우정잉 일기 기록은 포함되지 않아요.</Txt>
          <Txt variant="small" tone="muted">노트 사진은 파일과 함께, 많으면 몇 장씩 나눠 올려 주세요.</Txt>
        </View>
      </ScrollView>
      <View style={styles.actions}>
        <Button label="복사하기" kind="secondary" loading={busy === 'copy'} disabled={nothing || !!busy}
          onPress={() => void hand('copy')} style={styles.action} />
        <Button label="파일로 저장" loading={busy === 'save'} disabled={nothing || !!busy}
          onPress={() => void hand('save')} style={styles.action} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.md, paddingBottom: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  count: { gap: space.xs, minHeight: 24 },
  actions: { flexDirection: 'row', gap: space.sm, paddingTop: space.md },
  action: { flex: 1, paddingHorizontal: space.md },
});
