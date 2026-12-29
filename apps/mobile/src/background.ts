// Runs before the app itself, including when Android starts the JavaScript runtime only to update the
// widget or to handle a notification button while the app is closed.
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { registerWidgetTaskHandler } from 'react-native-android-widget';

import { beforeFetch } from '@/features/reminders/fetched';
import { handleReminderAction, scheduleSingleTaskAlert } from '@/features/reminders/notify';
import { cancelIdleInstall } from '@/features/update/apkCancel';
import { widgetAlerts } from '@/features/widget/events';
import { saveWidget, widgetTaskHandler } from '@/features/widget/render';
import { auth } from '@/lib/auth';
import { whileBusy } from '@/lib/inUse';

const NOTIFICATION_TASK = 'dayframe-notification-actions';

TaskManager.defineTask<Notifications.NotificationTaskPayload>(NOTIFICATION_TASK, async ({ data }) => {
  if (!data || !('actionIdentifier' in data)) return;
  cancelIdleInstall();
  await whileBusy(() => handleReminderAction(data));
});
Notifications.registerTaskAsync(NOTIFICATION_TASK).catch(() => {});

// Alerts that arrive while the app is open still appear as a banner with sound.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

// A session the server ends while only a widget or an alert runs: no screen is there to clear up after it. Not awaited,
// since auth holds its lock meanwhile and a tap in the widget's queue may be waiting for that.
auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') void saveWidget(null).catch(() => {}); });

Object.assign(widgetAlerts, { beforeFetch, forTask: scheduleSingleTaskAlert });
registerWidgetTaskHandler((props) => {
  // Only a tap: Android also redraws the widgets by itself, every half hour.
  if (props.widgetAction === 'WIDGET_CLICK') cancelIdleInstall();
  return whileBusy(() => widgetTaskHandler(props));
});
