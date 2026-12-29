import { type Ref, useLayoutEffect, useRef } from 'react';
import { TextInput, type TextInputInstance, type TextInputProps } from 'react-native';

import { useWritingInput } from '@/features/diary/useWritingInput';

/** One box of a draft (`useDraft`). `round` changes when the app put other words in. `late`: this text is not the draft's any more. */
export function DraftBox({ value, round, onText, late, ...input }: { value: string; round: number; onText: (text: string) => void; late?: (text: string) => boolean; ref?: Ref<TextInputInstance> }
  & Omit<TextInputProps, 'value' | 'defaultValue' | 'onChange' | 'onChangeText'>) {
  const { inputProps, replaceText, typedText } = useWritingInput(value);
  const shown = useRef(round);
  useLayoutEffect(() => {
    if (shown.current === round) return;
    shown.current = round;
    replaceText(value);
  }, [round, value, replaceText]);
  const change = (text: string) => {
    if (late?.(text)) return replaceText(value);
    typedText(text);
    onText(text);
  };
  return <TextInput multiline scrollEnabled={false} {...input} {...inputProps} onChangeText={change} />;
}
