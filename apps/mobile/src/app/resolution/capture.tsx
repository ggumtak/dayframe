import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Icon, IconButton, Loading, safeBack, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { takeShared, undoStartOver } from '@/features/insights/capture';
import * as copy from '@/features/insights/copy';
import { DraftBox } from '@/features/insights/DraftBox';
import { useDraftVoice, VoiceFooter } from '@/features/insights/DraftVoice';
import { DraftsUnread } from '@/features/insights/DraftsUnread';
import { ExtraFields } from '@/features/insights/ExtraFields';
import { LostDrafts } from '@/features/insights/LostDrafts';
import { isVideoLink } from '@/features/insights/model';
import { saying } from '@/features/insights/saying';
import { SayingScreen } from '@/features/insights/SayingScreen';
import { keepInsight } from '@/features/insights/store';
import { overLength, TooLong } from '@/features/insights/TooLong';
import { Settled } from '@/features/insights/useSaving';
import { useDraft, useDrafts, useDraftsReady } from '@/features/insights/writingDrafts';
import { CAPTURE, EMPTY_NOTE, type NoteDraft, readNote } from '@/features/insights/writingDraftsModel';
import { useSubmitShortcut } from '@/features/keyboard';
import { stillListening, useVoiceBusy, voice } from '@/features/voice/useVoice';
import { acceptShares, readShares } from '@/features/widget/incoming';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

/** What other apps shared joins the draft in the boxes and is saved only with 저장. `shares`: their IDs, `text`: from inside the app. */
export default function CaptureRoute() {
  const { account } = useSession();
  const ready = useDraftsReady(), left = readNote(useDrafts()[CAPTURE]);
  const wait = <SayingScreen title={copy.captureTitle}><DraftsUnread /><Loading /></SayingScreen>;
  if (!account || !ready) return wait;
  return <Settled key={account.id} target={CAPTURE} wait={wait}><Capture left={left} /></Settled>;
}

const BOXES = ['text', 'moment', 'meaning'] as const;
const one = (param?: string | string[]) => Array.isArray(param) ? param[0] : param;

function Capture({ left }: { left: NoteDraft | null }) {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ text?: string | string[]; shares?: string | string[] }>();
  const text = one(params.text), shares = one(params.shares);
  const { value, round, resumed, saving, finish, type, amend: change, settle, save: saveDraft } = useDraft(CAPTURE, EMPTY_NOTE, left);
  const { speech, box, late } = useDraftVoice(BOXES, value, CAPTURE);
  const speaking = useVoiceBusy(speech);
  const [fresh, setFresh] = useState(false), [taking, setTaking] = useState(false);
  const lastShared = useRef<string[]>([]);
  /** What is spoken belongs to the text it was begun in: another one ends it. */
  const amend = useCallback((next: (now: NoteDraft) => NoteDraft) => {
    voice?.leave(speech, true);
    change(next);
  }, [change, speech]);

  /** Puts shared texts after what is there. */
  const join = useCallback((texts: string[], start: (now: NoteDraft) => NoteDraft = now => now) => {
    let result = EMPTY_NOTE;
    amend(now => (result = texts.reduce((note, shared) => ({ ...note, ...takeShared(note, shared) }), start(now))));
    lastShared.current = texts;
    return result;
  }, [amend]);

  // One after another, and never into a text that is being saved.
  const queue = useRef<{ text?: string; ids: string[] }[]>([]), busy = useRef(false);
  const take = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setTaking(true);
    for (let next; (next = queue.current.shift());) {
      if (next.text) join([next.text]);
      if (!next.ids.length) continue;
      const got = await readShares(next.ids).catch(() => null);
      if (!got) {
        showToast(copy.sharesUnread, { tone: 'error' });
        continue;
      }
      const ids = got.map(({ id }) => id);
      let texts: string[] = [];
      amend(now => {
        texts = got.filter(({ id }) => !now.shares?.includes(id)).map(share => share.text);
        return { ...now, shares: [...new Set([...now.shares ?? [], ...ids])] };
      });
      if (texts.length) join(texts);
      // Forgotten only once the draft is on the disk. Until then they come again, and their IDs say that they are here.
      await settle().then(() => acceptShares(ids)).catch(() => {});
    }
    busy.current = false;
    setTaking(false);
  }, [amend, join, settle]);
  useEffect(() => {
    if (!text && !shares) return;
    queue.current.push({ text, ids: shares?.split(',').filter(Boolean) ?? [] });
    // Taken once: coming back to this screen must not add it again.
    router.setParams({ text: undefined, shares: undefined });
    void take();
  }, [text, shares, take]);

  const startOver = () => {
    voice?.drop(speech);
    let before = EMPTY_NOTE;
    const after = join(lastShared.current, now => {
      before = now;
      return { ...EMPTY_NOTE, shares: now.shares };
    });
    setFresh(true);
    showToast(copy.startedOver, { actionLabel: '실행 취소', onAction: () => amend(now => undoStartOver(before, after, now)) });
  };
  const long = overLength(value.text), canSave = !!value.text.trim() && !long && !saving && !taking;
  const save = async () => {
    if (!canSave || busy.current || stillListening()) return;
    voice?.drop(speech);
    busy.current = true;
    const saved = await saveDraft((it, id) => keepInsight('insight', it.text, it, id));
    busy.current = false;
    if (saved) {
      haptic.success();
      showToast(copy.captured, { why: 'unseen' });
      const empty = () => { amend(() => EMPTY_NOTE); setFresh(true); };
      // A share that came meanwhile gets an empty page.
      if (queue.current.length) empty();
      else finish(safeBack, empty);
    }
    if (queue.current.length) void take();
  };
  useSubmitShortcut(() => void save(), { canSubmit: canSave && !speaking });

  return (
    <SayingScreen title={copy.captureTitle} footer={
      <VoiceFooter speech={speech} saving={saving}>
        <Button label="저장" disabled={!canSave || speaking} onPress={() => void save()} />
      </VoiceFooter>
    }>
      <LostDrafts />
      {resumed && !fresh ? (
        <View style={styles.resumed}>
          <Txt variant="small" tone="muted" style={styles.fill}>{copy.resumed}</Txt>
          <Button label={copy.startOver} kind="ghost" disabled={saving} onPress={startOver} style={styles.compact} />
        </View>
      ) : null}
      <View style={styles.block}>
        <Txt variant="smallStrong" tone="muted">{copy.words}</Txt>
        <DraftBox {...box('text')} value={value.text} round={round} onText={words => { if (!late('text', words)) type({ text: words }); }}
          textAlignVertical="top" editable={!saving} accessibilityLabel={copy.words}
          placeholder={copy.wordsHint} placeholderTextColor={colors.textFaint}
          style={[saying, styles.words, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
        <TooLong length={long} />
      </View>
      <ExtraFields value={value} round={round} box={box} editable={!saving}
        onChange={patch => { if (!BOXES.some(name => patch[name] !== undefined && late(name, patch[name]))) type(patch); }} />
      {value.link ? (
        <View style={[styles.link, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name={isVideoLink(value.link) ? 'youtube' : 'link'} size={14} color={colors.textMuted} />
          <Txt variant="small" tone="muted" style={styles.shrink}>{isVideoLink(value.link) ? copy.videoLinked : copy.linked}</Txt>
          <IconButton name="x" label={copy.unlink} size={16} color={colors.textMuted} onPress={() => { if (!saving) type({ link: '' }); }} />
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
