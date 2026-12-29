import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import { clearReminders } from '@/features/reminders/notify';
import { auth, AUTH_STORAGE_KEY } from '@/lib/auth';
import { registerAccountStoreReset } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import live from '../../../modules/focus-live-notification';
import { joinAccount, leaveAccount } from './render';

let here = false;
/** See `holdForSelfCheck`. */
let held = false;
let clearing: Promise<unknown> = Promise.resolve();

/**
 * It is certain that nobody is signed in any more, or somebody else is: nothing of the account that left stays on the
 * widgets, the lock screen or among the alerts. Never for a session that merely could not be read or renewed.
 * Cheap to repeat, and Android does not tell of every failure, so background work does it again while nobody is signed in.
 */
export function accountLeft(): Promise<void> {
  here = false;
  if (held) return clearing.then(() => {});
  // Both can name what is being done, and only the open app takes them away by itself.
  for (const drop of [() => live?.dismiss(), () => live?.dismissWorkout?.()]) {
    try { drop(); } catch { /* One that fails must not keep the others. */ }
  }
  const clear = Promise.all([leaveAccount(), clearReminders()]).then(([wall]) => {
    if (!wall && AppState.currentState === 'active') {
      showToast('잠금화면에 마지막 다짐이 남아 있어요. 휴대폰 설정에서 바꿀 수 있어요.', { tone: 'error' });
    }
  }).catch(() => {});
  clearing = Promise.all([clearing, clear]);
  return clear;
}

/** Someone signed in, or was all along. */
export function accountHere(): void {
  held = false;
  if (here) return;
  here = true;
  void joinAccount().catch(() => {});
}

/**
 * The self-check of a smoke-test build (lib/selfCheck) runs with nobody signed in and leaves an alert and a timer up for
 * the test to read. Nothing there is an account's, so it stays until the first one signs in. No other build calls this.
 */
export function holdForSelfCheck(): void {
  held = true;
}

/**
 * For work Android starts while no screen may be there: clears up after a session that ended, now or in an earlier run
 * that was cut off. True when nobody is signed in. Resolves once nothing is under way.
 */
export async function clearIfSignedOut(): Promise<boolean> {
  await clearing;
  // Unreadable is not signed out.
  const session = await AsyncStorage.getItem(AUTH_STORAGE_KEY).catch(() => undefined);
  if (session !== null) return false;
  await accountLeft();
  return true;
}

// Also when it ends after the background work did. Not awaited: auth holds its lock during this call, and a tap that the
// widgets still save may be waiting for it.
auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') void accountLeft(); });
registerAccountStoreReset(accountLeft);
