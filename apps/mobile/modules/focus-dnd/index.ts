import { requireOptionalNativeModule } from 'expo';

interface FocusDnd {
  /** Whether the owner let Dayframe switch Do Not Disturb (설정 > 방해 금지 접근 허용). */
  hasAccess(): boolean;
  openAccessSettings(): void;
  /** Whether the phone is in any Do Not Disturb state right now, whoever turned it on. */
  isQuiet(): boolean;
  /**
   * The instant (epoch ms) until which a focus session wants silence; 0 ends it. Android keeps Do Not Disturb on
   * until then and turns it off on time by itself, even while the React Native timer is asleep.
   */
  setUntil(epochMs: number): void;
}

/** Android only. Null on web and on builds made before the module was added. */
export default requireOptionalNativeModule<FocusDnd>('DayframeFocusDnd');
