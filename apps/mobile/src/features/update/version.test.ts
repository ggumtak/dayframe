import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  APK_CACHE_MAX_AGE_MS, compareVersions, computeCheckFailed, fetchGithubRelease, fromGithubRelease, isNewer, isRequired,
  isStaleApk, isTrustedApkUrl, newestRelease, OTA_BACKGROUND_POLL_MS, OTA_BACKGROUND_STALE_MS, parseVersion, readableNotes, resolveUpdateMode,
  shouldRunBackgroundOtaCheck, updateBannerKey, updateDateLabel, versionCodeOf,
} from './version.ts';

test('versions parse and compare numerically', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(parseVersion('1.10.0-beta.1'), [1, 10, 0]);
  assert.equal(parseVersion('nightly'), null);
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.ok(compareVersions('1.0.0', '1.0.1') < 0);
  assert.equal(compareVersions('v2.0.0', '2.0.0'), 0);
  assert.ok(compareVersions(null, '0.0.1') < 0);
});

test('the build number matches the release workflow', () => {
  assert.equal(versionCodeOf('1.2.3'), 10203);
  assert.equal(versionCodeOf('v12.0.45'), 120045);
  assert.equal(versionCodeOf('1.100.0'), null);
  assert.equal(versionCodeOf('latest'), null);
});

test('an update is offered only for a strictly newer release', () => {
  const release = { version: '1.2.0', versionCode: 10200 };
  assert.equal(isNewer(release, { version: '1.1.9', build: 10109 }), true);
  assert.equal(isNewer(release, { version: '1.2.0', build: 10200 }), false);
  assert.equal(isNewer(release, { version: '1.3.0', build: 10300 }), false);
  // Without a build number on either side, fall back to the version string.
  assert.equal(isNewer({ version: '1.2.0', versionCode: null }, { version: '1.1.0', build: 99999 }), true);
  assert.equal(isNewer(release, { version: '1.2.0', build: null }), false);
  assert.equal(isNewer(release, { version: null, build: null }), true);
});

test('a release below the minimum supported version is required', () => {
  assert.equal(isRequired({ minSupportedVersion: '1.1.0' }, { version: '1.0.5', build: 10005 }), true);
  assert.equal(isRequired({ minSupportedVersion: '1.1.0' }, { version: '1.1.0', build: 10100 }), false);
  assert.equal(isRequired({ minSupportedVersion: null }, { version: '0.0.1', build: 1 }), false);
  assert.equal(isRequired({ minSupportedVersion: '1.1.0' }, { version: null, build: null }), false);
});

const repo = 'ggumtak/dayframe';

test('only APK assets of the app\'s own repository are trusted for download', () => {
  assert.equal(isTrustedApkUrl('https://github.com/ggumtak/dayframe/releases/download/v1.2.0/dayframe.apk', repo), true);
  assert.equal(isTrustedApkUrl('http://github.com/ggumtak/dayframe/releases/download/v1.2.0/dayframe.apk', repo), false);
  assert.equal(isTrustedApkUrl('https://github.com/someone/else/releases/download/v1.2.0/dayframe.apk', repo), false);
  assert.equal(isTrustedApkUrl('https://github.com/ggumtak/dayframe-evil/releases/download/v1/x.apk', repo), false);
  assert.equal(isTrustedApkUrl('https://github.com.evil.example/ggumtak/dayframe/releases/download/v1/x.apk', repo), false);
  assert.equal(isTrustedApkUrl('https://github.com/ggumtak/dayframe/releases/download/v1/x.apk?next=https://evil.example', repo), false);
  assert.equal(isTrustedApkUrl('https://github.com/ggumtak/dayframe/releases/download/v1/../../x.apk', repo), false);
  assert.equal(isTrustedApkUrl('https://example.com/dayframe.apk', repo), false);
  assert.equal(isTrustedApkUrl(null, repo), false);
  assert.equal(isTrustedApkUrl('https://github.com/ggumtak/dayframe/releases/download/v1/x.apk', ''), false);
});

