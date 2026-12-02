/**
 * Smoke-test builds only (EXPO_PUBLIC_SELF_CHECK=1): the drag check the emulator test opens with a link
 * (features/selfCheck/DragCheck). The condition is a build-time constant, so every other build drops that module and
 * this route shows nothing.
 */
const DragCheckScreen: (() => React.JSX.Element) | null = process.env.EXPO_PUBLIC_SELF_CHECK === '1'
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  ? require('@/features/selfCheck/DragCheck').DragCheckScreen
  : null;

export default function SelfCheckDrag() {
  return DragCheckScreen ? <DragCheckScreen /> : null;
}
