import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

export interface NativeKeyEvent {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  editing: boolean;
  repeat: boolean;
  modal: boolean;
}

export interface KeySubscription {
  remove(): void;
}

interface HardwareKeysNativeModule {
  isAvailable(): boolean;
  setCaptureConfig(captureTabInInput: boolean, captureArrowsInInput: boolean): void;
  blurFocusedInput(): void;
  /** Builds from before `HardwareKeyScope` existed lack it. */
  hasKeyScope?(): boolean;
  /** Smoke-test builds: injects Ctrl+Backspace & co. into a test field and reports `ok …`, `fail: …` or `skipped: …`. */
  checkWordDeletion?(): Promise<string>;
  addListener(eventName: 'onKeyDown', listener: (event: NativeKeyEvent) => void): KeySubscription;
}

/** Android only. Null on iOS, on the web, and in builds made before the module was added. */
const HardwareKeys = requireOptionalNativeModule<HardwareKeysNativeModule>('DayframeHardwareKeys');
export default HardwareKeys;

interface KeyScopeProps {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

const NativeKeyScope: ComponentType<KeyScopeProps> | null =
  HardwareKeys?.hasKeyScope?.() === true ? requireNativeView<KeyScopeProps>('DayframeHardwareKeys') : null;

/**
 * Wrap a window's content (the app root, a sheet's Modal) in this. On Android its native view takes Ctrl+Backspace
 * and Ctrl+Delete for the focused text field before the IME can swallow them, and deletes a word; elsewhere it is a
 * plain View.
 */
export function HardwareKeyScope({ style, children }: KeyScopeProps) {
  return createElement(NativeKeyScope ?? View, { style }, children);
}