test('GitHub latest-release payloads map to release info', () => {
  const release = fromGithubRelease({
    tag_name: 'v1.4.2', body: ' Faster sync\n', assets: [
      { name: 'dayframe.apk.sha256', browser_download_url: 'https://github.com/ggumtak/dayframe/releases/download/v1.4.2/dayframe.apk.sha256' },
      { name: 'dayframe.apk', browser_download_url: 'https://github.com/ggumtak/dayframe/releases/download/v1.4.2/dayframe.apk' },
    ],
  }, repo);
  assert.deepEqual(release, {
    version: '1.4.2', versionCode: 10402, minSupportedVersion: null, notes: 'Faster sync', source: 'github',
    apkUrl: 'https://github.com/ggumtak/dayframe/releases/download/v1.4.2/dayframe.apk',
  });
  assert.equal(fromGithubRelease({ tag_name: 'v1.5.0', assets: [{ name: 'x.apk', browser_download_url: 'https://github.com/other/repo/releases/download/v1.5.0/x.apk' }] }, repo)?.apkUrl, null);
  assert.equal(fromGithubRelease({ tag_name: 'v1.5.0', assets: [] }, repo)?.apkUrl, null);
  assert.equal(fromGithubRelease({ tag_name: 'v1.5.0', prerelease: true }, repo), null);
  assert.equal(fromGithubRelease({ tag_name: 'weekly' }, repo), null);
  assert.equal(fromGithubRelease(null, repo), null);
});

test('release notes lose GitHub scaffolding and keep what was written', () => {
  const generated = "## What's Changed\n* Sign in automatically by @someone in https://github.com/o/r/pull/4\n\n\n**Full Changelog**: https://github.com/o/r/compare/v1.0.0...v1.0.1";
  assert.equal(readableNotes(generated), '• Sign in automatically');
  assert.equal(readableNotes('- 시간 인식 개선\n- **뽀모도로** 추가\n'), '• 시간 인식 개선\n• 뽀모도로 추가');
  assert.equal(readableNotes(''), '');
});

test('the running over-the-air update is labelled with its local date', () => {
  const now = new Date(2026, 10, 24, 9, 0);
  assert.equal(updateDateLabel(new Date(2026, 10, 24, 3, 0), now), '11월 24일 업데이트');
  assert.equal(updateDateLabel(new Date(2025, 11, 31, 23, 0), now), '2025년 12월 31일 업데이트');
  assert.equal(updateDateLabel(null, now), null);
  assert.equal(updateDateLabel(new Date(Number.NaN), now), null);
});

test('a cached APK is deleted once installed, unreadable or abandoned, and kept while it may be installing', () => {
  const now = Date.UTC(2026, 10, 24);
  const fresh = now - 60_000;
  // Installed (same build) or older than the installed build.
  assert.equal(isStaleApk({ versionCode: 10900, modifiedAt: fresh }, 10900, now), true);
  assert.equal(isStaleApk({ versionCode: 10800, modifiedAt: fresh }, 10900, now), true);
  // Not a readable package.
  assert.equal(isStaleApk({ versionCode: null, modifiedAt: fresh }, 10900, now), true);
  // Newer and recent: the system installer may still be reading it.
  assert.equal(isStaleApk({ versionCode: 11000, modifiedAt: fresh }, 10900, now), false);
  // Newer but left for over a day: "update now" downloads afresh anyway.
  assert.equal(isStaleApk({ versionCode: 11000, modifiedAt: now - APK_CACHE_MAX_AGE_MS - 1 }, 10900, now), true);
  // A build that cannot inspect APKs decides by age alone.
  assert.equal(isStaleApk({ versionCode: undefined, modifiedAt: fresh }, 10900, now), false);
  assert.equal(isStaleApk({ versionCode: undefined, modifiedAt: now - APK_CACHE_MAX_AGE_MS - 1 }, 10900, now), true);
  assert.equal(isStaleApk({ versionCode: 11000, modifiedAt: undefined }, null, now), false);
});

