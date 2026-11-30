import { requireOptionalNativeModule } from 'expo';

interface FocusGuard {
  isEnabled(): boolean;
  openSettings(): void;
  configure(apps: string[], scopes: string[]): void;
  setFocusUntil(epochMs: number): void;
  setRoutine(group: string): void;
}

export default requireOptionalNativeModule<FocusGuard>('DayframeFocusGuard');
