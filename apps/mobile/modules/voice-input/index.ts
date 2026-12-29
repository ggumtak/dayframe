import { requireOptionalNativeModule } from 'expo';

/** A mounted text field, by its React tag. */
export interface VoiceField {
  text: string;
  start: number;
  end: number;
  focused: boolean;
  /** The keyboard is still putting a syllable together. */
  composing: boolean;
  /** What happened to the text since it was last read, in order. */
  edits?: { start: number; removed: string; inserted: string }[];
}

export interface Replacement {
  /** Nothing happens unless the field still holds this. */
  expected: string;
  start: number;
  end: number;
  insert: string;
  /** The cursor goes behind the new words. Otherwise it stays where it was in the text. */
  follow: boolean;
  /** Nothing happens unless `start`..`end` is still what is selected. */
  atSelection: boolean;
  /** Also in the middle of a syllable, which ends it. */
  force: boolean;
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
  /** False when the app is not in front. */
  start(id: number, onDevice: boolean, language: string): Promise<boolean>;
  /** Waits for the last words. */
  stop(): Promise<void>;
  /** At once. The words shown so far still come as `final`. */
  finish(): Promise<void>;
  /** Asks the phone to download the language. Only after a tap on a button that says so. */
  download(language: string): Promise<boolean>;
  /** Rejects when the field is no longer on screen. `settle` ends a syllable being composed. */
  readField(tag: number, settle: boolean): Promise<VoiceField>;
  /** The changes of the field that was read last are not needed any more. */
  leaveField(): Promise<void>;
  /** Changes the text as the keyboard would. */
  replaceInField(tag: number, change: Replacement): Promise<boolean>;
  addListener(event: 'voice', listener: (event: VoiceEvent) => void): { remove(): void };
}

/** Android only. Null on the web and on builds made before the module was added. */
export default requireOptionalNativeModule<VoiceInput>('DayframeVoiceInput');
