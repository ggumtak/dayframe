import { type RefObject, useCallback, useContext, useEffect, useState } from 'react';
import { Keyboard, Platform, type TextInputInstance, type ViewInstance } from 'react-native';

import { SortScrollContext } from '@/components/SortableList';

// Today has header rows outside its KeyboardAvoidingView. Compensate only for
// the overlap still visible in the list's window frame after its own padding.
export function useFeedbackKeyboard(active: boolean, input: RefObject<TextInputInstance | null>, actions: RefObject<ViewInstance | null>) {
  const scroll = useContext(SortScrollContext);
  const [gap, setGap] = useState(0);
  const enabled = active && Platform.OS === 'android';
  const reveal = useCallback(() => {
    if (!enabled || !scroll) return;
    requestAnimationFrame(() => {
      const list = scroll.ref.current;
      const field = input.current;
      const end = actions.current;
      const keyboard = Keyboard.metrics();
      if (!list || !field?.isFocused() || !end || !keyboard) return;
      list.measureInWindow((_x, top, _w, height) => {
        const bottom = Math.min(top + height, keyboard.screenY);
        if (bottom <= top || !field.isFocused() || !Keyboard.isVisible()) return;
        // Wait for the extra scroll range to be laid out before trying to use it.
        const overlap = Math.ceil(top + height - bottom);
        if (overlap !== gap) return setGap(overlap);
        field.measureInWindow((_left, y) => end.measureInWindow((_l, buttonY, _width, h) => {
          if (end !== actions.current || !field.isFocused() || !Keyboard.isVisible()) return;
          // For very large text prioritize the start of the field and leave Done scrollable.
          const delta = Math.min(y - top - 4, buttonY + h + 4 - bottom);
          if (delta > 0) list.scrollTo({ y: scroll.metrics.current.y + delta, animated: false });
        }));
      });
    });
  }, [actions, enabled, gap, input, scroll]);
  useEffect(() => () => { if (enabled) setGap(0); }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    const show = Keyboard.addListener('keyboardDidShow', reveal);
    const hide = Keyboard.addListener('keyboardDidHide', () => setGap(0));
    reveal();
    return () => { show.remove(); hide.remove(); };
  }, [enabled, reveal]);
  return { reveal, margin: enabled && gap ? { marginBottom: gap } : undefined };
}
