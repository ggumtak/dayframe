import { type ReactNode, type RefObject, useCallback, useRef, useState } from 'react';
import {
  type HostInstance, KeyboardAvoidingView, type ScrollViewInstance, type StyleProp, StyleSheet, View, type ViewStyle,
} from 'react-native';

import { KeyboardScrollContext } from './useRevealInput';

/**
 * KeyboardAvoidingView compares the keyboard's screen position with its own frame, which is only
 * relative to its parent. Anything above that parent (the status-bar inset, a top chrome strip)
 * is then missing from the lift, and a bar at the bottom stays partly behind the keyboard.
 * This measures where the content really starts on screen and hands that over as the offset.
 * `scroll`: the ScrollView inside, for the fields in it that use `useRevealInput`.
 */
export function ScreenKeyboardAvoid({ children, style, scroll }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; scroll?: RefObject<ScrollViewInstance | null>;
}) {
  const box = useRef<HostInstance>(null);
  const [top, setTop] = useState(0);
  const measure = useCallback(() => {
    box.current?.measureInWindow((_x, y) => {
      if (Number.isFinite(y)) setTop(prior => (Math.abs(prior - y) < 0.5 ? prior : y));
    });
  }, []);
  return (
    <View ref={box} style={styles.fill} onLayout={measure}>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={top} style={style ?? styles.fill}>
        {scroll ? <KeyboardScrollContext.Provider value={scroll}>{children}</KeyboardScrollContext.Provider> : children}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
