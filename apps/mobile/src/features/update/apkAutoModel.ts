import { type ReleaseInfo, type UpdateFailure, versionCodeOf } from './version.ts';

/**
 * When a new APK is fetched ahead and installed without a tap. No platform imports, so it runs under node:test;
 * apkAuto.ts connects it to the phone.
 */

/** The app has to have been left this long before an update may install. */
export const IDLE_DELAY_MS = 5 * 60_000;
/** An update that found no quiet moment in this time waits for the app to be opened again. */
export const IDLE_EXPIRY_MS = 3 * 24 * 60 * 60_000;
export const DOWNLOAD_RETRY_MS = 60 * 60_000;
const MAX_QUIET_TIMES = 200;

/** The build number a release must turn out to have. */
export function expectedBuild(release: Pick<ReleaseInfo, 'version' | 'versionCode'>): number | null {
  return release.versionCode ?? versionCodeOf(release.version);
}

/** The coming times the app has to ring at, soonest first; one install attempt never needs more. */
export function quietTimes(times: readonly unknown[], now: number): number[] {
  return [...new Set(times)]
    .filter((at): at is number => typeof at === 'number' && at > now - 60_000 && at < now + IDLE_EXPIRY_MS + 60_000)
    .sort((a, b) => a - b).slice(0, MAX_QUIET_TIMES);
}

const refusals: Record<string, UpdateFailure> = {
  unreadable: 'unreadable', 'wrong-app': 'wrong-app', 'wrong-signer': 'wrong-signer', 'not-newer': 'not-newer', 'other-version': 'untrusted',
};

/**
 * What to do after a tapped session install answered: nothing more, open Android's installer the old way, or tell
 * why the file is refused. A cancelled one is not offered again at once, and a file that failed a check never is.
 */
export function afterSession(answer: string): 'done' | 'open-installer' | { failure: UpdateFailure } {
  if (answer.startsWith('refused:')) {
    const why = answer.slice('refused:'.length);
    // Certificates this Android cannot read: its installer compares them itself, after asking the user.
    return why === 'unknown-signer' ? 'open-installer' : { failure: refusals[why] ?? 'untrusted' };
  }
  return answer === 'prompted' || answer === 'aborted' || answer === 'timeout' ? 'done' : 'open-installer';
}

export interface ApkAutoPhone {
  now(): number;
  /** Whether the app is on screen. */
  active(): boolean;
  /** Whether closing the app now would lose or interrupt something. */
  busy(): boolean;
  silent(): string;
  freeNetwork(): Promise<boolean>;
  ringTimes(): Promise<unknown[]>;
  /** A complete or broken download from earlier. */
  saved(): string | null;
  download(release: ReleaseInfo, signal: AbortSignal): Promise<string>;
  remove(): void;
  refusal(uri: string, build: number): Promise<string | null>;
  arm(uri: string, build: number, delayMs: number, expiresAt: number, quiet: number[]): Promise<string>;
  disarm(): void;
}

export function createApkAuto(phone: ApkAutoPhone) {
  let target: { release: ReleaseInfo; build: number } | null = null;
  let ready: { build: number; uri: string } | null = null;
  let running: AbortController | null = null;
  let failedAt = -Infinity;
  /** Raised whenever the app comes back, so an arming that was under way is dropped. */
  let turn = 0;
  const givenUp = new Set<number>();

  /** Fetches the release while the app is open, on a network that costs nothing. */
  async function prepare(): Promise<void> {
    if (!target || running || ready?.build === target.build || givenUp.has(target.build) || !phone.active()) return;
    if (phone.silent() !== 'yes' || phone.now() - failedAt < DOWNLOAD_RETRY_MS) return;
    const { release, build } = target;
    const controller = running = new AbortController();
    try {
      let uri = phone.saved();
      if (!uri || await phone.refusal(uri, build) !== null) {
        if (!await phone.freeNetwork() || controller.signal.aborted) return;
        uri = await phone.download(release, controller.signal);
        if (await phone.refusal(uri, build) !== null) {
          phone.remove();
          givenUp.add(build);
          return;
        }
      }
      if (!controller.signal.aborted) ready = { build, uri };
    } catch {
      if (!controller.signal.aborted) failedAt = phone.now();
    } finally {
      running = null;
    }
    if (controller.signal.aborted) return prepare();
    if (!phone.active()) await left();
  }

  /** The app went to the background: hands the update to Android's job, unless something is going on. */
  async function left(): Promise<void> {
    const mine = ++turn;
    if (!target || ready?.build !== target.build || givenUp.has(target.build) || phone.busy()) return;
    const { uri, build } = ready;
    const stale = () => mine !== turn || phone.active() || target?.build !== build || phone.busy();
    try {
      const now = phone.now();
      const quiet = quietTimes(await phone.ringTimes(), now);
      if (stale()) return;
      const answer = await phone.arm(uri, build, IDLE_DELAY_MS, now + IDLE_EXPIRY_MS, quiet);
      if (stale()) phone.disarm();
      if (answer === 'missing') ready = null;
      else if (answer !== 'armed' && answer !== 'failed') givenUp.add(build);
    } catch {
      // Unknown alarms or a failed call: leave the update for the next time the app is left.
      if (mine === turn) phone.disarm();
    }
  }

  /** The app is on screen again. */
  async function entered(): Promise<void> {
    turn++;
    phone.disarm();
    await prepare();
  }

  return {
    prepare, left, entered,
    /** The release to install, or null while there is none or an update by hand is under way. */
    aim(release: ReleaseInfo | null): Promise<void> {
      const build = release && expectedBuild(release);
      if (target?.build === (build ?? undefined)) return Promise.resolve();
      target = release && build ? { release, build } : null;
      running?.abort();
      turn++;
      phone.disarm();
      return prepare();
    },
    /** Something that must not be cut off has begun, also from a widget or a notification. */
    hold(): void {
      turn++;
      phone.disarm();
    },
    /** The checked download of that release, so that an update by hand need not fetch it again. */
    readyFor(release: ReleaseInfo): string | null {
      return ready && ready.build === expectedBuild(release) ? ready.uri : null;
    },
  };
}
