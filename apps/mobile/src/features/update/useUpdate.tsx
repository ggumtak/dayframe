import { useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { keys } from '@/data/keys';
import { ScreenTracker } from '@/features/diagnostics/ScreenTracker';
import { haptic } from '@/lib/haptics';

import { fetchLatestRelease, installedApp } from './check';
import {
  canSelfUpdate, cleanUpDownloadedApk, downloadApk, hasInstallPermission, installApk, openInstallPermissionSettings, UpdateError,
} from './installer';
import {
  downloadOta, isOtaAvailable, otaEnabled, restartIntoUpdate, runningUpdateDate, useOtaPending, useOtaStartupRunning,
} from './ota';
import {
  computeCheckFailed, type InstalledApp, isNewer, isRequired, OTA_BACKGROUND_POLL_MS, type ReleaseInfo,
  shouldRunBackgroundOtaCheck, type UpdateFailure,
} from './version';

export type UpdatePhase =
  | { name: 'idle' }
  | { name: 'permission' }
  | { name: 'downloading'; progress: number | null }
  | { name: 'installing' }
  | { name: 'error'; message: string };

/** The over-the-air side of "업데이트 확인": checked alongside any APK release. */
export type OtaPhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'failed';

interface UpdateValue {
  installed: InstalledApp;
  /** When the running over-the-air update was published; null while running the APK's own code. */
  runningUpdateDate: Date | null;
  release: ReleaseInfo | null;
  available: boolean;
  required: boolean;
  isChecking: boolean;
  checkFailed: boolean;
  lastChecked: number;
  phase: UpdatePhase;
  ota: OtaPhase;
  /** Whether "update now" can download and install the release on this device. */
  action: 'install' | 'none';
  check: () => void;
  /** Quietly checks and downloads an OTA update in the background without flashing errors or spinners. */
  checkOtaSilently: () => void;
  start: () => void;
  cancel: () => void;
  /** Restarts into the downloaded over-the-air update. */
  restart: () => void;
  openPermissionSettings: () => void;
}

const messages: Record<UpdateFailure, string> = {
  untrusted: '설치 파일을 확인할 수 없습니다. 잠시 후 다시 확인해 주세요.',
  download: '다운로드하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
  'wrong-app': '다른 앱의 설치 파일이어서 설치를 중단했습니다.',
  'wrong-signer': '앱 서명이 달라 바로 업데이트할 수 없습니다. 기존 앱을 삭제한 뒤 새로 설치해 주세요.',
  'not-newer': '다운로드한 파일이 현재 버전보다 최신이 아닙니다.',
  unreadable: '다운로드한 파일이 손상되었습니다. 다시 시도해 주세요.',
  cancelled: '',
  restart: '앱을 다시 시작하지 못했습니다. 앱을 완전히 종료한 뒤 다시 열면 적용됩니다.',
};

export const releaseQuery = {
  queryKey: keys.update, queryFn: fetchLatestRelease, staleTime: 60_000, retry: 1,
  meta: { persist: false },
};

const UpdateContext = createContext<UpdateValue | null>(null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  const installed = useMemo(() => installedApp(), []);
  const updateDate = useMemo(() => runningUpdateDate(), []);
  const otaPending = useOtaPending();
  const otaStartupRunning = useOtaStartupRunning();
  const query = useQuery({
    ...releaseQuery, refetchInterval: OTA_BACKGROUND_POLL_MS, refetchIntervalInBackground: false,
  });
  const release = query.data ?? null;
  const [phase, setPhase] = useState<UpdatePhase>({ name: 'idle' });
  const [ota, setOta] = useState<OtaPhase>('idle');
  const [otaCheckedAt, setOtaCheckedAt] = useState(0);
  const checking = useRef(false);
  const otaBgChecking = useRef(false);
  const lastOtaBgCheckAt = useRef(0);
  const otaStateRef = useRef({ ota, pending: otaPending, startupRunning: otaStartupRunning });
  const abort = useRef<AbortController | null>(null);
  const available = !!release && isNewer(release, installed);
  const action: UpdateValue['action'] = available && canSelfUpdate && release?.apkUrl ? 'install' : 'none';

  useEffect(() => {
    otaStateRef.current = { ota, pending: otaPending, startupRunning: otaStartupRunning };
  }, [ota, otaPending, otaStartupRunning]);

  // A previous APK update may have left its download in the cache; remove it once start-up has settled,
  // but never while a download started in the meantime is writing that same file.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!abort.current) cleanUpDownloadedApk();
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  /** Quietly checks for an OTA update in the background and downloads it so the Today banner surfaces automatically. */
  const checkOtaSilently = useCallback(() => {
    const now = Date.now();
    const { ota: currentOta, pending, startupRunning } = otaStateRef.current;
    if (!shouldRunBackgroundOtaCheck({
      enabled: otaEnabled,
      ota: currentOta,
      pending,
      startupRunning,
      inFlight: checking.current || otaBgChecking.current,
      lastCheckedAt: lastOtaBgCheckAt.current,
      now,
    })) return;
    otaBgChecking.current = true;
    lastOtaBgCheckAt.current = now;
    void (async () => {
      try {
        if (await isOtaAvailable()) {
          if (await downloadOta()) {
            setOta('ready');
            setOtaCheckedAt(Date.now());
          }
        }
      } catch {
        // Transient background errors stay silent so Settings' checkFailed is not poisoned.
      } finally {
        otaBgChecking.current = false;
      }
    })();
  }, []);

  // Run a quiet OTA check once launch settles, whenever the app returns to the foreground, and every 5 minutes.
  useEffect(() => {
    if (!otaEnabled || otaStartupRunning) return;
    checkOtaSilently();
  }, [otaStartupRunning, checkOtaSilently]);

  useEffect(() => {
    if (!otaEnabled) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') checkOtaSilently();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') checkOtaSilently();
    }, OTA_BACKGROUND_POLL_MS);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [checkOtaSilently]);

  const download = async (target: ReleaseInfo) => {
    const controller = new AbortController();
    abort.current = controller;
    // A download that was cancelled and replaced by a newer one must not touch the newer one's state.
    const current = () => abort.current === controller;
    setPhase({ name: 'downloading', progress: 0 });
    try {
      const file = await downloadApk(target, (progress) => {
        if (current()) setPhase({ name: 'downloading', progress });
      }, controller.signal);
      if (!current()) return;
      setPhase({ name: 'installing' });
      haptic.success();
      await installApk(file);
      // The system installer takes over; if the user backs out, the button is ready again.
      if (current()) setPhase({ name: 'idle' });
    } catch (error) {
      if (!current()) return;
      const reason = error instanceof UpdateError ? error.reason : 'download';
      setPhase(reason === 'cancelled' ? { name: 'idle' } : { name: 'error', message: messages[reason] });
      if (reason !== 'cancelled') haptic.warning();
    } finally {
      if (current()) abort.current = null;
    }
  };
  const resume = useRef(download);
  useEffect(() => {
    resume.current = download;
  });

  /** Checks both OTA and APK releases so a pending OTA never hides a newer or mandatory APK. */
  const check = async () => {
    if (checking.current || abort.current || phase.name === 'permission' || phase.name === 'installing') return;
    setPhase({ name: 'idle' });
    checking.current = true;
    let otaFailed = false;
    try {
      if (otaEnabled && !otaBgChecking.current && !otaStateRef.current.pending && ota !== 'ready' && ota !== 'checking' && ota !== 'downloading') {
        try {
          setOta('checking');
          if (await isOtaAvailable()) {
            setOta('downloading');
            if (await downloadOta()) {
              setOta('ready');
              setOtaCheckedAt(Date.now());
              haptic.success();
            } else {
              setOta('idle');
            }
          } else {
            setOta('idle');
          }
        } catch {
          otaFailed = true;
          setOta('failed');
        }
        const checkedNow = Date.now();
        lastOtaBgCheckAt.current = checkedNow;
        setOtaCheckedAt(checkedNow);
      }
      const refetched = await query.refetch();
      // A clean APK version check clears a transient OTA error so it does not poison `checkFailed`.
      if (otaFailed && !refetched.isError) {
        setOta('idle');
      }
    } finally {
      checking.current = false;
    }
  };

  const start = () => {
    if (!release || phase.name === 'downloading' || phase.name === 'installing') return;
    if (action !== 'install') return;
    if (!hasInstallPermission()) {
      setPhase({ name: 'permission' });
      return;
    }
    void download(release);
  };

  // Coming back from Android's settings with the permission granted continues the update unprompted.
  const waitingForPermission = phase.name === 'permission';
  useEffect(() => {
    if (!waitingForPermission || !release) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && hasInstallPermission()) void resume.current(release);
    });
    return () => subscription.remove();
  }, [waitingForPermission, release]);

  const value: UpdateValue = {
    installed, runningUpdateDate: updateDate, release, available, required: !!release && available && isRequired(release, installed),
    isChecking: query.isFetching || ota === 'checking' || ota === 'downloading',
    checkFailed: computeCheckFailed({ queryIsError: query.isError, queryIsSuccess: query.isSuccess, ota }),
    lastChecked: Math.max(query.dataUpdatedAt, otaCheckedAt), phase, ota, action,
    check: () => void check(),
    checkOtaSilently,
    start,
    cancel: () => {
      abort.current?.abort();
      abort.current = null;
      setPhase({ name: 'idle' });
    },
    restart: () => {
      restartIntoUpdate().catch(() => setPhase({ name: 'error', message: messages.restart }));
    },
    openPermissionSettings: openInstallPermissionSettings,
  };
  return (
    <UpdateContext.Provider value={value}>
      {/* Mounted here because this provider wraps every route; it re-renders only itself. */}
      <ScreenTracker />
      {children}
    </UpdateContext.Provider>
  );
}

export function useUpdate(): UpdateValue {
  const value = useContext(UpdateContext);
  if (!value) throw new Error('useUpdate must be used inside UpdateProvider');
  return value;
}
