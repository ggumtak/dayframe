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
import { whileBusy } from '@/lib/inUse';

const NOTIFICATION_TASK = 'dayframe-notification-actions';

/** Android may stop this run as soon as the work ends, so what a session that ended leaves behind is cleared up first. */
const whileSignedIn = (work: () => Promise<void>) => whileBusy(async () => {
  await clearIfSignedOut();
  try { await work(); } finally { await clearIfSignedOut(true); }
});

TaskManager.defineTask<Notifications.NotificationTaskPayload>(NOTIFICATION_TASK, async ({ data }) => {
  if (!data || !('actionIdentifier' in data)) return;
  cancelIdleInstall();
  await whileSignedIn(() => handleReminderAction(data));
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
  return whileSignedIn(() => widgetTaskHandler(props));
});
