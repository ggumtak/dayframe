import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View, type ViewInstance } from 'react-native';

import { Button, Card, Icon, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { useWritingInput } from '@/features/diary/useWritingInput';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { onRecordFlush } from '@/features/sync/storage';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { CARD_INSET, radius, space, type as typography, useTheme } from '@/theme';

import { feedbackLength, feedbackLimit } from '../../../../../packages/shared/scheduleFeedback';
import * as copy from './feedbackCopy';
import { feedbackEditor } from './feedbackEditor';
import { feedbackStore, resolveFeedback, saveFeedback } from './feedbackStore';
import { useFeedbackKeyboard } from './useFeedbackKeyboard';

const COUNT_FROM = 1500;

type Props = {
  date: string;
  past?: boolean;
  /** Placed in Today's list, which has its own margins and keyboard handling. */
  inset?: boolean;
  /** The logical day on screen. It is held while the field has focus, so midnight can't move the text to another day. */
  today: string;
  onEditingDay: (day?: string) => void;
};

/** One line or more about how a day's schedule went. Typing renders this card only, never the screen around it. */
export const ScheduleFeedbackCard = memo(function ScheduleFeedbackCard(props: Props) {
  const owner = useSession().account?.id;
  return owner ? <Editor key={owner + '/' + props.date} owner={owner} {...props} /> : null;
});

function Editor({ owner, date, past, inset, today, onEditingDay }: Props & { owner: string }) {
  const { colors } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const ready = feedbackStore.useHydrated();
  const read = () => feedbackStore.get()[date];
  const entry = useSyncExternalStore(feedbackStore.subscribe, read, read);
  const content = entry?.content ?? '';
  const [editor] = useState(() => feedbackEditor({
    stored: () => feedbackStore.get()[date]?.content ?? '',
    save: (text, expected) => saveFeedback(owner, date, text, expected),
  }));
  const { inputProps, typedText, replaceText } = useWritingInput(editor.text());
  const input = useRef<TextInputInstance>(null);
  const actions = useRef<ViewInstance>(null);
  const [focused, setFocused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Only a long text needs its length on screen, so ordinary typing leaves this at 0.
  const [count, setCount] = useState(() => longCount(content));
  const { margin, reveal } = useFeedbackKeyboard(!!inset && focused, input, actions);

  useLayoutEffect(() => {
    const next = editor.receive(focused);
    if (next === undefined) return;
    replaceText(next);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only when the stored text replaces what is shown
    setCount(longCount(next));
  }, [content, editor, focused, replaceText]);

  useFocusEffect(useCallback(() => editor.flush, [editor]));
  useEffect(() => {
    const stopFlush = onRecordFlush(editor.flush);
    return () => { stopFlush(); editor.flush(); onEditingDay(); };
  }, [editor, onEditingDay]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') editor.flush();
      // Left open overnight: let go of the held day.
      else if (logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString() !== today) input.current?.blur();
    });
    return () => listener.remove();
  }, [editor, today]);

  // A native UTF-16 limit could reject a valid paste. Keep an over-limit text intact for correction.
  const tooLong = count > feedbackLimit;
  const copies = entry?.otherTexts ?? [];
  const lines = focused ? { min: 3, max: 7 } : { min: 2, max: 4 };

  return <Card style={[styles.card, inset && styles.inset, margin]}>
    <View style={styles.title}>
      <Icon name="edit-3" size={17} color={colors.accentText} />
      <Txt variant="bodyStrong">{copy.title}</Txt>
    </View>
    <TextInput ref={input} accessibilityLabel={copy.title} multiline textAlignVertical="top" {...inputProps}
      editable={ready} placeholder={width / fontScale < 350 ? copy.shortHint(past) : past ? copy.pastHint : copy.hint}
      placeholderTextColor={colors.textMuted} underlineColorAndroid="transparent"
      onFocus={() => { onEditingDay(today); setFocused(true); }}
      onBlur={() => { editor.flush(); setFocused(false); onEditingDay(); }}
      onChangeText={next => { editor.type(next); typedText(next); setCount(longCount(next)); }}
      style={[typography.body, styles.field, { color: colors.text, backgroundColor: colors.surfaceMuted,
        borderColor: focused ? colors.accent : colors.surfaceMuted,
        minHeight: 22 * fontScale * lines.min + 22, maxHeight: 22 * fontScale * lines.max + 22 }]} />
    {tooLong ? <Txt tone="danger" variant="small">{copy.tooLong}</Txt> : null}
    {focused ? <View style={styles.actions} ref={actions} onLayout={reveal}>
      {count ? <Txt tone="muted" variant="small">{count} / {feedbackLimit}</Txt> : null}
      <Button kind="ghost" label={copy.done} onPress={() => input.current?.blur()} />
    </View> : null}
    {copies.length ? <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.toggle}
        onPress={() => setExpanded(!expanded)}>
        <Txt variant="smallStrong" tone="accent">{expanded ? copy.hide : copy.show(copies.length)}</Txt>
      </Pressable>
      {expanded ? copies.map(other => <View key={other} style={styles.copy}>
        <Txt selectable>{other}</Txt>
        <View style={styles.row}>
          <Button label={copy.restore} kind="secondary" disabled={focused || tooLong} onPress={() => resolveFeedback(owner, date, other, true)} />
          <Button label={copy.discard} kind="danger" disabled={focused || tooLong} onPress={() => resolveFeedback(owner, date, other, false)} />
        </View>
      </View>) : null}
    </> : null}
  </Card>;
}

function longCount(text: string) {
  const length = text.length > COUNT_FROM ? feedbackLength(text) : 0;
  return length > COUNT_FROM ? length : 0;
}

const styles = StyleSheet.create({
  card: { gap: space.sm, padding: space.md },
  inset: { marginHorizontal: CARD_INSET },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm },
  title: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  field: { borderRadius: radius.md, borderWidth: 1, padding: 10 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: space.sm },
  toggle: { minHeight: 44, justifyContent: 'center' },
  copy: { gap: space.sm },
});