test('a new published APK wins over an older backend row and preserves the minimum version', () => {
  const github = fromGithubRelease({ tag_name: 'v2.0.10' }, 'ggumtak/dayframe')!;
  const backend = { ...github, version: '2.0.8', versionCode: 20008, minSupportedVersion: '2.0.7' };
  assert.deepEqual(newestRelease(backend, github), { ...github, minSupportedVersion: '2.0.7' });
  assert.equal(newestRelease(backend, null), backend);
  assert.equal(newestRelease(null, github), github);
});

test('fetchGithubRelease aborts stalled requests on timeout and maps 404 to null', async () => {
  const stalled: typeof fetch = (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')), { once: true });
  });
  await assert.rejects(() => fetchGithubRelease('ggumtak/dayframe', stalled, 20), /Timed out|AbortError/);

  const notFound: typeof fetch = async () => new Response('missing', { status: 404 });
  assert.equal(await fetchGithubRelease('ggumtak/dayframe', notFound, 100), null);

  const ok: typeof fetch = async () => new Response(JSON.stringify({ tag_name: 'v2.1.0', body: 'Fixes', assets: [] }), { status: 200 });
  assert.equal((await fetchGithubRelease('ggumtak/dayframe', ok, 100))?.version, '2.1.0');
});

test('a newer or mandatory APK takes precedence over a pending OTA update', () => {
  assert.equal(resolveUpdateMode({ available: true, required: false, otaReady: true }), 'apk');
  assert.equal(resolveUpdateMode({ available: true, required: true, otaReady: true }), 'apk');
  assert.equal(resolveUpdateMode({ available: false, required: true, otaReady: true }), 'apk');
  assert.equal(resolveUpdateMode({ available: false, required: false, otaReady: true }), 'ota');
  assert.equal(resolveUpdateMode({ available: false, required: false, otaReady: false }), 'none');
});

test('ota failure does not poison checkFailed once the APK version check succeeds cleanly', () => {
  assert.equal(computeCheckFailed({ queryIsError: false, queryIsSuccess: true, ota: 'failed' }), false);
  assert.equal(computeCheckFailed({ queryIsError: true, queryIsSuccess: false, ota: 'failed' }), true);
  assert.equal(computeCheckFailed({ queryIsError: true, queryIsSuccess: false, ota: 'idle' }), true);
  assert.equal(computeCheckFailed({ queryIsError: false, queryIsSuccess: false, ota: 'failed' }), true);
  assert.equal(computeCheckFailed({ queryIsError: false, queryIsSuccess: true, ota: 'idle' }), false);
});

test('shouldRunBackgroundOtaCheck respects enabled state, active work, pending OTA, and cooldown', () => {
  const base = {
    enabled: true,
    ota: 'idle' as const,
    pending: false,
    startupRunning: false,
    inFlight: false,
    lastCheckedAt: 0,
    now: 100_000,
  };
  assert.equal(shouldRunBackgroundOtaCheck(base), true);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, enabled: false }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, pending: true }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, startupRunning: true }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, inFlight: true }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, ota: 'ready' }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, ota: 'checking' }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, ota: 'downloading' }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, ota: 'failed' }), true);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, lastCheckedAt: base.now - OTA_BACKGROUND_STALE_MS + 1 }), false);
  assert.equal(shouldRunBackgroundOtaCheck({ ...base, lastCheckedAt: base.now - OTA_BACKGROUND_STALE_MS }), true);
  // Foreground checks stay; the open-app poll (OTA and release query) is every 30 minutes, not 5.
  assert.equal(OTA_BACKGROUND_POLL_MS, 30 * 60_000);
});

test('updateBannerKey distinguishes each APK version and OTA update id', () => {
  assert.equal(updateBannerKey('apk', '3.1.3', null), 'apk:3.1.3');
  assert.equal(updateBannerKey('apk', null, null), null);
  assert.equal(updateBannerKey('ota', null, 'u-1'), 'ota:u-1');
  assert.equal(updateBannerKey('ota', null, 'u-2'), 'ota:u-2');
  assert.equal(updateBannerKey('ota', null, null), 'ota');
  assert.equal(updateBannerKey('none', '3.1.3', 'u-1'), null);
});
