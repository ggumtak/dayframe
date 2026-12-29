import { type ReactNode, type RefObject, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { AppState, Keyboard, Platform, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { Button, Chip, IconButton, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { useScreenFocused, useSubmitShortcut } from '@/features/keyboard';
import { onRecordFlush, recordOwner } from '@/features/sync/storage';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { dropSpeech, useVoice, useVoiceBusy, voice, voiceBusy } from '@/features/voice/useVoice';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { DIARY_EDITOR_LINE_HEIGHT, MAX_DIARY_CHARS } from './model';
import { addRewriteStarter, GRATITUDE_QUESTIONS, REWRITE_STARTERS, type RewriteAction, type RewriteEntry } from './rewrite';
import { RedactionSweep } from './RewriteCover';
import { saveRewrite } from './rewriteStore';
import { useWritingInput } from './useWritingInput';

export type RewriteEditorActions = {
  flush: () => void;
  discard: () => void;
  /** Spoken words on their way go into this entry first. Null when there are none. */
  settle: () => Promise<void> | null;
};

const LIMIT_MESSAGE = '한 번에 50,000자까지 쓸 수 있어요.';

/** Keyed by day and side of the cover. The original native input is removed before writing over it. */
export function RewriteEditor({ date, entry, autoFocus, actions, originalRow, outgoingDraft, endSweep, onMenu, onFinish, onCloseEdit }: {
  date: string;
  entry?: RewriteEntry;
  autoFocus: boolean;
  actions: RefObject<RewriteEditorActions | null>;
  originalRow: ReactNode;
  outgoingDraft?: string;
  endSweep: () => void;
  onMenu?: () => void;
  onFinish: (action: 'cover' | 'save', coveredEntry?: RewriteEntry) => void;
  onCloseEdit: () => void;
}) {
  const { colors } = useTheme();
  const { height, fontScale } = useWindowDimensions();
  const covered = !!entry?.original;
  const editing = !!entry?.rewrite;
  const stored = entry?.draft ?? entry?.rewrite ?? '';
  const { inputProps, typedText, replaceText } = useWritingInput(stored);
  const [canSubmit, setCanSubmit] = useState(!!stored.trim());
  const questionIndex = useRef(0);
  const [hint, setHint] = useState('');
  const [owner] = useState(claimedAccountId);
  const input = useRef<TextInputInstance>(null);
  const speech = useVoice(input, { max: MAX_DIARY_CHARS, active: useScreenFocused() });
  const speaking = useVoiceBusy(speech);
  const base = useRef(entry ?? null);
  const draft = useRef(stored);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const changed = useRef<(text: string) => void>(() => {});

  const discard = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const commit = useCallback((action: RewriteAction) => {
    if (action === 'draft' && timer.current === null) return;
    discard();
    // Sign-out drops the claim before the outgoing record store asks the editor to save.
    if ((recordOwner() ?? null) !== owner) return;
    const clearing = action === 'draft' && !base.current?.original && !draft.current.trim();
    const saved = saveRewrite(date, action, draft.current, base.current);
    // Clearing may have brought a different draft forward. Let the idle effect load it.
    base.current = clearing ? null : saved ?? null;
  }, [date, discard, owner]);

  const flush = useCallback(() => commit('draft'), [commit]);
  useEffect(() => onRecordFlush(flush), [flush]);
  const settle = useCallback(() => {
    if (!voice || !voiceBusy(speech)) return null;
    // The box itself may tell of them only after another entry has taken its place.
    return voice.settle(speech).then((text) => { if (text !== null && text !== draft.current) changed.current(text); });
  }, [speech]);
  const drop = useCallback(() => {
    dropSpeech(speech, input.current);
    discard();
  }, [discard, speech]);
  useImperativeHandle(actions, () => ({ flush, discard: drop, settle }), [drop, flush, settle]);
  useEffect(() => flush, [flush]);

  // Accept sync / restore while idle. A pending edit keeps its own base until commit.
  useEffect(() => {
    if (timer.current !== null || base.current === (entry ?? null)) return;
    base.current = entry ?? null;
    if (draft.current !== stored) {
      draft.current = stored;
      replaceText(stored);
      setCanSubmit(!!stored.trim());
    }
  }, [entry, replaceText, stored]);

  function change(text: string) {
    endSweep();
    if (text.length >= MAX_DIARY_CHARS && draft.current.length < MAX_DIARY_CHARS) {
      showToast(LIMIT_MESSAGE, { tone: 'error' });
    }
    draft.current = text;
    typedText(text);
    setCanSubmit(!!text.trim());
    discard();
    timer.current = setTimeout(flush, 300);
    // The last spoken words come after the app has left the screen, where timers stand still.
    if (AppState.currentState === 'background') flush();
  }

  useEffect(() => { changed.current = change; });

  function insert(text: string) {
    if (text === REWRITE_STARTERS[0].text) {
      setHint(GRATITUDE_QUESTIONS[questionIndex.current]);
      questionIndex.current = (questionIndex.current + 1) % GRATITUDE_QUESTIONS.length;
    } else setHint('');
    const next = addRewriteStarter(draft.current, text);
    if (next === null) {
      showToast(LIMIT_MESSAGE, { tone: 'error' });
      return;
    }
    change(next);
    replaceText(next);
    requestAnimationFrame(() => {
      const node = input.current;
      if (!node || draft.current !== next) return;
      node.focus();
      if (Platform.OS === 'web') (node as unknown as HTMLTextAreaElement).setSelectionRange(next.length, next.length);
      else node.setSelection(next.length, next.length);
    });
  }

  function finish() {
    if (!draft.current.trim() || voiceBusy(speech)) return;
    if (claimedAccountId() !== owner) {
      showToast('계정이 바뀌어 저장하지 못했어요.', { tone: 'error' });
      return;
    }
    if (draft.current.length > MAX_DIARY_CHARS) {
      showToast(LIMIT_MESSAGE, { tone: 'error' });
      return;
    }
    const action = covered ? 'save' : 'cover';
    voice?.done(speech);
    commit(action);
    if (covered) Keyboard.dismiss();
    onFinish(action, !covered && base.current?.original === draft.current ? base.current : undefined);
  }
  useSubmitShortcut(finish, { canSubmit: canSubmit && !speaking, field: input });

  const label = covered ? '다시 쓴 글' : '솔직한 마음';
  return (
    <>
      <View style={styles.heading}>
        <Txt variant="section">{covered ? '다르게 보면' : '있는 그대로'}</Txt>
        <View style={styles.tools}>
          <VoiceButton target={speech} />
          {onMenu ? <IconButton name="more-horizontal" label="초안 더 보기" size={18} color={colors.textMuted}
            onPress={onMenu} /> : null}
        </View>
      </View>
      <VoiceStrip target={speech} />
      <View>
        <TextInput ref={input} {...inputProps} autoFocus={autoFocus} onChangeText={change} onBlur={flush}
          placeholder={covered ? '좋은 쪽으로 한 줄' : '속상했던 일이나 마음 한 줄'}
          accessibilityLabel={label} multiline textAlignVertical="top" maxLength={MAX_DIARY_CHARS}
          autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no"
          cursorColor={covered ? colors.onRedaction : colors.accent}
          placeholderTextColor={covered ? colors.redactionHint : colors.textMuted}
          style={[styles.editor, {
            height: Math.max(120, Math.min(180, height * 0.18), fontScale * DIARY_EDITOR_LINE_HEIGHT * 3 + space.lg),
            backgroundColor: covered ? colors.redaction : colors.surfaceMuted,
            color: covered ? colors.onRedaction : colors.text,
            borderColor: covered ? colors.control : colors.surfaceMuted,
          }]} />
        {/* Only the just-submitted draft participates in the sweep. No hidden text stays mounted. */}
        {outgoingDraft ? (
          <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            aria-hidden style={[StyleSheet.absoluteFill, styles.transition, { backgroundColor: colors.surfaceMuted }]}>
            <Txt style={[styles.editor, { borderColor: colors.surfaceMuted }]}>{outgoingDraft}</Txt>
            <RedactionSweep covering onEnd={endSweep} />
          </View>
        ) : null}
      </View>
      {hint ? <Txt variant="small" tone="muted">{hint}</Txt> : null}
      {originalRow}
      {covered ? (
        <View style={styles.starters}>
          {REWRITE_STARTERS.map(({ label, text }) => (
            <Chip key={label} label={label} onPress={() => insert(text)} style={styles.starter} />
          ))}
        </View>
      ) : null}
      <Button label={covered ? editing ? '수정 저장' : '한 줄 남기기' : '내용 가리기'}
        disabled={!canSubmit || speaking} onPress={finish} />
      {editing ? <Button kind="ghost" label="닫기" onPress={() => { flush(); onCloseEdit(); }} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm, minHeight: 34 },
  transition: { borderRadius: radius.md, overflow: 'hidden' },
  editor: { ...type.body, lineHeight: DIARY_EDITOR_LINE_HEIGHT, borderRadius: radius.md, borderWidth: 1, padding: space.md },
  starters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  starter: { minHeight: 38 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
