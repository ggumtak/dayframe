// Runs before the app itself, including when Android starts the JavaScript runtime only to update the
// widget or to handle a notification button while the app is closed.
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { registerWidgetTaskHandler } from 'react-native-android-widget';

import { beforeFetch } from '@/features/reminders/fetched';
import { handleReminderAction, scheduleSingleTaskAlert } from '@/features/reminders/notify';
import { cancelIdleInstall } from '@/features/update/apkCancel';
import { clearIfSignedOut } from '@/features/widget/accountLeft';
import { widgetAlerts } from '@/features/widget/events';
import { widgetTaskHandler } from '@/features/widget/render';
import { renewed } from '@/lib/auth';
import { whileBusy } from '@/lib/inUse';

const NOTIFICATION_TASK = 'dayframe-notification-actions';

const ANSWER_WAIT = 10_000;
/**
 * Android may stop this run as soon as the work ends, so what a session that ended leaves behind is cleared up first. The
 * answer about an old session can come after the work: it is waited for until the run has taken `ANSWER_WAIT`.
 */
const clearingUp = (work: (signedOut: boolean) => Promise<void>) => whileBusy(async () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<void>((resolve) => { timer = setTimeout(resolve, ANSWER_WAIT); });
  try {
    const signedOut = await clearIfSignedOut();
    try { await work(signedOut); } finally {
      if (!signedOut) {
        await Promise.race([renewed().catch(() => {}), enough]);
        await clearIfSignedOut();
      }
    }
  } finally { clearTimeout(timer); }
});

TaskManager.defineTask<Notifications.NotificationTaskPayload>(NOTIFICATION_TASK, async ({ data }) => {
  if (!data || !('actionIdentifier' in data)) return;
  cancelIdleInstall();
  // Its account is gone, and the clearing has just taken the alert away.
  await clearingUp(async (signedOut) => { if (!signedOut) await handleReminderAction(data); });
});
Notifications.registerTaskAsync(NOTIFICATION_TASK).catch(() => {});

// Alerts that arrive while the app is open still appear as a banner with sound.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

Object.assign(widgetAlerts, { beforeFetch, forTask: scheduleSingleTaskAlert });
registerWidgetTaskHandler((props) => {
  // Only a tap: Android also redraws the widgets by itself, every half hour.
  if (props.widgetAction === 'WIDGET_CLICK') cancelIdleInstall();
  return clearingUp(() => widgetTaskHandler(props));
});
