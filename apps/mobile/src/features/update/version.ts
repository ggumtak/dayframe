/** Pure release-comparison logic for the in-app updater. No platform imports, so it runs under node:test. */

export interface ReleaseInfo {
  version: string;
  /** Android build number; null when the source does not state one. */
  versionCode: number | null;
  minSupportedVersion: string | null;
  notes: string;
  apkUrl: string | null;
  source: 'backend' | 'github';
}

export interface InstalledApp { version: string | null; build: number | null }

export function parseVersion(value: string | null | undefined): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec((value ?? '').trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Negative when `a` is older than `b`. Unparseable versions sort as oldest. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  const [left, right] = [parseVersion(a) ?? [-1, -1, -1], parseVersion(b) ?? [-1, -1, -1]];
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

/** The build number the release workflow derives from a tag: v1.2.3 -> 10203. */
export function versionCodeOf(version: string | null | undefined): number | null {
  const parts = parseVersion(version);
  return parts && parts[1] < 100 && parts[2] < 100 ? parts[0] * 10000 + parts[1] * 100 + parts[2] : null;
}

export function isNewer(release: Pick<ReleaseInfo, 'version' | 'versionCode'>, installed: InstalledApp): boolean {
  if (release.versionCode !== null && installed.build !== null) return release.versionCode > installed.build;
  return compareVersions(release.version, installed.version) > 0;
}

export function newestRelease(backend: ReleaseInfo | null, github: ReleaseInfo | null): ReleaseInfo | null {
  if (!github || !backend) return github ?? backend;
  const order = compareVersions(github.version, backend.version);
  if (order > 0 || (order === 0 && !backend.apkUrl && github.apkUrl)) {
    return { ...github, minSupportedVersion: backend.minSupportedVersion };
  }
  return backend;
}

/** True when the installed build is older than the oldest one the server still supports. */
export function isRequired(release: Pick<ReleaseInfo, 'minSupportedVersion'>, installed: InstalledApp): boolean {
  return !!release.minSupportedVersion && !!parseVersion(installed.version)
    && compareVersions(installed.version, release.minSupportedVersion) < 0;
}

/** Only APK assets of the app's own GitHub repository (`owner/name`) are ever downloaded and offered for install. */
export function isTrustedApkUrl(url: string | null | undefined, repo: string): url is string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return false;
  const prefix = 'https://github.com/' + repo + '/releases/download/';
  return !!url && url.startsWith(prefix) && /^[\w.%-]+\/[\w.%-]+\.apk$/.test(url.slice(prefix.length));
}

interface GithubRelease {
  tag_name?: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; browser_download_url?: string }[];
}

