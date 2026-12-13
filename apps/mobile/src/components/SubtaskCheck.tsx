import { useEffect, useState } from 'react';
import { type GestureResponderEvent, Platform, Pressable, type PressableProps } from 'react-native';

import { useKeyHandler } from '@/features/keyboard/manager';
import { matchesCombo } from '@/features/keyboard/normalize';
import { haptic } from '@/lib/haptics';

import { HOLD_DELAY_MS } from './sortableLogic';
import { useSortableRow } from './SortableList';
import { createSubtaskTap, type SubtaskAction } from './subtaskTap';

/** One checkbox target for the square and its title. Leave hold-and-drag to the editor's sortable list. */
export function SubtaskCheck({
  label, checked, onToggle, onMenu, listOwnsHold, onPressIn, style, children,
}: Pick<PressableProps, 'onPressIn' | 'style' | 'children'> & {
  label: string; checked: boolean; onToggle: () => void; onMenu: () => void; listOwnsHold?: boolean;
}) {
  const [tap] = useState(createSubtaskTap);
  const [focused, setFocused] = useState(false);
  useEffect(() => tap.cancel, [tap]);
  const { pressBlocked } = useSortableRow();
  const track = ({ nativeEvent }: GestureResponderEvent) => {
    const point = nativeEvent.changedTouches?.[0] ?? nativeEvent;
    tap.move(point.pageX, point.pageY, nativeEvent.touches?.length ?? 1);
  };
  const menu = () => {
    if (pressBlocked()) return;
    haptic.medium();
    onMenu();
  };
  const toggle = () => {
    if (pressBlocked()) return;
    if (checked) haptic.light();
    else haptic.success();
    onToggle();
  };
  const dispatch = (action: SubtaskAction) => {
    if (action === 'menu') menu();
    if (action === 'toggle') toggle();
  };
  // Don't let the screen's list cursor act on a parent behind a focused checkbox.
  useKeyHandler((event) => {
    if (event.modal || event.editing) return false;
    if (matchesCombo(event, 'space') || matchesCombo(event, 'enter') || matchesCombo(event, 'x') || matchesCombo(event, 'c')) {
      if (!event.repeat) toggle();
      return true;
    }
    return false;
  }, { enabled: focused });
  return (
    <Pressable
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onKeyDown={(event) => {
        const { key, shiftKey, repeat } = event.nativeEvent;
        if (key === 'ContextMenu' || (shiftKey && key === 'F10')) {
          event.preventDefault();
          if (!repeat) menu();
        }
      }}
      accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked }} aria-checked={checked}
      accessibilityHint="길게 누르면 하위 작업 메뉴가 열립니다"
      accessibilityActions={[{ name: 'longpress', label: '하위 작업 메뉴' }]}
      onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'longpress') menu(); }}
      // Web delivers pointer moves before its first touchmove (often only after 16 px).
      onPointerDown={({ nativeEvent, timeStamp }) => {
        if (nativeEvent.pointerType !== 'touch') tap.start(nativeEvent.pageX, nativeEvent.pageY, 1, timeStamp);
      }}
      onPointerMove={({ nativeEvent }) => {
        if (nativeEvent.buttons) tap.move(nativeEvent.pageX, nativeEvent.pageY, 1);
      }}
      onPointerCancel={tap.cancel}
      onTouchStart={({ nativeEvent, timeStamp }) => {
        const point = nativeEvent.touches[0] ?? nativeEvent;
        tap.start(point.pageX, point.pageY, nativeEvent.touches.length, nativeEvent.timestamp ?? timeStamp);
      }}
      onTouchMove={track}
      onTouchEnd={(event) => {
        track(event);
        dispatch(tap.release(event.nativeEvent.timestamp ?? event.timeStamp));
        // A synthetic click at the release point must not hit the newly opened menu.
        if (Platform.OS === 'web' && event.cancelable && tap.consumed()) event.preventDefault();
      }}
      onTouchCancel={tap.cancel}
      onPressIn={onPressIn}
      onLongPress={listOwnsHold ? undefined : () => tap.queueMenu(menu)}
      delayLongPress={HOLD_DELAY_MS}
      onPress={({ nativeEvent, timeStamp }) => {
        // Keyboard and accessibility activation need no preceding touch.
        const activate = !nativeEvent || (Platform.OS === 'web' ? 'detail' in nativeEvent && nativeEvent.detail === 0
          : !nativeEvent.touches);
        if (activate) toggle();
        else dispatch(tap.release(nativeEvent.timestamp ?? timeStamp, true));
      }}
      style={style}>
      {children}
    </Pressable>
  );
}
