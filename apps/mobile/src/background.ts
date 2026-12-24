// Runs before the app itself, including when Android starts the JavaScript runtime only to update the
// widget or to handle a notification button while the app is closed.
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { registerWidgetTaskHandler } from 'react-native-android-widget';

import { beforeFetch } from '@/features/reminders/fetched';
import { handleReminderAction, scheduleSingleTaskAlert } from '@/features/reminders/notify';
import { widgetAlerts } from '@/features/widget/events';
import { widgetTaskHandler } from '@/features/widget/render';
import { whileBusy } from '@/lib/inUse';

const NOTIFICATION_TASK = 'dayframe-notification-actions';

TaskManager.defineTask<Notifications.NotificationTaskPayload>(NOTIFICATION_TASK, async ({ data }) => {
  if (data && 'actionIdentifier' in data) await whileBusy(() => handleReminderAction(data));
});
Notifications.registerTaskAsync(NOTIFICATION_TASK).catch(() => {});

// Alerts that arrive while the app is open still appear as a banner with sound.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

Object.assign(widgetAlerts, { beforeFetch, forTask: scheduleSingleTaskAlert });
registerWidgetTaskHandler((props) => whileBusy(() => widgetTaskHandler(props)));
