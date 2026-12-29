import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Card, Loading, safeBack, SectionCard, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { formatDiaryDay } from '@/features/diary/model';
import * as copy from '@/features/insights/copy';
import { DraftBox } from '@/features/insights/DraftBox';
import { useDraftVoice, VoiceFooter } from '@/features/insights/DraftVoice';
import { DraftsUnread } from '@/features/insights/DraftsUnread';
import { LineRow } from '@/features/insights/LineRow';
import { LostDrafts } from '@/features/insights/LostDrafts';
import { activeResolution } from '@/features/insights/model';
import { NoResolution, Saying, SayingScreen } from '@/features/insights/SayingScreen';
import { insights, resolutionLines, resolutionSelection, saveLine } from '@/features/insights/store';
import { useResolutionsReady } from '@/features/insights/useDaily';
import { Settled } from '@/features/insights/useSaving';
import { useDraft, useDrafts, useDraftsReady } from '@/features/insights/writingDrafts';
import { type EveningDraft, type EveningPage, eveningPage, goneFrom, isOrphan, lastUnsavedEvening, otherLines, targetOf } from '@/features/insights/writingDraftsModel';
import { useSubmitShortcut } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { stillListening, useVoiceBusy, voice } from '@/features/voice/useVoice';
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
  // What was begun stays, past midnight too, until this screen is sent to another line (there is only one of it).
  const [begun, setBegun] = useState<{ route: string; page: EveningPage }>();
  const route = [day, line].join(), list = insights.useValue(), gone = goneFrom(list);
  // Its 다짐 deleted meanwhile: `LostDrafts` has what was written, and nothing is saved under it.
  const going = begun?.route === route && !isOrphan(begun.page.saved, gone) ? begun : undefined;
  if (begun && !going) setBegun(undefined);
  const selection = resolutionSelection.useValue(), rows = resolutionLines.useValue(), drafts = useDrafts();
  // A day already written opens as itself, even when another day start or time zone has put it ahead of today.
  const asked = typeof day === 'string' && parseRecordDate(day) && (day <= today || rows[day]) ? day : undefined;
  const date = going?.page.saved.day ?? asked ?? today;
  const ready = [useResolutionsReady(), useDraftsReady()].every(Boolean);
  const wait = <SayingScreen title={copy.eveningTitle}><DraftsUnread /><Loading /></SayingScreen>;
  if (!account || !ready) return wait;
  const page = going?.page ?? eveningPage(date, rows[date], drafts, activeResolution(list, selection)?.id, asked && line, gone);
  if (!page) return <SayingScreen title={copy.eveningTitle}><LostDrafts /><NoResolution target={{ selection }} /></SayingScreen>;
  // What is shown above the boxes is what they are saved under: another choice opens another page until writing has begun.
  const { resolutionId } = page.left ?? page.saved;
  return (
    <Settled key={[account.id, route, date].join()} target={targetOf(page.key)} wait={wait}>
      <Evening key={[page.key, resolutionId, ...page.saved.before?.ids ?? []].join()} past={date !== today} page={page} others={otherLines(rows[date], page)}
        saying={list.find(item => item.id === resolutionId)?.text} onBegin={() => { if (!going) setBegun({ route, page }); }} onRetire={() => setBegun(undefined)} />
    </Settled>
  );
}

const BLANKS = ['situation', 'action'] as const;

function Evening({ past, page, others, saying, onBegin, onRetire }: {
  past: boolean; page: EveningPage; others: ResolutionLine[]; saying?: string; onBegin: () => void; onRetire: () => void;
}) {
  const { colors } = useTheme();
  const { day, before } = page.saved;
  const { value, round, saving, finish, type, save: saveDraft } = useDraft(page.key, page.saved, page.left);
  const mode = value.kept ? 'kept' : 'missed', other = value.kept ? 'missed' : 'kept';
  const write = (patch: Partial<EveningDraft>) => { type(patch); onBegin(); };
  const { speech, box, late } = useDraftVoice(BLANKS, value, [page.key, page.saved.resolutionId].join());
  const speaking = useVoiceBusy(speech);
  const blank = (name: typeof BLANKS[number]) => ({
    ...box(name), value: value[name], onText: (text: string) => { if (!late(name, text)) write({ [name]: text }); },
  });
  const unsaved = lastUnsavedEvening(useDrafts(), day, goneFrom(insights.useValue()));

  const canSave = !saving && (hasWriting(value) || !!before);
  const save = async () => {
    if (!canSave || stillListening()) return;
    voice?.drop(speech);
    onBegin();
    let undo: Awaited<ReturnType<typeof saveLine>> | undefined;
    if (!await saveDraft(async (it, id) => { undo = await saveLine(day, before, it, id); })) return;
    haptic.success();
    if (hasWriting(value)) showToast(copy.written, { why: 'unseen' });
    else showToast(copy.cleared, { actionLabel: '실행 취소', onAction: () => { undo?.().catch(saveFailed); } });
    finish(safeBack, onRetire);
  };
  useSubmitShortcut(() => void save(), { canSubmit: canSave && !speaking });
  const input = {
    round, editable: !saving, placeholderTextColor: colors.textFaint,
    style: [styles.input, { color: colors.text, borderBottomColor: colors.control }],
  };

  return (
    <SayingScreen title={copy.eveningTitle} footer={<>
      <VoiceFooter speech={speech} saving={saving}>
        <Button label={copy.writeDown} disabled={!canSave || speaking} onPress={() => void save()} />
      </VoiceFooter>
      {before ? null : <Txt variant="small" tone="faint" style={styles.center}>{copy.mayClose}</Txt>}
    </>}>
      <LostDrafts />
      {saying ? <Saying text={saying} muted /> : null}
      <Txt variant="heading">{past ? copy.pastAsk : copy.eveningAsk}</Txt>
      <Card style={styles.card}>
        <View style={styles.line}>
          <DraftBox {...blank('situation')} {...input}
            accessibilityLabel={copy.situationLabel} placeholder={copy.situationHint} />
          <Txt style={styles.word}>{copy.when}</Txt>
        </View>
        <View style={[styles.line, styles.top]}>
          <Txt style={styles.word}>{copy.lead[mode]}</Txt>
          <DraftBox {...blank('action')} {...input}
            accessibilityLabel={copy.actionLabel[mode]} placeholder={copy.actionHint[mode]} />
        </View>
        <Pressable accessibilityRole="button" disabled={saving} onPress={() => { haptic.tap(); write({ kept: !value.kept }); }}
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
