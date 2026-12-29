import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';

import { clearReminders } from '@/features/reminders/notify';
import { auth, AUTH_STORAGE_KEY } from '@/lib/auth';
import { registerAccountStoreReset } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import { joinAccount, leaveAccount } from './render';

/** All of the last account is certainly gone. Not known when a run begins: an earlier one may have been cut off. */
let gone = false;
/** Goes up with every change of who is here, so a slow clearing does not count for the account after it. */
let changes = 0;
let here = false;
let clearing: Promise<void> = Promise.resolve();

/**
 * It is certain that nobody is signed in any more, or somebody else is: nothing of the account that left stays on the
 * widgets, the lock screen or among the planned alerts. Never for a session that merely could not be read or renewed.
 * What fails is tried again by the next background work (`clearIfSignedOut`) and the next start of the app.
 */
export function accountLeft(): Promise<void> {
  gone = here = false;
  const change = ++changes;
  const clear = Promise.all([leaveAccount(), clearReminders()]).then(([{ wall, widgets }, alerts]) => {
    gone = change === changes && wall && widgets && alerts;
    if (!wall && AppState.currentState === 'active') {
      showToast('잠금화면에 마지막 다짐이 남아 있어요. 휴대폰 설정에서 바꿀 수 있어요.', { tone: 'error' });
    }
  }).catch(() => {});
  clearing = Promise.all([clearing, clear]).then(() => {});
  return clear;
}

/** Someone signed in, or was all along. */
export function accountHere(): void {
  if (here) return;
  here = true;
  gone = false;
  changes++;
  void joinAccount().catch(() => {});
}

const ANSWER_WAIT = 10_000;
/** A run that Android starts renews an old session first, and the answer can come after the work is done. Offline it may never. */
function renewed(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ANSWER_WAIT);
    void auth.initialize().catch(() => {}).then(() => { clearTimeout(timer); resolve(); });
  });
}

/**
 * Before and after (`done`) work Android starts while no screen may be there to hear of a sign-out: the server may have
 * ended the session during that work, or during an earlier one that was cut off before it had cleared up. Resolves once
 * nothing is under way.
 */
export async function clearIfSignedOut(done = false): Promise<void> {
  if (done) await renewed();
  await clearing;
  if (gone) return;
  // Unreadable is not signed out.
  const session = await AsyncStorage.getItem(AUTH_STORAGE_KEY).catch(() => undefined);
  if (session === null) await accountLeft();
}

registerAccountStoreReset(accountLeft);
