export interface Toast {
  id: number;
  message: string;
  /** Opt in only for user completions, never for skipped or undone records. */
  cheer?: boolean;
  tone?: 'default' | 'error';
  actionLabel?: string;
  onAction?: () => void;
  /** Runs when the toast goes away without its action being used. */
  onDismiss?: () => void;
}

/**
 * The rule: a toast is allowed only when the screen itself does not already tell the user. An error and an action
 * (undo) say so by themselves; a plain toast needs one of these reasons (`toastRule.test.ts` counts those without):
 * - `blocked`: a tap did nothing, or less than asked, and this is why.
 * - `background`: it happened by itself or off this screen (a break ended, a routine was recorded, sync still waits).
 * - `unseen`: it worked, but nothing on screen shows it (a file saved, text copied where Android shows no sign).
 */
export type ToastReason = 'blocked' | 'background' | 'unseen';

export interface ShowToastOptions extends Omit<Toast, 'id' | 'message'> {
  why?: ToastReason;
  /** Older spelling of `why: 'background'`: wait until the undo or error on screen has gone. */
  deferIfAction?: boolean;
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
const SHORT_MESSAGE = 14;
const PER_CHARACTER = 90;

function hasAction(toast: Pick<Toast, 'actionLabel' | 'onAction'> | null | undefined): boolean {
  return Boolean(toast?.actionLabel && toast?.onAction);
}

/** Display duration in milliseconds for a given toast. */
export function toastDurationFor(toast: Pick<Toast, 'message' | 'tone' | 'actionLabel' | 'onAction'>): number {
  if (hasAction(toast)) return TOAST_ACTION_DURATION;
  if (toast.tone === 'error') return TOAST_ERROR_DURATION;
  return Math.min(TOAST_MAX_DURATION, TOAST_PLAIN_DURATION + Math.max(0, toast.message.length - SHORT_MESSAGE) * PER_CHARACTER);
}

/*
 * One small store for the app's single toast. Hosts (the root one and one inside each visible Sheet, whose RN Modal
 * would otherwise cover the root host) only render it; the store owns the timer, so a toast survives a host
 * unmounting (a sheet closing) and is shown by the next host down.
 *
 * An undo ends only by being used, swiped away, timing out or giving way to a newer action. A background message waits
 * for it (`deferredToast`); a reason or an error shows at once while the undo steps aside (`heldUndo`) and comes back.
 */
let snapshot: ToastSnapshot = { toast: null, hostId: null };
let deferredToast: Toast | null = null;
let heldUndo: { toast: Toast; left: number } | null = null;
let endsAt = 0;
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
  endsAt = Date.now() + duration;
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

/** Shows a short message from anywhere, including outside React (query caches, timers). See `ToastReason` for when. */
export function showToast(message: string, options: ShowToastOptions = {}): void {
  const { deferIfAction = false, why, ...rest } = options;
  const toast: Toast = { id: ++counter, message, ...rest };
  if (hosts.length === 0) {
    // Nobody can see it, so it must not cost an undo that a host may still show.
    toast.onDismiss?.();
    return;
  }
  if (hasAction(toast)) {
    // The newest action wins, as before; a waiting background message still gets its turn after it.
    dropHeldUndo();
    close(true, false);
    present(toast);
    return;
  }
  const active = snapshot.toast;
  const isError = toast.tone === 'error';
  if (active && !isError && (deferIfAction || why === 'background')
    && (heldUndo || hasAction(active) || active.tone === 'error')) {
    dropDeferred();
    deferredToast = toast;
    return;
  }
  if (active && hasAction(active)) {
    heldUndo = { toast: active, left: Math.max(TOAST_RESUME_DURATION, endsAt - Date.now()) };
    clearTimer();
  } else {
    if (!heldUndo) dropDeferred();
    close(true, false);
  }
  // An error often says that very action failed ("완료" must not come back after it). A delete that is still only
  // hidden has sent nothing yet, so its undo does return.
  if (isError && heldUndo && !heldUndo.toast.onDismiss) heldUndo = null;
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

/** Hides the current toast now, running its `onDismiss`. */
export function dismissToast(): void {
  close(true, true);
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
  showToast(DISK_WRITE_FAILED, { tone: 'error' });
}
