import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard, Platform, type ScrollViewInstance, type StyleProp, StyleSheet, View, type ViewInstance, type ViewStyle,
} from 'react-native';

import { cancelReveal, KeyboardScrollContext, revealTyping } from './useRevealInput';

/**
 * Ends its content at the keyboard. React Native's KeyboardAvoidingView compares the keyboard's screen position with its
 * own frame, which is only relative to its parent, so anything above that parent (the status-bar inset, a top chrome
 * strip) is missing from the lift; and it keeps the old lift when only its place on screen changes. This measures where
 * the content really is, again whenever a banner above it or a split-screen divider moves or resizes it.
 * `scroll`: the ScrollView inside, for the fields in it that use `useRevealInput`.
 */
export function ScreenKeyboardAvoid({ children, style, scroll }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; scroll?: RefObject<ScrollViewInstance | null>;
}) {
  const box = useRef<ViewInstance>(null);
  const [bottom, setBottom] = useState(0);
  const fit = useCallback((opened: boolean) => {
    // Browsers keep the field in view themselves.
    if (Platform.OS === 'web') return;
    if (!Keyboard.metrics()) { setBottom(0); return; }
    box.current?.measureInWindow((_x, y, _width, height) => {
      const keyboard = Keyboard.metrics();
      setBottom(keyboard && Number.isFinite(y + height) ? Math.max(0, y + height - keyboard.screenY) : 0);
      if (scroll) revealTyping(scroll, opened);
    });
  }, [scroll]);
  useEffect(() => {
    const listeners = [
      Keyboard.addListener('keyboardDidShow', () => fit(true)), Keyboard.addListener('keyboardDidHide', () => fit(false)),
    ];
    return () => listeners.forEach(listener => listener.remove());
  }, [fit]);
  // A moving finger, or a native scroll or row drag taking the touch over: the owner decides what shows from here.
  const release = scroll ? () => cancelReveal(scroll) : undefined;
  return (
    <View ref={box} style={styles.fill} onLayout={() => fit(false)} onTouchMove={release} onTouchCancel={release}>
      <View style={[style ?? styles.fill, { paddingBottom: bottom }]}>
        {scroll ? <KeyboardScrollContext.Provider value={scroll}>{children}</KeyboardScrollContext.Provider> : children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
