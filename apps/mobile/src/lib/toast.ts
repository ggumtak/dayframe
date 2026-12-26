export interface Toast {
  id: number;
  message: string;
  /** Opt in only for user completions, never for skipped or undone records. */
  cheer?: boolean;
  tone?: 'default' | 'error';
  actionLabel?: string;
  onAction?: () => void;
  /** A second choice beside the action, such as typing the amount instead. Taking it ends the undo. */
  extra?: { label: string; onPress: () => void };
  /** Milliseconds on screen, when the usual time does not fit. */
  duration?: number;
  /**
   * For an undo that covers several items: only another undo ends it early. An error (one of the items failed) and any
   * other message wait until it is gone; a `blocked` reason steps in and gives it back.
   */
  othersWait?: boolean;
  /** Runs when the toast goes away without its action being used. */
  onDismiss?: () => void;
}

/**
 * The rule: a toast is allowed only when the screen itself does not already tell the user. An error and an action
 * (undo) say so by themselves; a plain toast needs one of these reasons (`toastRule.test.ts` counts those without):
 * - `blocked`: a tap did nothing, or less than asked, and this is why.
 * - `background`: it happened by itself or off this screen (a break ended, a routine was recorded, sync still waits).
 * - `unseen`: it worked, but nothing on screen shows it (a file saved, text copied where Android shows no sign).
 *
 * Only `blocked` promises that nothing changed, so only that brings back the undo it covers. A message without a
 * reason may report a newer change, which the older undo would overwrite, so it ends that undo.
 */
export type ToastReason = 'blocked' | 'background' | 'unseen';

export interface ShowToastOptions extends Omit<Toast, 'id' | 'message'> {
  why?: ToastReason;
}

/** What every `ToastHost` renders: the current toast and which host (the top-most mounted one) shows it. */
export interface ToastSnapshot {
  toast: Toast | null;
  hostId: number | null;
  /** The visible message predates a newly opened sheet. Never replay its celebration. */
  carried?: boolean;
}

/** Undo and other actions. The full time stays: a quieter toast must not be a harder one to catch. */
export const TOAST_ACTION_DURATION = 5500;
/** An error is rare and easily missed, so it stays longest. A tap closes it. */
export const TOAST_ERROR_DURATION = 6000;
/** A short plain message leaves quickly; a longer one gets the time it takes to read, up to `TOAST_MAX_DURATION`. */
export const TOAST_PLAIN_DURATION = 2000;
export const TOAST_MAX_DURATION = 6000;
/** An undo that stepped aside for a reason or an error comes back for at least this long. */
export const TOAST_RESUME_DURATION = 3000;
/** Past this age an undo no longer steps aside but ends, so repeated messages cannot hold back a delete for ever. */
export const TOAST_UNDO_LIMIT = 15_000;
/** An error covered sooner than this has not been read. */
export const TOAST_ERROR_READ = 2500;
/** What an action that takes back the owner's last change is called. */
const UNDO_LABELS = ['실행 취소', '되돌리기'];
const SHORT_MESSAGE = 14;
const PER_CHARACTER = 90;

function hasAction(toast: Pick<Toast, 'actionLabel' | 'onAction'> | null | undefined): boolean {
  return Boolean(toast?.actionLabel && toast?.onAction);
}

/** Display duration in milliseconds for a given toast. */
export function toastDurationFor(toast: Pick<Toast, 'message' | 'tone' | 'actionLabel' | 'onAction' | 'duration'>): number {
  if (toast.duration) return toast.duration;
  if (hasAction(toast)) return TOAST_ACTION_DURATION;
  if (toast.tone === 'error') return TOAST_ERROR_DURATION;
  return Math.min(TOAST_MAX_DURATION, TOAST_PLAIN_DURATION + Math.max(0, toast.message.length - SHORT_MESSAGE) * PER_CHARACTER);
}

/**
 * Lines the message may take. "제목 완료" stays on one, cut in the middle so both ends show; the other completions name
 * the next task or date, and a reason must not be cut.
 */
export function toastLinesFor(toast: Pick<Toast, 'message' | 'tone' | 'cheer'>, largeText: boolean): number {
  if (toast.cheer && toast.message.endsWith(' 완료')) return 1;
  return (toast.tone === 'error' ? 4 : 3) + (largeText ? 2 : 0);
}

