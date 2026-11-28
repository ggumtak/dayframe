export interface Toast {
  id: number;
  message: string;
  tone?: 'default' | 'error';
  actionLabel?: string;
  onAction?: () => void;
  /** Runs when the toast goes away without its action being used. */
  onDismiss?: () => void;
}

/** What every `ToastHost` renders: the current toast and which host (the top-most mounted one) shows it. */
export interface ToastSnapshot {
  toast: Toast | null;
  hostId: number | null;
}

export const TOAST_DURATION = 4200;

/*
 * One small store for the app's single toast. Hosts (the root one and one inside each visible Sheet, whose RN Modal
 * would otherwise cover the root host) only render it; the store owns the timer, so a toast survives a host
 * unmounting (a sheet closing) and is shown by the next host down.
 */
let snapshot: ToastSnapshot = { toast: null, hostId: null };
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

/** Takes the current toast off screen; `dismissed` runs its `onDismiss` (it expired or was replaced). */
function close(dismissed: boolean): Toast | null {
  const active = snapshot.toast;
  clearTimer();
  if (active) emit({ toast: null, hostId: topHost() });
  if (dismissed) active?.onDismiss?.();
  return active;
}

/** Shows a short message from anywhere, including outside React (query caches, timers). */
export function showToast(message: string, options: Omit<Toast, 'id' | 'message'> = {}): void {
  const toast: Toast = { id: ++counter, message, ...options };
  close(true);
  if (hosts.length === 0) {
    toast.onDismiss?.();
    return;
  }
  emit({ toast, hostId: topHost() });
  timer = setTimeout(() => {
    timer = null;
    close(true);
  }, TOAST_DURATION);
}

/** Runs the current toast's action (its button or a keyboard shortcut); false when it has none. */
export function triggerActiveToastAction(): boolean {
  const active = snapshot.toast;
  if (!active || !active.actionLabel || !active.onAction) return false;
  close(false);
  active.onAction();
  return true;
}

/** Hides the current toast now, running its `onDismiss`. */
export function dismissToast(): void {
  close(true);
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
  emit({ toast: snapshot.toast, hostId: topHost() });
  return () => {
    const index = hosts.indexOf(id);
    if (index < 0) return;
    hosts.splice(index, 1);
    emit({ toast: snapshot.toast, hostId: topHost() });
  };
}
