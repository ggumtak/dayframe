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
  /** The owner has put up another picture since: it is left alone until 켜기 is asked for again. */
  replaced: boolean;
}

interface Resolution {
  lockScreen(): LockScreenState;
  /** The 다짐 to draw, kept natively so the picture changes with the app closed. Null leaves the picture as it is. */
  setText(text: string | null): Promise<void>;
  /** Puts the picture up at once, over whatever is there. False when Android refused. */
  turnOn(): Promise<boolean>;
  turnOff(): Promise<void>;
  /** The phone's photo picker, and a copy of what was picked. False when none was. */
  pickPhoto(): Promise<boolean>;
  usePhoto(on: boolean): Promise<void>;
  /** A small JPEG as a data URI. */
  preview(text: string | null, photo: boolean, width: number): Promise<string>;
  /** Takes our picture off the lock screen. */
  clearPicture(): Promise<void>;
  /** Off, and nothing of this account left: text, photo and picture. */
  forget(): Promise<void>;
  openWallpapers(): void;
  /** The hours at which the widget is redrawn: the start of the day and the evening. */
  setTurns(dayStartHour: number, eveningHour: number): void;
  /** Texts shared to the app, oldest first. They stay until dropShared, so none is lost on the way to its screen. */
  waitingShared(): string[];
  dropShared(count: number): void;
  addListener(event: 'onShared', listener: () => void): { remove(): void };
}

/** Android only. Null on web and on builds made before the module was added. */
export default requireOptionalNativeModule<Resolution>('DayframeResolution');