/*
 * One small store for the app's single toast. Hosts (the root one and one inside each visible Sheet, whose RN Modal
 * would otherwise cover the root host) only render it; the store owns the timer, so a toast survives a host
 * unmounting (a sheet closing) and is shown by the next host down.
 *
 * A background message waits for the undo on screen (`deferredToast`, also where an unread error waits). After a
 * message that changed nothing the undo returns (`heldUndo`); after anything else it ends, sending what it held back.
 */
let snapshot: ToastSnapshot = { toast: null, hostId: null };
let deferredToast: Toast | null = null;
let heldUndo: { toast: Toast; left: number } | null = null;
let shownAt = 0;
let endsAt = 0;
let undoSince = 0;
/** The newest action messages. One of them again after an error means the owner tried again. */
let recentActions: string[] = [];
let returnedErrorId = 0;
let counter = 0;
let hostCounter = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const hosts: number[] = [];
const listeners = new Set<() => void>();

function emit(next: ToastSnapshot): void {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function topHost(): number | null {
  return hosts.length > 0 ? hosts[hosts.length - 1] : null;
}

/** Whether a sheet or another modal is in front, so that something drawn on the page behind it is not seen. */
export function toastOverSheet(): boolean {
  return hosts.length > 1;
}

function clearTimer(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function dropDeferred(): void {
  if (!deferredToast) return;
  const dropped = deferredToast;
  deferredToast = null;
  dropped.onDismiss?.();
}

function dropHeldUndo(): void {
  const held = heldUndo;
  heldUndo = null;
  held?.toast.onDismiss?.();
}

function present(toast: Toast, duration = toastDurationFor(toast), resumed = false): void {
  if (hosts.length === 0) {
    toast.onDismiss?.();
    return;
  }
  // A resumed completion keeps its undo but does not cheer again.
  emit({ toast, hostId: topHost(), ...(resumed ? { carried: true } : {}) });
  shownAt = Date.now();
  endsAt = shownAt + duration;
  timer = setTimeout(() => {
    timer = null;
    close(true, true);
  }, duration);
}

/** Once the screen is free: the undo that stepped aside first, then the message that waited. */
function showNextIfIdle(): void {
  if (snapshot.toast !== null) return;
  if (heldUndo) {
    const { toast, left } = heldUndo;
    heldUndo = null;
    present(toast, left, true);
  } else if (deferredToast) {
    const next = deferredToast;
    deferredToast = null;
    if (next.tone === 'error') returnedErrorId = next.id;
    present(next);
  }
}

/** Takes the current toast off screen; `dismissed` runs its `onDismiss` (it expired or was replaced). */
function close(dismissed: boolean, showNext: boolean): Toast | null {
  const active = snapshot.toast;
  clearTimer();
  if (active) emit({ toast: null, hostId: topHost() });
  if (dismissed) active?.onDismiss?.();
  if (showNext) showNextIfIdle();
  return active;
}

/** Keeps the error on screen for later, without ending it. */
function setErrorAside(): void {
  dropDeferred();
  deferredToast = snapshot.toast;
  clearTimer();
}

/**
 * Whether the undo may come back after a message that covers it. An error often says that very action failed ("완료"
 * must not return after it), but a delete that is still only hidden has sent nothing yet, so its undo does.
 */
function stillFits(undo: Toast, isError: boolean, why?: ToastReason): boolean {
  const age = Date.now() - undoSince;
  return age >= 0 && age < TOAST_UNDO_LIMIT && (why === 'blocked' || (isError && !!undo.onDismiss));
}

/** Shows a short message from anywhere, including outside React (query caches, timers). See `ToastReason` for when. */
export function showToast(message: string, options: ShowToastOptions = {}): void {
  const { why, ...rest } = options;
  const toast: Toast = { id: ++counter, message, ...rest };
  if (hosts.length === 0) {
    // Nobody can see it, so it must not cost an undo that a host may still show.
    toast.onDismiss?.();
    return;
  }
  const active = snapshot.toast;
  const isError = toast.tone === 'error';
  const waits = why === 'background';
  // What failed may have worked since: the same action again, or a plain message that something is done.
  const settled = hasAction(toast) ? recentActions.includes(toast.message) : !isError && !waits && why !== 'blocked';
  // An error covered before anyone could read it is shown once more afterwards, unless it is settled or a newer one came.
  const unread = !!active && !isError && !settled && active.tone === 'error' && !hasAction(active)
    && active.id !== returnedErrorId && Date.now() - shownAt < TOAST_ERROR_READ;
  const guarded = !!(heldUndo?.toast ?? active)?.othersWait;
  if (settled && !(guarded && !hasAction(toast)) && deferredToast?.tone === 'error') dropDeferred();
  if (hasAction(toast) && (!guarded || (!isError && UNDO_LABELS.includes(toast.actionLabel ?? '')))) {
    // The newest action wins; a waiting message still gets its turn after it.
    dropHeldUndo();
    if (unread) setErrorAside();
    else close(true, false);
    undoSince = Date.now();
    recentActions = [...recentActions, toast.message].slice(-5);
    present(toast);
    return;
  }
  if (guarded ? isError || why !== 'blocked'
    : active && waits && !isError && (heldUndo || hasAction(active) || active.tone === 'error')) {
    if (deferredToast?.tone === 'error') {
      toast.onDismiss?.();
      return;
    }
    dropDeferred();
    deferredToast = toast;
    return;
  }
  const covered = hasAction(active) ? active : null;
  const undo = heldUndo?.toast ?? covered;
  if (undo && stillFits(undo, isError, why)) {
    if (covered) {
      const left = Math.min(toastDurationFor(covered), Math.max(TOAST_RESUME_DURATION, endsAt - Date.now()));
      heldUndo = { toast: covered, left };
      clearTimer();
    }
  } else {
    dropHeldUndo();
  }
  if (deferredToast && (deferredToast.tone === 'error' ? isError : !heldUndo)) dropDeferred();
  if (unread) setErrorAside();
  else if (!covered || heldUndo?.toast !== covered) close(true, false);
  present(toast);
}

/** Runs the undo on screen, or the one that stepped aside (its button or a keyboard shortcut); false when none. */
export function triggerActiveToastAction(): boolean {
  const active = snapshot.toast;
  if (active && hasAction(active)) {
    close(false, false);
    active.onAction?.();
    showNextIfIdle();
    return true;
  }
  if (!heldUndo) return false;
  const { toast } = heldUndo;
  heldUndo = null;
  toast.onAction?.();
  return true;
}

/** Runs the second choice of the toast on screen, which then goes away like one that was replaced. */
export function triggerActiveToastExtra(): boolean {
  const extra = snapshot.toast?.extra;
  if (!extra) return false;
  close(true, true);
  extra.onPress();
  return true;
}

/** Hides the current toast now, running its `onDismiss`. */
export function dismissToast(): void {
  close(true, true);
}

/**
 * Ends the undo on screen, or the one that stepped aside, sending what it held back: once signed out or closed the app
 * no longer could. Other messages, an error too, stay. `sparing` leaves one that makes others wait.
 */
export function endUndo(sparing = false): void {
  if (sparing && (heldUndo?.toast ?? snapshot.toast)?.othersWait) return;
  dropHeldUndo();
  if (hasAction(snapshot.toast)) close(true, true);
}

export function getToastSnapshot(): ToastSnapshot {
  return snapshot;
}

export function subscribeToastStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A new host id; a host takes one when it is created and registers it while mounted. */
export function newToastHostId(): number {
  return ++hostCounter;
}

/** Registers a mounted host; the most recently registered one renders the toast. Returns its unregister. */
export function registerToastHost(id: number): () => void {
  hosts.push(id);
  emit({ ...snapshot, hostId: topHost(), carried: !!snapshot.toast });
  return () => {
    const index = hosts.indexOf(id);
    if (index < 0) return;
    hosts.splice(index, 1);
    emit({ ...snapshot, hostId: topHost() });
  };
}

/** The query cache's own warning when the device could not save (data/client.ts). */
const DISK_WRITE_FAILED = '기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.';
let lastDiskWarning = Number.NEGATIVE_INFINITY;

/**
 * `onError` for a local store whose failed save must not go unnoticed (diary, mistake notes, weekly memo,
 * insights). Writes only, at most one toast every 10 s, so a full disk doesn't flash on every keystroke.
 */
export function warnLocalWrite(operation: 'read' | 'write', now = Date.now()): void {
  if (operation !== 'write' || now - lastDiskWarning < 10_000) return;
  lastDiskWarning = now;
  // Not about the undo on screen, which still works.
  showToast(DISK_WRITE_FAILED, { tone: 'error', why: 'blocked' });
}
