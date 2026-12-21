import { createContext, type RefObject, useContext, useEffect, useRef } from 'react';
import type { TextInputInstance } from 'react-native';

import { useKeyHandler, useScreenFocused } from './manager';
import { decideSubmitShortcut, type SubmitShortcutLayer } from './submitShortcut';
import { KEY_PRIORITY } from './types';

/**
 * Set inside a `Sheet` (components/ui). Lets a field's shortcut keep working while its sheet is the modal layer, and
 * turns it off as soon as the sheet starts closing (its content stays mounted through the exit animation).
 */
export const SheetLayerContext = createContext<{ open: boolean } | null>(null);

export interface SubmitShortcutOptions {
  /** The button's guard, the opposite of its `disabled`: text present, not saving. */
  canSubmit: boolean;
  /** Listen only while this surface is shown (composer open, editor mounted). Defaults to true. */
  enabled?: boolean;
  /** Fire only while this input has focus. For pages that also hold other, unrelated inputs. */
  field?: RefObject<TextInputInstance | null>;
  /** Defaults to `sheet` inside a `Sheet`. Pass `sheet` when the hook runs in the component that renders the sheet. */
  layer?: SubmitShortcutLayer;
}

/**
 * Ctrl+Enter while typing runs `onSubmit`, the same function the field's submit button calls. Plain Enter is left to the
 * field (a newline in multiline fields). Active only while the enclosing screen is focused and `enabled`; ignored on a
 * page while a sheet is open over it. Repeats and a second dispatch within a short gap are dropped. The send waits one
 * task so an IME composition (Korean) the key just finished reaches `onChangeText` before the text is read.
 */
export function useSubmitShortcut(onSubmit: () => unknown, options: SubmitShortcutOptions): void {
  const sheet = useContext(SheetLayerContext);
  const layer: SubmitShortcutLayer = options.layer ?? (sheet ? 'sheet' : 'screen');
  const screenFocused = useScreenFocused();
  const latest = useRef({ onSubmit, canSubmit: options.canSubmit, field: options.field });
  const lastFiredAt = useRef(Number.NEGATIVE_INFINITY);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latest.current = { onSubmit, canSubmit: options.canSubmit, field: options.field };
  });

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  // A closing sheet (Esc or 취소) must not save what was just cancelled.
  const active = options.enabled !== false && screenFocused && (sheet === null || sheet.open);
  useEffect(() => {
    if (active || timer.current === null) return;
    // Hidden or closed before the deferred send ran: drop it.
    clearTimeout(timer.current);
    timer.current = null;
  }, [active]);

  useKeyHandler(
    (event) => {
      const { canSubmit, field } = latest.current;
      const now = Date.now();
      const decision = decideSubmitShortcut(event, {
        layer,
        canSubmit,
        fieldFocused: field ? field.current?.isFocused() === true : undefined,
        pending: timer.current !== null,
        now,
        lastFiredAt: lastFiredAt.current,
      });
      if (decision === 'pass') return false;
      if (decision === 'submit') {
        lastFiredAt.current = now;
        timer.current = setTimeout(() => {
          timer.current = null;
          const current = latest.current;
          if (current.canSubmit) void current.onSubmit();
        }, 0);
      }
      return true;
    },
    { priority: layer === 'sheet' ? KEY_PRIORITY.sheet : KEY_PRIORITY.screen, enabled: active },
  );
}
