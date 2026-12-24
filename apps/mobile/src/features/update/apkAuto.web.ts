import type { ReleaseInfo } from './version';

/** The web build never installs anything. */
export const fetchingApk = () => false;
export const readyApk = (_release: ReleaseInfo): null => null;
export function useApkAuto(_release: ReleaseInfo | null): void {}
