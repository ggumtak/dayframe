import { requireOptionalNativeModule } from 'expo';

export interface LockScreenState {
  /** False where Android lets no app change the wallpaper. */
  supported: boolean;
  on: boolean;
  /** Written over the owner's photo instead of the wall. */
  photo: boolean;
  hasPhoto: boolean;
  /** The picture on the lock screen now is the one drawn here. */
  ours: boolean;
  /** On, but the owner's own picture is there, or it is unknown whose: it is left alone until 켜기 is asked for again. */
  replaced: boolean;
  /** Android did not take the last change, so the picture before it is still there. It is tried again by itself. */
  refused: boolean;
  /** The sentence on our picture, when that is the one there. */
  shown: string | null;
}

interface Resolution {
  lockScreen(): LockScreenState;
  /**
   * The 다짐 to draw, kept natively so the picture changes with the app closed. Null takes the sentence off the picture,
   * also when switched off: only for one the owner certainly has no more. The hours are those of `setTurns`.
   */
  show(text: string | null, dayStartHour: number, eveningHour: number): Promise<void>;
  /** Puts the picture up at once, over whatever is there. False when Android refused. */
  turnOn(): Promise<boolean>;
  turnOff(): Promise<void>;
  /** The phone's photo picker, and a copy of what was picked. False when none was. */
  pickPhoto(): Promise<boolean>;
  usePhoto(on: boolean): Promise<void>;
  /** A small JPEG as a data URI. */
  preview(text: string | null, photo: boolean, width: number): Promise<string>;
  /** Takes our picture off the lock screen, and only ours. False when it is still there. */
  clearPicture(): Promise<boolean>;
  /** Off, and nothing of this account left: text, photo and picture. False when the picture is still there. */
  forget(): Promise<boolean>;
  openWallpapers(): void;
  /** The hours at which the widget is redrawn: the start of the day and the evening. */
  setTurns(dayStartHour: number, eveningHour: number): Promise<void>;
  /**
   * The texts shared while this account was signed in, or while none was, oldest first. They stay until dropShared, so
   * none is lost on the way to its screen. From now until `forget` what is shared belongs to this account.
   */
  waitingShared(account: string): Promise<{ id: string; text: string }[]>;
  dropShared(ids: string[]): Promise<void>;
  addListener(event: 'onShared', listener: () => void): { remove(): void };
}

/** Android only. Null on web and on builds made before the module was added. */
export default requireOptionalNativeModule<Resolution>('DayframeResolution');
