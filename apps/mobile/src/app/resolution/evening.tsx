import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Card, Loading, safeBack, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { DraftField, type DraftFieldHandle } from '@/features/diary/DraftField';
import { useEditDraft, useUnsavedEvening } from '@/features/diary/editDrafts';
import { formatDiaryDay } from '@/features/diary/model';
import * as copy from '@/features/insights/copy';
import { activeResolution } from '@/features/insights/model';
import { NoResolution, Saying, SayingScreen } from '@/features/insights/SayingScreen';
import { insights, resolutionLines, resolutionSelection, saveLine } from '@/features/insights/store';
import { useResolutionsReady } from '@/features/insights/useDaily';
import { useSubmitShortcut } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { fontFamily, space, type, useTheme } from '@/theme';

import { parseRecordDate } from '../../../../../packages/shared/recordDate';
import { hasWriting, MAX_LINE_CHARS, type ResolutionLine } from '../../../../../packages/shared/resolutionLines';

/** 오늘의 한 줄, or with `?day=YYYY-MM-DD` the one of an earlier day. */
export default function EveningRoute() {
  const { account } = useSession();
  const { day } = useLocalSearchParams<{ day?: string }>();
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  // What was begun before midnight stays with its day.
  const [begun, setBegun] = useState<string>();
  const date = typeof day === 'string' && parseRecordDate(day) && day <= today ? day : begun ?? today;
  const list = insights.useValue(), selection = resolutionSelection.useValue(), line = resolutionLines.useValue()[date];
  const ready = useResolutionsReady();
  if (!account || !ready) return <SayingScreen title={copy.eveningTitle}><Loading /></SayingScreen>;
  // A line stays with the 다짐 it was written for.
  const written = hasWriting(line) ? line : undefined;
  const id = written?.resolutionId ?? activeResolution(list, selection)?.id;
  if (!id) return <SayingScreen title={copy.eveningTitle}><NoResolution target={{ selection }} /></SayingScreen>;
  return <Evening key={account.id + date} day={date} past={date !== today} resolutionId={id} written={written}
    saying={list.find(item => item.id === id)?.text} onBegin={setBegun} />;
}

function Evening({ day, past, resolutionId, written, saying, onBegin }: {
  day: string; past: boolean; resolutionId: string; written?: ResolutionLine; saying?: string; onBegin: (day: string) => void;
}) {
  const { colors } = useTheme();
  const situation = useRef<DraftFieldHandle>(null), action = useRef<DraftFieldHandle>(null);
  const texts = useRef({ situation: '', action: '' });
  const [filled, setFilled] = useState(false);
  const saved = { situation: written?.situation ?? '', action: written?.action ?? '' };
  const note = (blank: 'situation' | 'action', text: string) => {
    texts.current[blank] = text;
    setFilled(hasWriting(texts.current));
    if (text !== saved[blank]) onBegin(day);
  };
  // 나는 or 다음엔 waits with the unsaved words it belongs to.
  const [mode, setMode] = useState<'kept' | 'missed'>('kept');
  const showMode = useCallback((text: string) => setMode(text === 'missed' ? 'missed' : 'kept'), []);
  const { open: openMode, typed: typedMode, finish: finishMode } = useEditDraft(showMode);
  const savedMode = written?.kept === false ? 'missed' : 'kept';
  useLayoutEffect(() => { openMode(`evening:${day}:mode`, savedMode); }, [openMode, day, savedMode]);
  const unsaved = useUnsavedEvening(day);
  const other = mode === 'kept' ? 'missed' : 'kept';

  const save = () => {
    const from = { situation: situation.current?.from(), action: action.current?.from() };
    if (typeof from.situation !== 'string' || typeof from.action !== 'string') return;
    const undo = saveLine(day, { resolutionId, ...texts.current, kept: mode === 'kept' }, { situation: from.situation, action: from.action });
    haptic.success();
    situation.current?.finish();
    action.current?.finish();
    finishMode();
    if (hasWriting(texts.current)) showToast(copy.written, { why: 'unseen' });
    else showToast(copy.cleared, { actionLabel: '실행 취소', onAction: () => { undo(); } });
    safeBack();
  };
  const canSave = filled || !!written;
  useSubmitShortcut(save, { canSubmit: canSave });
  const input = {
    multiline: true, scrollEnabled: false, placeholderTextColor: colors.textFaint,
    style: [styles.input, { color: colors.text, borderBottomColor: colors.control }],
  };

  return (
    <SayingScreen title={copy.eveningTitle} footer={<>
      <Button label={copy.writeDown} disabled={!canSave} onPress={save} />
      {written ? null : <Txt variant="small" tone="faint" style={styles.center}>{copy.mayClose}</Txt>}
    </>}>
      {saying ? <Saying text={saying} muted /> : null}
      <Txt variant="heading">{past ? copy.pastAsk : copy.eveningAsk}</Txt>
      <Card style={styles.card}>
        <View style={styles.line}>
          <DraftField ref={situation} draftKey={`evening:${day}:situation`} saved={saved.situation} onText={text => note('situation', text)} {...input}
            maxLength={Math.max(MAX_LINE_CHARS, saved.situation.length)} accessibilityLabel={copy.situationLabel} placeholder={copy.situationHint} />
          <Txt style={styles.word}>{copy.when}</Txt>
        </View>
        <View style={[styles.line, styles.top]}>
          <Txt style={styles.word}>{copy.lead[mode]}</Txt>
          <DraftField ref={action} draftKey={`evening:${day}:action`} saved={saved.action} onText={text => note('action', text)} {...input}
            maxLength={Math.max(MAX_LINE_CHARS, saved.action.length)} accessibilityLabel={copy.actionLabel[mode]} placeholder={copy.actionHint[mode]} />
        </View>
        <Pressable accessibilityRole="button" onPress={() => { haptic.tap(); setMode(other); typedMode(other); onBegin(day); }}
          style={({ pressed }) => [styles.switch, pressed && { opacity: 0.6 }]}>
          <Txt variant="small" tone="muted">{copy.switchTo[other]}</Txt>
        </Pressable>
      </Card>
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
