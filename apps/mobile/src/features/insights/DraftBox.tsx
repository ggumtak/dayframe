import { type Ref, useLayoutEffect, useRef } from 'react';
import { TextInput, type TextInputInstance, type TextInputProps } from 'react-native';

import { useWritingInput } from '@/features/diary/useWritingInput';

/** One box of a draft (`useDraft`). `round` changes when the app put other words in. */
export function DraftBox({ value, round, onText, ...input }: { value: string; round: number; onText: (text: string) => void; ref?: Ref<TextInputInstance> }
  & Omit<TextInputProps, 'value' | 'defaultValue' | 'onChange' | 'onChangeText'>) {
  const { inputProps, replaceText, typedText } = useWritingInput(value);
  const shown = useRef(round);
  useLayoutEffect(() => {
    if (shown.current === round) return;
    shown.current = round;
    replaceText(value);
  }, [round, value, replaceText]);
  return <TextInput multiline scrollEnabled={false} {...input} {...inputProps} onChangeText={(text) => { typedText(text); onText(text); }} />;
}
