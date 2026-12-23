import { useNavigation } from 'expo-router';
import { type RefObject, useEffect, useRef } from 'react';
import type { TextInputInstance } from 'react-native';

import { decideAddShortcut } from './addShortcut';
import { useKeyHandler, useScreenFocused } from './manager';

/**
 * Ctrl+N (or N) presses this screen's add button. Pass the function the button calls, or `undefined` while the button is
 * hidden or disabled. One per visible screen or section; it listens only while that screen is in front.
 *
 * `typing` says when it may run while a text field has focus: `'any'` when every draft on the screen stays in place, or
 * the one field the button saves. Left out, the key does nothing while typing.
 */
export function useAddShortcut(
  add: (() => unknown) | undefined,
  { typing, enabled = true }: { typing?: 'any' | RefObject<TextInputInstance | null>; enabled?: boolean } = {},
): void {
  const navigation = useNavigation();
  const active = useScreenFocused() && enabled;
  const latest = useRef(add);
  const lastFiredAt = useRef(Number.NEGATIVE_INFINITY);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { latest.current = add; });
  useEffect(() => {
    if (active) return () => clearTimeout(timer.current);
  }, [active]);

  useKeyHandler(event => {
    const now = Date.now();
    const decision = decideAddShortcut(event, {
      focused: navigation.isFocused(), canAdd: !!latest.current, now, lastFiredAt: lastFiredAt.current,
      typingSafe: typing === 'any' || typing?.current?.isFocused() === true,
    });
    if (decision === 'pass') return false;
    if (decision === 'add') {
      lastFiredAt.current = now;
      // One task later, as with Ctrl+Enter: a Korean syllable the key just finished reaches the draft first.
      timer.current = setTimeout(() => { void latest.current?.(); }, 0);
    }
    return true;
  }, { enabled: active });
}
