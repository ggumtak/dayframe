import { AWAY_MS } from './autoApply.ts';
import { type ReleaseInfo, type UpdateFailure, versionCodeOf } from './version.ts';

/**
 * When a new APK is fetched ahead and installed without a tap. No platform imports, so it runs under node:test;
 * apkAuto.ts connects it to the phone.
 */

/** The app has to have been left this long, as for an over-the-air update: a dismissed quick add keeps its text for ten minutes. */
export const IDLE_DELAY_MS = AWAY_MS;
/** An update that found no quiet moment in this time waits for the app to be opened again. */
export const IDLE_EXPIRY_MS = 3 * 24 * 60 * 60_000;
export const DOWNLOAD_RETRY_MS = 60 * 60_000;
/** Downloads of one release that may fail before it is left to a tap. */
export const DOWNLOAD_TRIES = 3;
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

/** What went wrong with one build, kept over restarts so that 57 MB are not fetched again at each. */
export interface ApkRecord {
  build: number;
  fails: number;
  failedAt: number;
  /** Not fetched or installed ahead any more: a bad file, or Android wants a tap. */
  givenUp: boolean;
}

export function parseApkRecord(raw: string | null): ApkRecord | null {
  try {
    const { build, fails, failedAt, givenUp } = JSON.parse(raw ?? 'null') as ApkRecord;
    return Number.isInteger(build) && Number.isInteger(fails) && Number.isFinite(failedAt) && typeof givenUp === 'boolean'
      ? { build, fails, failedAt, givenUp } : null;
  } catch {
    return null;
  }
}

export interface ApkAutoPhone {
  now(): number;
  installedBuild(): number;
  /** Whether the app is on screen. */
  active(): boolean;
  /** Nothing would be lost by closing the app, and everything is on disk. */
  readyToClose(): Promise<boolean>;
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
  recall(): Promise<ApkRecord | null>;
  remember(record: ApkRecord): Promise<void>;
}

export function createApkAuto(phone: ApkAutoPhone) {
  let target: { release: ReleaseInfo; build: number } | null = null;
  let ready: { build: number; uri: string } | null = null;
  let running: AbortController | null = null;
  /** Raised whenever the app comes back, so an arming that was under way is dropped. */
  let turn = 0;
  let record: ApkRecord | null = null;
  let recalled: Promise<void> | null = null;

  const recordFor = (build: number): ApkRecord => (record?.build === build ? record : { build, fails: 0, failedAt: 0, givenUp: false });
  async function note(next: ApkRecord): Promise<void> {
    record = next;
    await phone.remember(next).catch(() => {});
  }
  // Without the record nothing is fetched: a bad release would come down at every start.
  const recall = () => (recalled ??= phone.recall().then((found) => { record ??= found; }, (error) => { recalled = null; throw error; }));

  async function check(release: ReleaseInfo, build: number, signal: AbortSignal): Promise<void> {
    await recall();
    const known = recordFor(build);
    const kept = phone.saved();
    if (kept && await phone.refusal(kept, build) === null) {
      if (!signal.aborted) ready = { build, uri: kept };
      return;
    }
    const since = phone.now() - known.failedAt;
    if (signal.aborted || known.givenUp || (known.fails > 0 && since >= 0 && since < DOWNLOAD_RETRY_MS)) return;
    if (!await phone.freeNetwork() || signal.aborted) return;
    try {
      const uri = await phone.download(release, signal);
      const why = await phone.refusal(uri, build);
      if (why === null) {
        if (!signal.aborted) ready = { build, uri };
        return;
      }
      phone.remove();
      // Cut short counts as a failed download; anything else will not get better.
      if (why !== 'unreadable') return await note({ ...known, givenUp: true });
    } catch {
      // Counted below, unless it was stopped on purpose.
    }
    if (signal.aborted) return;
    const fails = known.fails + 1;
    await note({ build, fails, failedAt: phone.now(), givenUp: fails >= DOWNLOAD_TRIES });
  }

  /** Fetches the release while the app is open, on a network that costs nothing. */
  async function prepare(): Promise<void> {
    if (!target || running || ready?.build === target.build || !phone.active() || phone.silent() !== 'yes') return;
    const controller = running = new AbortController();
    try {
      await check(target.release, target.build, controller.signal);
    } catch {
      // An unreadable file or record: the next time the app is opened tries again.
    } finally {
      running = null;
    }
    if (controller.signal.aborted) return prepare();
    if (!phone.active()) await left();
  }

  /** The app went to the background: hands the update to Android's job, unless something is going on. */
  async function left(): Promise<void> {
    const mine = ++turn;
    if (!target || ready?.build !== target.build || recordFor(target.build).givenUp) return;
    const { uri, build } = ready;
    const stale = () => mine !== turn || phone.active() || target?.build !== build;
    try {
      const times = await phone.ringTimes();
      // Asked last, so that the answer is not old when the install is handed over.
      if (stale() || !await phone.readyToClose() || stale()) return;
      const now = phone.now();
      const quiet = quietTimes(times, now);
      const answer = await phone.arm(uri, build, IDLE_DELAY_MS, now + IDLE_EXPIRY_MS, quiet);
      if (stale()) phone.disarm();
      if (answer === 'missing') ready = null;
      else if (answer === 'needs-tap' || answer === 'tried') await note({ ...recordFor(build), givenUp: true });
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
      const next = release && build && build > phone.installedBuild() ? { release, build } : null;
      if (target?.build === next?.build) return Promise.resolve();
      target = next;
      running?.abort();
      turn++;
      phone.disarm();
      return prepare();
    },
    /** While a release is being fetched ahead. */
    fetching: () => running !== null,
    /** Drops an arming that is under way. */
    drop(): void { turn++; },
    /** Deletes a download that is of no more use: installed since, broken or another app's. Once per start. */
    async tidy(): Promise<void> {
      const kept = phone.saved();
      if (!kept || running || ready) return;
      // No release has build 0, so a usable file is refused for its version alone.
      const why = await phone.refusal(kept, 0);
      if (why !== 'other-version' && !running && !ready) phone.remove();
    },
    /** The checked download of that release, so that an update by hand need not fetch it again. */
    readyFor(release: ReleaseInfo): string | null {
      return ready && ready.build === expectedBuild(release) ? ready.uri : null;
    },
  };
}
