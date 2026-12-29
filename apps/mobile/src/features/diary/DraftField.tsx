import { type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { TextInput, type TextInputInstance, type TextInputProps } from 'react-native';

import { useEditDraft } from './editDrafts';
import type { EditDraftKey } from './editDraftsModel';
import { useWritingInput } from './useWritingInput';

export interface DraftFieldHandle {
  text: () => string;
  /** The saved text this writing began from. Null once finished. */
  from: () => string | null;
  /** An earlier draft that nobody touched since it was put back. */
  waiting: () => boolean;
  /** Puts a text in the box as if it was typed. */
  fill: (text: string) => void;
  /** Leaves the draft as it is and writes nothing more. */
  close: () => void;
  /** Saved or given up: the draft goes. */
  finish: () => void;
  /** `finish`, and the box is empty for the next one. */
  clear: () => void;
  focus: () => void;
}

/** One box whose unsaved text is still there the next time (editDrafts). */
export function DraftField({ ref, draftKey, saved = '', onText, onResumed, ...input }: {
  ref?: Ref<DraftFieldHandle>; draftKey: EditDraftKey; saved?: string;
  onText?: (text: string) => void; onResumed?: (resumed: boolean) => void;
} & Omit<TextInputProps, 'value' | 'defaultValue' | 'onChange' | 'onChangeText' | 'ref'>) {
  const box = useRef<TextInputInstance>(null);
  const text = useRef(saved);
  const { inputProps, replaceText, typedText } = useWritingInput(saved);
  const put = useCallback((next: string) => {
    text.current = next;
    replaceText(next);
    onText?.(next);
  }, [replaceText, onText]);
  const { open, close, typed, finish, from, waiting, resumed } = useEditDraft(put);
  useLayoutEffect(() => {
    open(draftKey, saved);
    return close;
  }, [draftKey, saved, open, close]);
  useEffect(() => { onResumed?.(resumed); }, [resumed, onResumed]);
  useImperativeHandle(ref, () => ({
    text: () => text.current,
    from, waiting, close, finish,
    fill: (next) => { put(next); typed(next); },
    clear: () => { finish(); open(draftKey, ''); },
    focus: () => box.current?.focus(),
  }), [from, waiting, close, finish, put, typed, open, draftKey]);
  return (
    <TextInput ref={box} {...input} {...inputProps}
      onChangeText={(next) => {
        text.current = next;
        typed(next);
        typedText(next);
        onText?.(next);
      }} />
  );
}
