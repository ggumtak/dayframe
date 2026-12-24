import { useCallback, useLayoutEffect, useState } from 'react';
import { Platform } from 'react-native';

import { keepsOwnText } from '@/lib/inUse';

// Android owns ordinary edits, including IME composition. Give RN a controlled value
// only when the app needs to replace text (sync, toolbar insertion or clearing).
// Only for a box that saves its text, or a draft of it, while typing and when the app leaves the screen: an update may
// then restart the app although the box was typed in (lib/inUse.ts).
export function useWritingInput(initial: string) {
  const [display, setDisplay] = useState({ text: initial, replacing: false });
  const replaceText = useCallback((text: string) => {
    setDisplay({ text, replacing: Platform.OS === 'android' });
  }, []);
  const typedText = useCallback((text: string) => {
    if (Platform.OS !== 'android') setDisplay({ text, replacing: false });
  }, []);
  useLayoutEffect(() => {
    if (!display.replacing) return;
    // The native editor has now received the external replacement. Release control
    // before another keystroke can reconcile against this snapshot.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDisplay(current => current === display ? { ...current, replacing: false } : current);
  }, [display]);
  const inputProps = Platform.OS === 'android'
    ? { onChange: keepsOwnText, defaultValue: display.text, value: display.replacing ? display.text : undefined, textBreakStrategy: 'simple' as const }
    : { value: display.text };
  return { inputProps, typedText, replaceText };
}
