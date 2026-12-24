import type { ReleaseInfo } from './version';

/** The web build never installs anything. */
export const addRingTimes = (_read: () => unknown[] | Promise<unknown[]>) => () => {};
export const readyApk = (_release: ReleaseInfo): null => null;
export function useApkAuto(_release: ReleaseInfo | null): void {}
