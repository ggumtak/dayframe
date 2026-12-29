import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Icon, IconButton, safeBack, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { DraftField, type DraftFieldHandle } from '@/features/diary/DraftField';
import { addToDrafts, useEditDraft, useEditDraftsReady } from '@/features/diary/editDrafts';
import { type Capture as Captured, takeShared, undoStartOver } from '@/features/insights/capture';
import * as copy from '@/features/insights/copy';
import { ExtraFields, type ExtraFieldsHandle } from '@/features/insights/ExtraFields';
import { isVideoLink } from '@/features/insights/model';
import { saying } from '@/features/insights/saying';
import { SayingScreen } from '@/features/insights/SayingScreen';
import { keepInsight } from '@/features/insights/store';
import { overLength, TooLong } from '@/features/insights/TooLong';
import { useSaving } from '@/features/insights/useSaving';
import { useSubmitShortcut } from '@/features/keyboard';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

/** `?text=`: what another app shared. It joins the draft in the boxes and is saved only with 저장. */
export default function CaptureRoute() {
  const { account } = useSession();
  return account ? <Capture key={account.id} /> : null;
}

function Capture() {
  const { colors } = useTheme();
  const { text: param } = useLocalSearchParams<{ text?: string | string[] }>();
  const shared = Array.isArray(param) ? param[0] : param;
  const ready = useEditDraftsReady();
  const words = useRef<DraftFieldHandle>(null), extras = useRef<ExtraFieldsHandle>(null);
  const linkNow = useRef(''), lastShared = useRef('');
  const [link, setLink] = useState('');
  const showLink = useCallback((next: string) => { linkNow.current = next; setLink(next); }, []);
  const { open: openLink, typed: typedLink, finish: finishLink } = useEditDraft(showLink);
  useLayoutEffect(() => { openLink('capture:link', ''); }, [openLink]);
  const putLink = useCallback((next: string) => { showLink(next); typedLink(next); }, [showLink, typedLink]);
  const [written, setWritten] = useState(false);
  const [long, setLong] = useState(0);
  const { saving, run } = useSaving();
  const canSave = written && !long && !saving;
  const [cut, setCut] = useState(false);
  const [resumed, setResumed] = useState(false);
  const noteResumed = useCallback((yes: boolean) => { if (yes) setResumed(true); }, []);
  const noteText = useCallback((text: string) => { setWritten(!!text.trim()); setLong(overLength(text)); }, []);

  // The drafts are back in the boxes by now: their effects run before this one.
  useEffect(() => {
    const field = words.current;
    if (!shared || !ready || !field) return;
    lastShared.current = shared;
    const taken = takeShared({ text: field.text(), link: linkNow.current }, shared);
    if (taken.text !== field.text()) field.fill(taken.text);
    if (taken.link !== linkNow.current) putLink(taken.link);
    setCut(taken.cut);
    // Taken once: coming back to this screen must not add it again.
    router.setParams({ text: undefined });
  }, [shared, ready, putLink]);

  const startOver = () => {
    const field = words.current, more = extras.current;
    if (!field || !more) return;
    const before: Captured = { text: field.text(), link, more: more.read().now };
    const fresh = takeShared({ text: '', link: '' }, lastShared.current);
    field.fill(fresh.text);
    putLink(fresh.link);
    more.fill({});
    const after: Captured = { text: field.text(), link: fresh.link, more: more.read().now };
    setResumed(false);
    setCut(fresh.cut);
    showToast(copy.startedOver, { actionLabel: '실행 취소', onAction: () => {
      const box = words.current, notes = extras.current;
      // The screen was closed meanwhile: it opens with them the next time.
      if (!box || !notes) return addToDrafts({ 'capture:words': before.text, 'capture:link': before.link, 'moment:capture': before.more.moment, 'meaning:capture': before.more.meaning });
      const back = undoStartOver(before, after, { text: box.text(), link: linkNow.current, more: notes.read().now });
      box.fill(back.text);
      notes.fill(back.more);
      putLink(back.link);
    } });
  };
  const save = async () => {
    const field = words.current, more = extras.current;
    if (!field || field.from() === null || !canSave) return;
    if (!await run(() => keepInsight('insight', field.text(), { ...more?.read().now, link }))) return;
    haptic.success();
    field.finish();
    more?.finish();
    finishLink();
    showToast(copy.captured, { why: 'unseen' });
    if (words.current) safeBack();
  };
  useSubmitShortcut(() => void save(), { canSubmit: canSave });

  return (
    <SayingScreen title={copy.captureTitle} footer={<Button label="저장" disabled={!canSave} onPress={() => void save()} />}>
      {resumed ? (
        <View style={styles.resumed}>
          <Txt variant="small" tone="muted" style={styles.fill}>{copy.resumed}</Txt>
          <Button label={copy.startOver} kind="ghost" onPress={startOver} style={styles.compact} />
        </View>
      ) : null}
      <View style={styles.block}>
        <Txt variant="smallStrong" tone="muted">{copy.words}</Txt>
        <DraftField ref={words} draftKey="capture:words" onText={noteText} onResumed={noteResumed}
          multiline scrollEnabled={false} textAlignVertical="top" editable={!saving} accessibilityLabel={copy.words}
          placeholder={copy.wordsHint} placeholderTextColor={colors.textFaint}
          style={[saying, styles.words, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
        <TooLong length={long} />
        {cut ? <Txt variant="small" tone="muted">{copy.sharedCut}</Txt> : null}
      </View>
      <ExtraFields ref={extras} id="capture" editable={!saving} onResumed={noteResumed} />
      {link ? (
        <View style={[styles.link, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name={isVideoLink(link) ? 'youtube' : 'link'} size={14} color={colors.textMuted} />
          <Txt variant="small" tone="muted" style={styles.shrink}>{isVideoLink(link) ? copy.videoLinked : copy.linked}</Txt>
          <IconButton name="x" label={copy.unlink} size={16} color={colors.textMuted} onPress={() => putLink('')} />
        </View>
      ) : null}
    </SayingScreen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  resumed: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  compact: { minHeight: 40, paddingHorizontal: space.md },
  block: { gap: space.xs },
  words: { fontSize: 20, lineHeight: 31, minHeight: 120, borderRadius: radius.md, padding: space.md },
  link: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: space.sm, paddingLeft: space.md, borderRadius: radius.pill },
});
