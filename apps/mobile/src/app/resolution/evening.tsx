import { router, useLocalSearchParams } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Card, Loading, safeBack, SectionCard, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { DraftField, type DraftFieldHandle } from '@/features/diary/DraftField';
import { useEditDraft, useEditDrafts, useEditDraftsReady, useUnsavedEvening } from '@/features/diary/editDrafts';
import { formatDiaryDay } from '@/features/diary/model';
import * as copy from '@/features/insights/copy';
import { aboutPage, eveningKey, type EveningPage, eveningPage, otherLines } from '@/features/insights/eveningDraft';
import { LineRow } from '@/features/insights/LineRow';
import { activeResolution } from '@/features/insights/model';
import { NoResolution, Saying, SayingScreen } from '@/features/insights/SayingScreen';
import { insights, resolutionLines, resolutionSelection, saveLine } from '@/features/insights/store';
import { useResolutionsReady } from '@/features/insights/useDaily';
import { useSaving } from '@/features/insights/useSaving';
import { useSubmitShortcut } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { saveFailed, showToast } from '@/lib/toast';
import { fontFamily, space, type, useTheme } from '@/theme';

import { parseRecordDate } from '../../../../../packages/shared/recordDate';
import { hasWriting, type ResolutionLine } from '../../../../../packages/shared/resolutionLines';

/** 오늘의 한 줄, or with `?day=YYYY-MM-DD` the one of another day. `line`: one of several of that day. */
export default function EveningRoute() {
  const { account } = useSession();
  const { day, line } = useLocalSearchParams<{ day?: string; line?: string }>();
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  // What was begun before midnight stays with its day.
  const [begun, setBegun] = useState<{ day: string; page: EveningPage }>();
  const list = insights.useValue(), selection = resolutionSelection.useValue(), rows = resolutionLines.useValue(), drafts = useEditDrafts();
  // A day already written opens as itself, even when another day start or time zone has put it ahead of today.
  const asked = typeof day === 'string' && parseRecordDate(day) && (day <= today || rows[day]) ? day : undefined;
  const date = begun?.day ?? asked ?? today;
  const ready = [useResolutionsReady(), useEditDraftsReady()].every(Boolean);
  if (!account || !ready) return <SayingScreen title={copy.eveningTitle}><Loading /></SayingScreen>;
  const page = begun?.page ?? eveningPage(date, rows[date], drafts, activeResolution(list, selection)?.id, asked && line);
  if (!page) return <SayingScreen title={copy.eveningTitle}><NoResolution target={{ selection }} /></SayingScreen>;
  return <Evening key={account.id + date + page.slot} day={date} past={date !== today} page={page} others={otherLines(rows[date], page)}
    saying={list.find(item => item.id === page.resolutionId)?.text} onBegin={() => { if (!begun) setBegun({ day: date, page }); }} />;
}

