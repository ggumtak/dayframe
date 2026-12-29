import { requireOptionalNativeModule } from 'expo';

/** A mounted text field, by its React tag. */
export interface VoiceField {
  text: string;
  start: number;
  end: number;
  focused: boolean;
  /** The keyboard is still putting a syllable together. */
  composing: boolean;
}

export interface VoiceEvent {
  id: number;
  /** `partial`: the part being said so far. `final`: a part that will not change. `end`: why it is over; the microphone is free. */
  type: 'ready' | 'partial' | 'final' | 'end';
  text: string;
}

export interface VoiceInput {
  /** `device`: Korean inside the phone. `phone`: the phone's usual recogniser, which may send the voice away. */
  check(language: string): Promise<{ device: 'ready' | 'downloadable' | 'none'; phone: boolean }>;
  start(id: number, onDevice: boolean, language: string): Promise<boolean>;
  /** Waits for the last words. */
  stop(): Promise<void>;
  /** At once. The words shown so far still come as `final`. */
  finish(): Promise<void>;
  /** Asks the phone to download the language. Only after a tap on a button that says so. */
  download(language: string): Promise<boolean>;
  /** Rejects when the field is no longer on screen. */
  readField(tag: number): Promise<VoiceField>;
  /**
   * Types `insert` over `start`..`end` as the keyboard would, unless the field no longer holds `expected`. With `follow`
   * the cursor goes behind it, otherwise it stays where it was in the text.
   */
  replaceInField(tag: number, expected: string, start: number, end: number, insert: string, follow: boolean): Promise<boolean>;
  addListener(event: 'voice', listener: (event: VoiceEvent) => void): { remove(): void };
}

/** Android only. Null on the web and on builds made before the module was added. */
export default requireOptionalNativeModule<VoiceInput>('DayframeVoiceInput');
