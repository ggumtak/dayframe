interface Phone {
  /** 집중 앱 차단 as the owner saved it. Only ever read here. */
  choices: () => { apps: readonly string[]; scopes: readonly string[] };
  configure: (apps: string[], scopes: string[]) => void;
  /** A routine run closes every app that is not allowed: lets `app` through, or with none restores the owner's list. */
  allowInRun: (app?: string) => void;
  /** Throws when the app is not on this phone. */
  launch: (app: string) => void;
  inFront: () => boolean;
  /** Calls `back` the next time Dayframe comes to the front after leaving it. Returns how to stop waiting. */
  onReturn: (back: () => void) => () => void;
}

export type OpenResult = 'opened' | 'missing' | 'background';

/**
 * Opens linked apps and keeps 집중 앱 차단 from sending them home. The guard gets the saved list without the apps of
 * the task or habit being focused on, and without the app opened last until Dayframe is in front again.
 */
export function createOpener(phone: Phone) {
  let focused: readonly string[] = [];
  let opened: string | undefined;
  let stopWaiting: (() => void) | undefined;

  const sync = () => {
    const { apps, scopes } = phone.choices();
    phone.configure(apps.filter(app => app !== opened && !focused.includes(app)), [...scopes]);
  };
  const release = () => {
    stopWaiting?.();
    stopWaiting = undefined;
    if (opened === undefined) return;
    opened = undefined;
    phone.allowInRun();
    sync();
  };

  return {
    /** The apps that belong to the focus in progress; also call it when the saved list changes. */
    setFocused(apps: readonly string[]) {
      focused = apps;
      sync();
    },
    open(app: string): OpenResult {
      if (!phone.inFront()) return 'background';
      release();
      opened = app;
      // Before the launch, so the guard never sees the app as blocked.
      sync();
      phone.allowInRun(app);
      try {
        phone.launch(app);
      } catch {
        release();
        return 'missing';
      }
      stopWaiting = phone.onReturn(release);
      return 'opened';
    },
    release,
  };
}
