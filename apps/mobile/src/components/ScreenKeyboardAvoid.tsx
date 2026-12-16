import { type ReactNode, useCallback, useRef, useState } from 'react';
import { type HostInstance, KeyboardAvoidingView, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';

/**
 * KeyboardAvoidingView compares the keyboard's screen position with its own frame, which is only
 * relative to its parent. Anything above that parent (the status-bar inset, a top chrome strip)
 * is then missing from the lift, and a bar at the bottom stays partly behind the keyboard.
 * This measures where the content really starts on screen and hands that over as the offset.
 */
export function ScreenKeyboardAvoid({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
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
        {children}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