function Evening({ day, past, page, others, saying, onBegin }: {
  day: string; past: boolean; page: EveningPage; others: ResolutionLine[]; saying?: string; onBegin: () => void;
}) {
  const { colors } = useTheme();
  const situation = useRef<DraftFieldHandle>(null), action = useRef<DraftFieldHandle>(null);
  const { before, slot, resolutionId } = page;
  const saved = { situation: before?.situation ?? '', action: before?.action ?? '' }, savedMode = before?.kept === false ? 'missed' : 'kept';
  const texts = useRef(saved);
  const [filled, setFilled] = useState(hasWriting(before));
  const [mode, setMode] = useState<'kept' | 'missed'>(page.kept ? 'kept' : 'missed');
  // Which 다짐, which line and 나는 or 다음엔 wait with the unsaved words they belong to.
  const { open: openAbout, typed: typedAbout, finish: finishAbout } = useEditDraft(ignore);
  useLayoutEffect(() => { openAbout(eveningKey(day, slot, 'about'), ''); }, [openAbout, day, slot]);
  const begin = (as: typeof mode) => {
    const same = texts.current.situation === saved.situation && texts.current.action === saved.action && as === savedMode;
    typedAbout(same ? '' : aboutPage(page, as === 'kept'));
    if (!same) onBegin();
  };
  const note = (blank: 'situation' | 'action', text: string) => {
    texts.current = { ...texts.current, [blank]: text };
    setFilled(hasWriting(texts.current));
    begin(mode);
  };
  const unsaved = useUnsavedEvening(day);
  const other = mode === 'kept' ? 'missed' : 'kept';
  const { saving, run } = useSaving();

  const save = async () => {
    const boxes = [situation.current, action.current], written = texts.current;
    if (!canSave || boxes.some(box => !box || box.from() === null)) return;
    let undo: Awaited<ReturnType<typeof saveLine>> | undefined;
    if (!await run(async () => { undo = await saveLine(day, before, { resolutionId, ...written, kept: mode === 'kept' }); })) return;
    haptic.success();
    boxes.forEach(box => box?.finish());
    finishAbout();
    if (hasWriting(written)) showToast(copy.written, { why: 'unseen' });
    else showToast(copy.cleared, { actionLabel: '실행 취소', onAction: () => { undo?.().catch(saveFailed); } });
    if (situation.current) safeBack();
  };
  const canSave = !saving && (filled || !!before);
  useSubmitShortcut(() => void save(), { canSubmit: canSave });
  const input = {
    multiline: true, editable: !saving, scrollEnabled: false, placeholderTextColor: colors.textFaint,
    style: [styles.input, { color: colors.text, borderBottomColor: colors.control }],
  };

  return (
    <SayingScreen title={copy.eveningTitle} footer={<>
      <Button label={copy.writeDown} disabled={!canSave} onPress={() => void save()} />
      {before ? null : <Txt variant="small" tone="faint" style={styles.center}>{copy.mayClose}</Txt>}
    </>}>
      {saying ? <Saying text={saying} muted /> : null}
      <Txt variant="heading">{past ? copy.pastAsk : copy.eveningAsk}</Txt>
      <Card style={styles.card}>
        <View style={styles.line}>
          <DraftField ref={situation} draftKey={eveningKey(day, slot, 'situation')} saved={saved.situation} onText={text => note('situation', text)} {...input}
            accessibilityLabel={copy.situationLabel} placeholder={copy.situationHint} />
          <Txt style={styles.word}>{copy.when}</Txt>
        </View>
        <View style={[styles.line, styles.top]}>
          <Txt style={styles.word}>{copy.lead[mode]}</Txt>
          <DraftField ref={action} draftKey={eveningKey(day, slot, 'action')} saved={saved.action} onText={text => note('action', text)} {...input}
            accessibilityLabel={copy.actionLabel[mode]} placeholder={copy.actionHint[mode]} />
        </View>
        <Pressable accessibilityRole="button" disabled={saving} onPress={() => { haptic.tap(); setMode(other); begin(other); }}
          style={({ pressed }) => [styles.switch, pressed && { opacity: 0.6 }]}>
          <Txt variant="small" tone="muted">{copy.switchTo[other]}</Txt>
        </Pressable>
      </Card>
      {others.length ? (
        <SectionCard flush title={copy.sameDay}>
          {others.map(line => <LineRow key={line.id} day={day} line={line} />)}
        </SectionCard>
      ) : null}
      {unsaved && !past ? (
        <Pressable accessibilityRole="button" onPress={() => { haptic.tap(); router.push({ pathname: '/resolution/evening', params: { day: unsaved } }); }}
          style={({ pressed }) => [styles.switch, pressed && { opacity: 0.6 }]}>
          <Txt variant="small" style={{ color: colors.accentText }}>
            {formatDiaryDay(Temporal.PlainDate.from(unsaved), Temporal.PlainDate.from(day))} · {copy.leftUnsaved}
          </Txt>
        </Pressable>
      ) : null}
    </SayingScreen>
  );
}

const ignore = () => {};

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  card: { gap: space.md },
  line: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  top: { alignItems: 'flex-start' },
  word: { paddingVertical: space.sm },
  input: {
    ...(type.body as object), fontFamily, flex: 1, minWidth: 0, minHeight: 40, paddingHorizontal: 0, paddingVertical: space.sm, borderBottomWidth: 1,
  },
  switch: { minHeight: 44, justifyContent: 'center' },
});
