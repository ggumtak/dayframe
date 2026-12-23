import { router, useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BackHandler, ScrollView, type ScrollViewInstance, View } from 'react-native';

import { Button, Card, Header, IconButton, Loading, Screen, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { AssistantButton } from '@/features/ai/assistantSource';
import { weekdayOrder } from '@/features/habits/schedule';
import { useAddShortcut, useScreenFocused } from '@/features/keyboard';
import { getPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { allTicked } from '@/features/skin/allTicked';
import * as copy from '@/features/skin/copy';
import { blank, Editor } from '@/features/skin/Editor';
import { DayPicker, days, Fold, Reader, styles, Week } from '@/features/skin/Reader';
import { checksOf, fileOf, type Routine, saveTicked, type SkinBook, skinDay, skinPrefix, toggle, toggleAll } from '@/features/skin/state';
import { accessSkin, onRecordChange, retrySkin, skinSnapshot } from '@/features/sync/storage';
import { useLogicalTodayKey, useMinute } from '@/lib/clock';
import { deviceTimeZone, logicalToday, Temporal } from '@/lib/dates';
import { CARD_GAP, CARD_INSET, space, useTheme } from '@/theme';

export type SkinEdit = { owner: string; base?: Routine; doc: Routine };
type Props = { switcher: ReactNode; edit?: SkinEdit; onEdit: (edit?: SkinEdit) => void };

export default function SkinView(props: Props) {
  const { account } = useSession();
  return account ? <Skin key={account.id} owner={account.id} {...props} /> : <Screen>{props.switcher}<Loading /></Screen>;
}

function Skin({ owner, switcher, edit: draft, onEdit }: Props & { owner: string }) {
  const focused = useScreenFocused();
  const edit = draft?.owner === owner ? draft : undefined;
  const open = (value?: Omit<SkinEdit, 'owner'>) => onEdit(value && { ...value, owner });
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

  const { dayStartHour, startOfWeek } = usePersonalPrefs();
  const date = useLogicalTodayKey(dayStartHour);
  const now = skinDay(Temporal.Instant.fromEpochMilliseconds(useMinute() * 60000).toZonedDateTimeISO(deviceTimeZone()), dayStartHour);
  const [selected, set] = useState<{ date: string; day: number; week?: boolean }>();
  useFocusEffect(useCallback(() => () => set(undefined), []));
  const choice = selected?.date === date ? selected : undefined;
  const day = choice?.day ?? now.index;
  const order = weekdayOrder(startOfWeek).map(d => d - 1);
  const week = choice?.week;
  const [detailed, showDetails] = useState(false);
  const [error, report] = useState('');
  const { colors } = useTheme();
  const scroll = useRef<ScrollViewInstance>(null);
  const pick = (day: number, week = false) => {
    showDetails(false);
    set({ date, day, week });
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  useEffect(() => {
    if (!focused || edit || (!week && day === now.index)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { showDetails(false); set(undefined); return true; });
    return () => sub.remove();
  }, [focused, edit, week, day, now.index]);

  // With the steps the 모두 완료 box ticked, so the same box can take back those and no others.
  const change = async (edit: (current: SkinBook, ticked: string[]) => { book: SkinBook; ticked: string[] }) => {
    report('');
    try {
      await allTicked.getWhenReady().catch(() => null);
      await saveTicked(allTicked, owner, date, write => accessSkin(owner, current => {
        if (day !== now.index || date !== logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString()) return current;
        return write(current);
      }), edit);
    } catch {
      report(copy.SAVE_ERROR);
    }
  };
  // One ticked by hand is not the box's own.
  function check(id?: string) {
    void change((current, ticked) => ({ book: toggle(current, date, id), ticked: ticked.filter(step => step !== id) }));
  }
  function checkAll(half: number, steps: string[]) {
    void change((current, ticked) => {
      const next = toggleAll(current, date, steps, ticked);
      return { book: next.book, ticked: ticked.filter(id => !steps.includes(id)).concat(next.ticked) };
    });
  }

  const file = book && fileOf(book);
  const doc = file?.document;
  const heading = week ? copy.WEEK : copy.SKIN_LABEL;
  const back = week || day !== now.index;
  const versions = [...(file?.previous ? [file.previous] : []), ...file?.copies ?? []];
  const create = () => open({ doc: blank() });
  useAddShortcut(book && !doc && !edit ? create : undefined);
  if (edit && book) return <Screen><Editor owner={owner} base={edit.base} doc={edit.doc}
    onDraft={doc => open({ base: edit.base, doc })} close={() => open(undefined)}
    saved={conflict => {
      open(undefined);
      report(conflict ? copy.CONFLICT : '');
      set(undefined);
    }} /></Screen>;

  return <Screen>
    <Header title={heading} subtitle={week ? undefined : days[day] + copy.WEEKDAY_SUFFIX}
      left={back ? <IconButton label={copy.BACK_TO_TODAY} name="arrow-left" onPress={() => pick(now.index)} /> : undefined}
      right={<View style={styles.row}>
        {doc && day === now.index && <IconButton name="edit-2" label={copy.EDIT_ROUTINE} color={colors.textMuted} onPress={() => open({ base: doc, doc })} />}
        <AssistantButton />
        <IconButton label={copy.SETTINGS_LABEL} name="settings" color={colors.textMuted} onPress={() => router.push('/settings')} />
      </View>} />
    {switcher}
    <ScrollView ref={scroll} contentContainerStyle={{ padding: CARD_INSET, gap: CARD_GAP, paddingBottom: space.xxl }}>
      {!book ? book === null || failed ? <Card style={styles.stack}>
        <Txt accessibilityRole="alert">{copy.PROTECTED_ERROR}</Txt>
        <Button label={copy.RETRY} kind="secondary" onPress={() => { fail(false); retrySkin(owner); retry(n => n + 1); }} />
      </Card> : <Loading /> : !doc ? <Card style={styles.stack}>
        <Txt variant="heading">{copy.EMPTY_TITLE}</Txt>
        <Txt tone="muted">{copy.EMPTY_HINT}</Txt>
        <Button label={copy.CREATE} icon="edit-2" onPress={create} />
      </Card> : <>
        {error ? <Txt accessibilityRole="alert" tone="danger">{error}</Txt> : null}
        {week ? <Week order={order} checks={checksOf(book, date)} doc={doc} today={now.index} pick={pick} /> : <>
          <DayPicker order={order} today={now.index} day={day} pick={pick} />
          <View style={styles.wrap}>
            <Txt variant="smallStrong" tone="muted" style={styles.flex}>{day === now.index ? copy.TODAY : copy.READ_ONLY}</Txt>
            <Button label={copy.WEEK} icon="calendar" kind="ghost" onPress={() => pick(day, true)} />
            <Button label={detailed ? copy.LESS : copy.DETAILS} kind="ghost" onPress={() => showDetails(!detailed)} />
          </View>
          <Reader doc={doc} checks={checksOf(book, date)} today={now.index} day={day} half={now.half} detailed={detailed} toggle={check} toggleAll={checkAll} />
          {detailed && day === now.index && versions.length > 0 && <Fold title={copy.ARCHIVE + ' · ' + versions.length}>
            {versions.map((version, i) => <View key={i} style={styles.stack}>
              <Txt variant="smallStrong" tone="muted">{!i && file?.previous ? copy.PREVIOUS : copy.OTHER_VERSION + ' ' + (i + 1)}</Txt>
              <Txt>{version.title}</Txt>
              <Button label={copy.EDIT_VERSION} kind="secondary" onPress={() => open({ base: doc, doc: version })} />
            </View>)}
          </Fold>}
        </>}
      </>}
    </ScrollView>
  </Screen>;
}
