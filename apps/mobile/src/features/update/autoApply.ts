/** Shorter absences keep the screen as it was: people come back to finish what they were looking at. */
export const AWAY_MS = 30 * 60_000;
/** Lets the first sync, a finished routine and a leftover message start before asking whether anything is going on. */
export const SETTLE_MS = 400;
/** Past this the app no longer looks like it is still opening. */
export const LATE_MS = 2000;

/** Everything that decides it, read at one moment. A new kind of running or unsaved thing belongs here. */
export interface Moment {
  /** The downloaded update, or null when none (or none with an id) waits. */
  updateId: string | null;
  runningId: string | null;
  /** The update this phone last tried to start by itself. */
  triedId: string | null;
  awayMs: number;
  sinceReturnMs: number;
  /** The app is in front. */
  inFront: boolean;
  /** On a tab itself, with no screen opened from it. */
  onTab: boolean;
  /** A touch, a key, or a link or notification that opened something, since the app was left. */
  used: boolean;
  /** The app was first opened by a link, which a restart would open again. */
  openedByLink: boolean;
  /** Anything that takes Back: a menu, a selection, an editor, the drawer. */
  somethingOpen: boolean;
  sheetOpen: boolean;
  fieldFocused: boolean;
  /** Typed into a box that keeps it nowhere. */
  unsavedText: boolean;
  /** A message on screen, perhaps with an undo that still holds a delete back. */
  messageShown: boolean;
  /** A picker, a permission question, a backup, or a tap on a widget or notification at work. */
  workGoingOn: boolean;
  focusRunning: boolean;
  onBreak: boolean;
  /** Chosen for the next focus and not started. */
  focusChosen: boolean;
  taskRun: boolean;
  routineRun: boolean;
  meditation: boolean;
  workout: boolean;
  /** An answer on its way, or a suggestion not yet accepted. */
  assistantWaiting: boolean;
  apkUpdate: boolean;
  /** Changes on their way to the server, or not on disk. */
  unsent: boolean;
}

/** What holds back anything that closes the app, whenever it does. */
export type GoingOn = Omit<Moment,
  'updateId' | 'runningId' | 'triedId' | 'awayMs' | 'sinceReturnMs' | 'inFront' | 'used' | 'openedByLink'>;

const never = [
  'used', 'openedByLink', 'somethingOpen', 'sheetOpen', 'fieldFocused', 'unsavedText', 'messageShown', 'workGoingOn',
  'focusRunning', 'onBreak', 'focusChosen', 'taskRun', 'routineRun', 'meditation', 'workout', 'assistantWaiting', 'apkUpdate', 'unsent',
] as const satisfies readonly (keyof Moment)[];

/** Why the downloaded update must not restart the app now, or null when it may. */
export function heldBy(m: Moment): keyof Moment | null {
  if (!m.updateId) return 'updateId';
  if (m.updateId === m.runningId) return 'runningId';
  if (m.updateId === m.triedId) return 'triedId';
  // Written so that a missing or broken time holds it back too.
  if (!(m.awayMs >= AWAY_MS)) return 'awayMs';
  if (!(m.sinceReturnMs >= 0 && m.sinceReturnMs <= LATE_MS)) return 'sinceReturnMs';
  if (!m.inFront) return 'inFront';
  if (!m.onTab) return 'onTab';
  return never.find((key) => m[key]) ?? null;
}

export interface Ports {
  look: () => Promise<Omit<Moment, 'triedId'>>;
  /** Puts everything on disk. False when that failed. */
  save: () => Promise<boolean>;
  tried: () => Promise<string | null>;
  remember: (id: string | null) => Promise<void>;
  /** Lays the plain start colour over the app, so that no tap falls between the last look and the restart. */
  cover: () => Promise<void>;
  uncover: () => void;
  apply: () => Promise<void>;
}

/**
 * One try, soon after the app came back. The id is on disk before the restart, so an update that does not start, or
 * comes back as the same version, is left to the banner and the next cold start. True when the restart was asked for;
 * in every other case the app is uncovered again.
 */
export async function tryUpdate({ look, save, tried, remember, cover, uncover, apply }: Ports): Promise<boolean> {
  const triedId = await tried();
  let updateId: string | null = null;
  const clear = async () => {
    const now = await look();
    const same = updateId === null || updateId === now.updateId;
    updateId = now.updateId;
    return same && heldBy({ ...now, triedId }) === null;
  };
  if (!await clear()) return false;
  if (!await save() || !await clear()) return false;
  let restarting = false;
  try {
    await cover();
    if (!await clear()) return false;
    await remember(updateId);
    if (!await clear()) {
      await remember(triedId);
      return false;
    }
    await apply();
    restarting = true;
    return true;
  } finally {
    if (!restarting) uncover();
  }
}
