/** What the holder needs from the chat. `attempt` returns why nothing was tried, when it may be tried again. */
export interface UndoHolderPorts<C> {
  show: (change: C | null) => void;
  busy: (busy: boolean) => void;
  attempt: (change: C) => Promise<string | null>;
  /** Says it while the row stays. */
  say: (message: string) => void;
  /** The chat is gone: a toast offers the undo, with the reason it has not run yet. */
  offer: (change: C, reason?: string) => void;
  failed: string;
}

/** Holds the newest change of a chat, so that its undo is offered in one place at a time and never lost on the way. */
export function createUndoHolder<C extends { undo: unknown }>(ports: UndoHolderPorts<C>) {
  let latest: C | null = null, running: C | null = null, here = true;
  const put = (next: C | null) => {
    latest = next;
    ports.show(next);
  };
  return {
    enter: () => { here = true; },
    /** True when the chat now offers the undo. `inFront` is asked again at the end: the owner may have gone elsewhere. */
    async keep(build: () => Promise<C | null>, inFront: () => boolean) {
      const next = inFront() ? await build().catch(() => null) : null;
      const shown = here && inFront() ? next : null;
      put(shown);
      return !!shown?.undo;
    },
    async run() {
      const change = latest;
      if (!change?.undo || running) return;
      running = change;
      ports.busy(true);
      try {
        const reason = await ports.attempt(change);
        if (!reason) {
          // A newer change may have taken its place meanwhile.
          if (latest === change) put(null);
        } else if (here) ports.say(reason);
        else ports.offer(change, reason);
      } catch {
        // Some steps may have run, so it is not offered again.
        if (latest === change) put(null);
        ports.say(ports.failed);
      } finally {
        running = null;
        ports.busy(false);
      }
    },
    leave() {
      here = false;
      const change = latest;
      latest = null;
      if (change?.undo && change !== running) ports.offer(change);
    },
  };
}
