import type { ReleaseInfo } from './version';

/** The web build never installs anything. */
export const holdApkInstall = (_busy: () => boolean) => () => {};
export const addRingTimes = (_read: () => unknown[] | Promise<unknown[]>) => () => {};
export const cancelIdleInstall = () => {};
export const readyApk = (_release: ReleaseInfo): null => null;
export function useApkAuto(_release: ReleaseInfo | null): void {}
