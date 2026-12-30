import { type RefObject, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Txt } from '@/components/ui';
import { onRecordFlush, recordOwner } from '@/features/sync/storage';
import { CARD_INSET, space, type, useTheme } from '@/theme';

import { MAX_HAPPINESS_CHARS } from './rewrite';
import { saveHappiness } from './rewriteStore';
import { useWritingInput } from './useWritingInput';

const label = '오늘의 행복 기준';

/** Mounted with the date. A pending local edit survives incoming store updates. */
export function RewriteHappiness({ date, stored, actions, endSweep }: {
  date: string;
  stored: string;
  actions: RefObject<{ flush: () => void } | null>;
  endSweep: () => void;
}) {
  const { colors } = useTheme();
  const [owner] = useState(recordOwner);
  const { inputProps, typedText, replaceText } = useWritingInput(stored);
  const draft = useRef(stored);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    if (owner === recordOwner()) saveHappiness(date, draft.current);
  }, [date, owner]);
  useImperativeHandle(actions, () => ({ flush }), [flush]);
  useEffect(() => onRecordFlush(flush), [flush]);
  useEffect(() => flush, [flush]);
  useEffect(() => {
    if (timer.current !== null || draft.current === stored) return;
    draft.current = stored;
    replaceText(stored);
  }, [replaceText, stored]);

  function change(text: string) {
    endSweep();
    draft.current = text;
    typedText(text);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 300);
  }

  return (
    <View style={[styles.line, { borderBottomColor: colors.border }]}>
      <Txt variant="small" tone="muted">{label}</Txt>
      <TextInput {...inputProps} accessibilityLabel={label} placeholder="이만하면 행복한 하루"
        placeholderTextColor={colors.textFaint} maxLength={MAX_HAPPINESS_CHARS}
        autoCorrect={false} spellCheck={false} autoComplete="off" importantForAutofill="no"
        onChangeText={change} onBlur={flush} returnKeyType="done"
        cursorColor={colors.accent} style={[styles.input, { color: colors.text }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: { marginHorizontal: space.lg - CARD_INSET, paddingTop: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { ...type.body, minHeight: 44, paddingVertical: space.sm, paddingHorizontal: 0 },
});
