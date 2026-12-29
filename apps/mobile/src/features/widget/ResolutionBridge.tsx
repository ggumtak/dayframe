import { type Href, router, useGlobalSearchParams, usePathname, useRootNavigationState } from 'expo-router';
import { memo, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { useSession } from '@/data/session';
import { dailyReady, dailyResolution, eveningDone, subscribeDaily } from '@/features/insights/daily';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { registerAccountStoreReset } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import resolutionWall from '../../../modules/resolution-wall';
import { leaveAccount, saveResolution } from './render';
import { EVENING_HOUR, widgetResolution } from './resolution';
import { deliver, gaveUp, nextShared, noDelivery, opened, type SharedText } from './shared';

// Another account on this phone: everything of the last one leaves the widgets and the lock screen first.
registerAccountStoreReset(async () => {
  if (!await leaveAccount()) showToast('잠금화면에 마지막 다짐이 남아 있어요. 휴대폰 설정에서 바꿀 수 있어요.', { tone: 'error' });
});

function publish(dayStartHour: number): void {
  if (!claimedAccountId()) return;
  const today = logicalToday(deviceTimeZone(), dayStartHour).toString();
  const resolution = widgetResolution(today, dailyResolution, eveningDone);
  void saveResolution(resolution).catch(() => {});
  void resolutionWall?.setText(resolution?.text ?? null).catch(() => {});
  resolutionWall?.setTurns(dayStartHour, EVENING_HOUR);
}

const CAPTURE = '/resolution/capture';

/** Opens what other apps shared for this account. It leaves Android's side only once the capture screen has taken it. */
function useSharedText(account: string | undefined): void {
  const pathname = usePathname();
  const { text: param } = useGlobalSearchParams<{ text?: string }>();
  const ready = !!useRootNavigationState()?.key;
  const [waiting, setWaiting] = useState<SharedText[]>([]);
  const delivery = useRef(noDelivery());
  const taken = useRef(new Set<string>());
  useEffect(() => {
    if (!account || !resolutionWall) return;
    let left = false;
    const look = () => {
      void resolutionWall?.waitingShared(account).then((texts) => {
        if (left) return;
        if (gaveUp(delivery.current)) delivery.current = noDelivery();
        setWaiting(texts.filter(({ id }) => !taken.current.has(id)));
      }).catch(() => {});
    };
    look();
    const shared = resolutionWall.addListener('onShared', look);
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') look(); });
    return () => { left = true; shared.remove(); app.remove(); delivery.current = noDelivery(); setWaiting([]); };
  }, [account]);
  useEffect(() => {
    const next = nextShared(waiting);
    if (!next || !ready || pathname === '/sign-in' || claimedAccountId() !== account) return;
    const there = pathname === CAPTURE, step = deliver(delivery.current, there, param !== undefined);
    if (step === 'open') {
      delivery.current = opened(delivery.current, next.ids, there);
      router.push({ pathname: CAPTURE, params: { text: next.text } } as unknown as Href);
    }
    if (step !== 'taken') return;
    // Only what was sent: another text may have come meanwhile.
    const { ids } = delivery.current;
    ids.forEach((id) => taken.current.add(id));
    void resolutionWall?.dropShared(ids).catch(() => {});
    delivery.current = noDelivery();
    setWaiting((now) => now.filter(({ id }) => !ids.includes(id)));
  }, [waiting, ready, pathname, param, account]);
}

/** Keeps the 다짐 outside the app (its widget and the lock screen) as it is inside. Renders nothing. */
export const ResolutionBridge = memo(function ResolutionBridge() {
  const { dayStartHour } = usePersonalPrefs();
  const account = useSession().account?.id;
  useEffect(() => {
    let stop: (() => void) | undefined;
    let left = false;
    // Until the records are read "none chosen" only means "not known yet".
    dailyReady().then(() => {
      if (left) return;
      publish(dayStartHour);
      const off = subscribeDaily(() => publish(dayStartHour));
      const app = AppState.addEventListener('change', (state) => { if (state === 'active') publish(dayStartHour); });
      stop = () => { off(); app.remove(); };
    }).catch(() => {});
    return () => { left = true; stop?.(); };
  }, [dayStartHour, account]);
  useSharedText(account);
  return null;
});
