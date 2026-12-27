import { createContext, type RefObject, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { type EventSubscription, Keyboard, Platform, type ScrollViewInstance, type TextInputInstance, type ViewInstance } from 'react-native';

type ScrollRef = RefObject<ScrollViewInstance | null>;

/** The ScrollView a `ScreenKeyboardAvoid` keeps above the keyboard. */
export const KeyboardScrollContext = createContext<ScrollRef | null>(null);

/** Space (dp) left between the field and the edge of the list. */
const GAP = 4;
/** Frames to wait for the list to end at the keyboard; its new height arrives a little after the keyboard's event. */
const LAYOUT_FRAMES = 30;
/** Android's own scroll to the text (250 ms) starts as the list shrinks and may end after ours, a button's height short. */
const NATIVE_SCROLL_MS = 320;

/**
 * Keeps a field being typed in, down to `end` (its save button or its row), above the keyboard: when the keyboard opens
 * or changes height, and when `changed` moves the field. Never scrolls while all of it shows. Android scrolls to a field
 * only as it takes the focus or a letter, and only to its text. Nothing runs unless the field has the focus.
 * Pass `scroll` where the caller itself renders the `ScreenKeyboardAvoid`.
 */
export function useRevealInput(
  input: RefObject<TextInputInstance | null>, end: RefObject<ViewInstance | null>, changed?: unknown, scroll?: ScrollRef,
) {
  const around = useContext(KeyboardScrollContext);
  const target = scroll ?? around;
  const frame = useRef<number | null>(null);
  const listener = useRef<EventSubscription | null>(null);
  const again = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    clearTimeout(again.current);
    listener.current?.remove();
    listener.current = null;
  }, []);

  const reveal = useCallback(() => {
    if (!listener.current) return;
    let waits = LAYOUT_FRAMES;
    const look = () => {
      frame.current = null;
      const list = target?.current;
      const content = list?.getInnerViewRef();
      const field = input.current;
      const last = end.current;
      const keyboard = Keyboard.metrics();
      if (!list || !content || !last || !keyboard || !field?.isFocused()) return;
      list.measureInWindow((_x, top, _w, height) => {
        if (top + height > keyboard.screenY + 1 && waits > 0) {
          waits -= 1;
          frame.current = requestAnimationFrame(look);
          return;
        }
        const bottom = Math.min(top + height, keyboard.screenY);
        content.measureInWindow((_cx, contentY) => field.measureInWindow((_fx, y) => last.measureInWindow((_lx, lastY, _lw, lastHeight) => {
          // With very large text the start of the field wins over its button.
          const delta = Math.min(y - top - GAP, lastY + lastHeight + GAP - bottom);
          if (delta > 0) list.scrollTo({ y: top - contentY + delta, animated: false });
        })));
      });
    };
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(look);
  }, [end, input, target]);

  const onFocus = useCallback(() => {
    if (Platform.OS !== 'android' || !target) return;
    listener.current ??= Keyboard.addListener('keyboardDidShow', () => {
      reveal();
      clearTimeout(again.current);
      again.current = setTimeout(reveal, NATIVE_SCROLL_MS);
    });
    reveal();
  }, [reveal, target]);

  useEffect(() => stop, [stop]);
  useEffect(() => reveal(), [changed, reveal]);
  return useMemo(() => ({ onFocus, onBlur: stop, reveal }), [onFocus, reveal, stop]);
}
