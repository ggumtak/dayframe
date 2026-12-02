package com.ggumtak.dayframe.focusguard

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Notification access (설정 > 알림 접근), which also lets Dayframe switch Do Not Disturb. While focusing or during a
 * routine run, `QuietController` handles each notification as 집중 · 루틴 중 알림 says. Nothing is ever snoozed:
 * Android brings a snoozed notification back as a new, alerting post, which is what made old notifications pop up
 * again every five minutes during a run.
 */
class RoutineNotificationListener : NotificationListenerService() {
  override fun onListenerConnected() {
    runCatching { QuietController.sync(this) }
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    runCatching { QuietController.onPosted(this, sbn) }
  }
}
