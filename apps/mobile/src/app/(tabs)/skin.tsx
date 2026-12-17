import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BackHandler, ScrollView, type ScrollViewInstance, View } from 'react-native';

import { Button, Card, Header, IconButton, Loading, Screen, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { useScreenContext, useScreenFocused } from '@/features/keyboard';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { Editor } from '@/features/skin/Editor';
import { days, Fold, Reader, styles, Week } from '@/features/skin/Reader';
import { checksOf, fileOf, type Routine, skinDay, skinPrefix, toggle } from '@/features/skin/state';
import { accessSkin, onRecordChange, retrySkin, skinSnapshot } from '@/features/sync/storage';
import { useLogicalTodayKey, useMinute } from '@/lib/clock';
import { deviceTimeZone, logicalToday, Temporal } from '@/lib/dates';
import { useTabScrollTop } from '@/lib/tabScroll';
import { CARD_GAP, CARD_INSET, space, useTheme } from '@/theme';

export default function SkinTab() {
  const { account } = useSession();
  return account ? <Skin key={account.id} owner={account.id} /> : null;
}

function Skin({ owner }: { owner: string }) {
  const focused = useScreenFocused();
  useScreenContext('skin', focused);
  useAssistantSource(focused, { screen: 'skin' });
  const read = useCallback(() => skinSnapshot(owner), [owner]);
  const subscribe = useCallback((notify: () => void) => onRecordChange(skinPrefix(owner), notify), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (book !== undefined) return;
    let live = true;
    void accessSkin(owner).catch(() => { if (live) fail(true); });
    return () => { live = false; };
  }, [owner, book, attempt]);

  const { dayStartHour } = usePersonalPrefs();
  const date = useLogicalTodayKey(dayStartHour);
  const now = skinDay(Temporal.Instant.fromEpochMilliseconds(useMinute() * 60000).toZonedDateTimeISO(deviceTimeZone()), dayStartHour);
  const [selected, set] = useState<{ date: string; period: number; day: number; half: number; week?: boolean }>();
  useFocusEffect(useCallback(() => () => set(undefined), []));
  const choice = selected?.date === date && selected.period === now.half ? selected : undefined;
  const day = choice?.day ?? now.index;
  const half = choice?.half ?? now.half;
  const week = choice?.week;
  const [edit, open] = useState<{ base?: Routine; initial?: Routine }>();
  const [error, report] = useState('');
  const { colors } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  useTabScrollTop('skin', scroll);
  const pick = (day: number, half: number, week = false) => {
    set({ date, period: now.half, day, half, week });
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  useEffect(() => {
    if (!focused || edit || (!week && day === now.index)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { set(undefined); return true; });
    return () => sub.remove();
  }, [focused, edit, week, day, now.index]);

  function check(id?: string) {
    report('');
    void accessSkin(owner, current => {
      if (day !== now.index || date !== logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString()) return current;
      return toggle(current, date, id);
    }).catch(() => report('저장하지 못했어요. 다시 시도해 주세요.'));
  }

  const file = book && fileOf(book);
  const doc = file?.document;
  const heading = week ? '일주일' : day !== now.index ? days[day] + '요일' : '피부';
  const back = week || day !== now.index;
  const versions = [...(file?.previous ? [file.previous] : []), ...file?.copies ?? []];
  if (edit) return <Screen><Editor owner={owner} base={edit.base} initial={edit.initial} close={() => open(undefined)}
    saved={conflict => {
      open(undefined);
      report(conflict ? '다른 곳에서 수정되어 내 편집을 보관본에 저장했어요.' : '');
      set(undefined);
    }} /></Screen>;

  return <Screen>
    <Header title={heading} subtitle={back ? undefined : days[day] + '요일'}
      left={back ? <IconButton label="오늘로" name="arrow-left" onPress={() => pick(now.index, now.half)} /> : undefined}
      right={<View style={styles.row}>
        {doc && day === now.index && <IconButton name="edit-2" label="루틴 편집" color={colors.textMuted} onPress={() => open({ base: doc, initial: doc })} />}
        <AssistantButton />
        <IconButton label="설정" name="settings" color={colors.textMuted} onPress={() => router.push('/settings')} />
      </View>} />
    <ScrollView ref={scroll} contentContainerStyle={{ padding: CARD_INSET, gap: CARD_GAP, paddingBottom: space.xxl }}>
      {!book ? book === null || failed ? <Card style={styles.stack}>
        <Txt accessibilityRole="alert">피부 루틴을 읽을 수 없어 원본을 보호하고 있어요.</Txt>
        <Button label="다시 시도" kind="secondary" onPress={() => { fail(false); retrySkin(owner); retry(n => n + 1); }} />
      </Card> : <Loading /> : !doc ? <Card style={styles.stack}>
        <Txt variant="heading">나의 피부 루틴</Txt>
        <Txt tone="muted">Claude 연동으로 채우거나 직접 써요.</Txt>
        <Button label="직접 작성" icon="edit-2" onPress={() => open({})} />
      </Card> : <>
        {error ? <Txt accessibilityRole="alert" tone="danger">{error}</Txt> : null}
        {week ? <Week doc={doc} today={now.index} pick={pick} /> : <>
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <Txt variant="bodyStrong" tone="muted">{day === now.index ? '오늘' : '읽기 전용'}</Txt>
            <Button label="일주일" icon="calendar" kind="ghost" onPress={() => pick(day, half, true)} />
          </View>
          <Reader doc={doc} checks={checksOf(book, date)} today={now.index} day={day} half={half} pick={pick} toggle={check} />
          {day === now.index && versions.length > 0 && <Fold title={'보관본 · ' + versions.length}>
            {versions.map((version, i) => <View key={i} style={styles.stack}>
              <Txt variant="smallStrong" tone="muted">{!i && file?.previous ? '이전 버전' : '다른 버전 ' + (i + 1)}</Txt>
              <Txt>{version.title}</Txt>
              <Button label="열어서 편집" kind="secondary" onPress={() => open({ base: doc, initial: version })} />
            </View>)}
          </Fold>}
        </>}
      </>}
    </ScrollView>
  </Screen>;
}
