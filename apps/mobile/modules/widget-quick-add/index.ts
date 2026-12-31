import { requireOptionalNativeModule } from 'expo';

/**
 * `at` (ms) and `zone`: when and where it was written. `seen`: set once the app began to put it in the diary, so it may be
 * there already. How often its day held the same words before that.
 */
export interface DiaryNote { id: string; text: string; at: number; zone: string; seen: number | null }

export interface WidgetQuickAddNativeModule {
  isAvailable(): boolean;
  setAccentColor(lightHex: string, darkHex: string): void;
  /**
   * What the 관찰일기 widget's window saved for this account, oldest first, and what was saved while nobody was signed in.
   * It stays until `dropDiaryNotes`. From now until `leaveDiary` what is written there belongs to this account.
   */
  diaryNotes(account: string): Promise<DiaryNote[]>;
  /** Called before a note is put in the diary, so that a run that is cut off is known the next time. */
  tryDiaryNote(id: string, seen: number): Promise<void>;
  dropDiaryNotes(ids: string[]): Promise<void>;
  /** Signed out. What waits and what is half written stays that account's. */
  leaveDiary(): Promise<void>;
  addListener(event: 'onDiaryNote', listener: () => void): { remove(): void };
}

/** Android only. Null on iOS, on the web, and in builds made before the module was added. */
export default requireOptionalNativeModule<WidgetQuickAddNativeModule>('DayframeWidgetQuickAdd');