/** Release notes as plain sentences: GitHub's generated headings, author credits and compare links are dropped. */
export function readableNotes(body: string): string {
  return body.split(/\r?\n/)
    .filter((line) => !/^\s*(#+\s*What's Changed|\*\*Full Changelog\*\*|#+\s*New Contributors)/i.test(line) && !/^https?:\/\/\S+$/.test(line.trim()))
    .map((line) => line.replace(/\s+by @\S+ in https?:\/\/\S+/i, '').replace(/^\s*[*-]\s+/, '• ').replace(/^#+\s*/, '').replace(/\*\*(.+?)\*\*/g, '$1').trimEnd())
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Maps GitHub's "latest release" payload. Null when it is not a usable published version. */
export function fromGithubRelease(payload: unknown, repo: string): ReleaseInfo | null {
  const release = (payload ?? {}) as GithubRelease;
  if (release.draft || release.prerelease || !parseVersion(release.tag_name)) return null;
  const version = parseVersion(release.tag_name)!.join('.');
  const apk = release.assets?.find((asset) => asset.name?.toLowerCase().endsWith('.apk') && isTrustedApkUrl(asset.browser_download_url, repo));
  return {
    version, versionCode: versionCodeOf(version), minSupportedVersion: null, notes: readableNotes(release.body ?? ''),
    apkUrl: apk?.browser_download_url ?? null, source: 'github',
  };
}

/** "11월 24일 업데이트" for the over-the-air update that is running; the year is added once it is not this year's. */
export function updateDateLabel(createdAt: Date | null | undefined, now: Date): string | null {
  if (!createdAt || Number.isNaN(createdAt.getTime())) return null;
  const day = `${createdAt.getMonth() + 1}월 ${createdAt.getDate()}일`;
  return (createdAt.getFullYear() === now.getFullYear() ? day : `${createdAt.getFullYear()}년 ${day}`) + ' 업데이트';
}

/** A downloaded APK left in the cache this long is abandoned: "update now" always downloads afresh. */
export const APK_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the APK an earlier update left in the cache can go. It stays only while it may still be on its way
 * through Android's installer: readable, newer than this build and recent. `versionCode` is null when the file
 * is not a readable package and undefined when this build cannot inspect APKs.
 */
export function isStaleApk(
  cached: { versionCode: number | null | undefined; modifiedAt: number | null | undefined },
  installedBuild: number | null, now: number,
): boolean {
  if (cached.versionCode === null) return true;
  if (cached.versionCode !== undefined && installedBuild !== null && cached.versionCode <= installedBuild) return true;
  return typeof cached.modifiedAt === 'number' && now - cached.modifiedAt > APK_CACHE_MAX_AGE_MS;
}

export const GITHUB_RELEASE_TIMEOUT_MS = 10_000;

/** Fetches GitHub's latest release with an AbortController timeout so slow networks never hang update checks. */
export async function fetchGithubRelease(
  repo: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = GITHUB_RELEASE_TIMEOUT_MS,
): Promise<ReleaseInfo | null> {
  if (!repo) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl('https://api.github.com/repos/' + repo + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('GitHub releases responded with ' + response.status);
    return fromGithubRelease(await response.json(), repo);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decides which update prompt should take precedence. A newer or mandatory APK always wins over a
 * pending OTA update so an older runtime's OTA never hides a required native release.
 */
export function resolveUpdateMode(state: {
  available: boolean;
  required: boolean;
  otaReady: boolean;
}): 'apk' | 'ota' | 'none' {
  if (state.available || state.required) return 'apk';
  if (state.otaReady) return 'ota';
  return 'none';
}

export const OTA_BACKGROUND_STALE_MS = 60_000;
// Coming to the front always checks (after the cooldown above), so the poll is only for a phone left open.
export const OTA_BACKGROUND_POLL_MS = 30 * 60_000;

/**
 * Decides whether a silent background OTA check should run now. Skips while expo-updates' launch
 * check or another check is running, once an update is already ready, or within the cooldown window.
 */
export function shouldRunBackgroundOtaCheck(state: {
  enabled: boolean;
  ota: 'idle' | 'checking' | 'downloading' | 'ready' | 'failed';
  pending: boolean;
  startupRunning: boolean;
  inFlight: boolean;
  lastCheckedAt: number;
  now: number;
  cooldownMs?: number;
}): boolean {
  if (!state.enabled || state.pending || state.startupRunning || state.inFlight) return false;
  if (state.ota === 'ready' || state.ota === 'checking' || state.ota === 'downloading') return false;
  const cooldown = state.cooldownMs ?? OTA_BACKGROUND_STALE_MS;
  if (state.lastCheckedAt > 0 && state.now - state.lastCheckedAt < cooldown) return false;
  return true;
}

/**
 * Stable per-update key for dismissing the Today banner without hiding a subsequent OTA or APK release.
 */
export function updateBannerKey(
  mode: 'apk' | 'ota' | 'none',
  releaseVersion: string | null | undefined,
  otaUpdateId: string | null | undefined,
): string | null {
  if (mode === 'apk') return releaseVersion ? `apk:${releaseVersion}` : null;
  if (mode === 'ota') return otaUpdateId ? `ota:${otaUpdateId}` : 'ota';
  return null;
}

/**
 * Computes whether the update check should be reported as failed. A transient OTA manifest error must
 * not poison `checkFailed` once the APK release check itself has succeeded cleanly.
 */
export function computeCheckFailed(state: {
  queryIsError: boolean;
  queryIsSuccess: boolean;
  ota: 'idle' | 'checking' | 'downloading' | 'ready' | 'failed';
}): boolean {
  return state.queryIsError || (state.ota === 'failed' && !state.queryIsSuccess);
}

export type UpdateFailure = 'untrusted' | 'download' | 'wrong-app' | 'wrong-signer' | 'not-newer' | 'unreadable' | 'cancelled' | 'restart';

export class UpdateError extends Error {
  readonly reason: UpdateFailure;

  constructor(reason: UpdateFailure, message: string) {
    super(message);
    this.name = 'UpdateError';
    this.reason = reason;
  }
}
