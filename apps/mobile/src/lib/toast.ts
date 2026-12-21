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

export interface ShowToastOptions extends Omit<Toast, 'id' | 'message'> {
  /**
   * When true and an action toast is currently on screen (and this toast has no action or error of its own),
   * queue it to show after the active action toast ends instead of clobbering the user's Undo button.
   */
  deferIfAction?: boolean;
}

/** What every `ToastHost` renders: the current toast and which host (the top-most mounted one) shows it. */
export interface ToastSnapshot {
  toast: Toast | null;
  hostId: number | null;
  /** The visible message predates a newly opened sheet. Never replay its celebration. */
  carried?: boolean;
}

/** Legacy default export kept for compatibility. */
export const TOAST_DURATION = 4200;
/** Action toasts (e.g. 실행 취소) stay up longer so the user has comfortable time to tap. */
export const TOAST_ACTION_DURATION = 5500;
/** Error toasts stay long enough to read without rushing. */
export const TOAST_ERROR_DURATION = 4500;
/** Plain confirmations exit briskly instead of lingering. */
export const TOAST_PLAIN_DURATION = 2800;

function hasAction(toast: Pick<Toast, 'actionLabel' | 'onAction'> | null | undefined): boolean {
  return Boolean(toast?.actionLabel && toast?.onAction);
}

/** Display duration in milliseconds for a given toast kind. */
export function toastDurationFor(toast: Pick<Toast, 'tone' | 'actionLabel' | 'onAction'>): number {
  if (hasAction(toast)) return TOAST_ACTION_DURATION;
  if (toast.tone === 'error') return TOAST_ERROR_DURATION;
  return TOAST_PLAIN_DURATION;
}

/*
 * One small store for the app's single toast. Hosts (the root one and one inside each visible Sheet, whose RN Modal
 * would otherwise cover the root host) only render it; the store owns the timer, so a toast survives a host
 * unmounting (a sheet closing) and is shown by the next host down.
 */
let snapshot: ToastSnapshot = { toast: null, hostId: null };
let deferredToast: Toast | null = null;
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

function present(toast: Toast): void {
  if (hosts.length === 0) {
    toast.onDismiss?.();
    return;
  }
  emit({ toast, hostId: topHost() });
  timer = setTimeout(() => {
    timer = null;
    close(true, true);
  }, toastDurationFor(toast));
}

function flushDeferredIfIdle(): void {
  if (snapshot.toast !== null || !deferredToast) return;
  const next = deferredToast;
  deferredToast = null;
  present(next);
}

/** Takes the current toast off screen; `dismissed` runs its `onDismiss` (it expired or was replaced). */
function close(dismissed: boolean, flushDeferred: boolean): Toast | null {
  const active = snapshot.toast;
  clearTimer();
  if (active) emit({ toast: null, hostId: topHost() });
  if (dismissed) active?.onDismiss?.();
  if (flushDeferred) flushDeferredIfIdle();
  return active;
}

/** Shows a short message from anywhere, including outside React (query caches, timers). */
export function showToast(message: string, options: ShowToastOptions = {}): void {
  const { deferIfAction = false, ...rest } = options;
  const toast: Toast = { id: ++counter, message, ...rest };
  const isPlain = !hasAction(toast) && toast.tone !== 'error';
  if (deferIfAction && isPlain && hosts.length > 0 && hasAction(snapshot.toast)) {
    dropDeferred();
    deferredToast = toast;
    return;
  }
  dropDeferred();
  close(true, false);
  present(toast);
}

/** Runs the current toast's action (its button or a keyboard shortcut); false when it has none. */
export function triggerActiveToastAction(): boolean {
  const active = snapshot.toast;
  if (!active || !hasAction(active)) return false;
  close(false, false);
  active.onAction?.();
  flushDeferredIfIdle();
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
