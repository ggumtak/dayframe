package com.ggumtak.dayframe.focusguard

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Notification access (설정 > 알림 접근), which also lets Dayframe switch Do Not Disturb: while a routine run is
 * armed, `RoutineEngine.syncQuiet` keeps the phone quiet, so other apps' notifications neither sound nor pop up
 * and stay in the notification list as they are.
 *
 * Nothing is snoozed or removed any more. Android brings a snoozed notification back as a new, alerting post when
 * the snooze ends, and an app cannot bring one back early or silently; the earlier five-minute snooze therefore made
 * hidden notifications pop up again every five minutes for as long as a run went on.
 */
class RoutineNotificationListener : NotificationListenerService() {
  override fun onListenerConnected() {
    runCatching { RoutineEngine.syncQuiet(this) }
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null || !RoutineEngine.isArmed(this)) return
    runCatching {
      // Access may have been granted after the run began.
      if (!RoutineEngine.quietEngaged(this)) RoutineEngine.syncQuiet(this)
      val pkg = sbn.packageName ?: return
      val quiet = RoutineEngine.quietEngaged(this)
      GuardLog.notification(this, System.currentTimeMillis(), pkg, if (quiet) "quiet" else "kept", reason(sbn, pkg))
    }
  }

  private fun reason(sbn: StatusBarNotification, pkg: String): String {
    val notification = sbn.notification
    return when {
      pkg == packageName || pkg == "android" -> "system"
      notification?.category == Notification.CATEGORY_CALL || notification?.category == Notification.CATEGORY_ALARM -> "call-alarm"
      sbn.isOngoing || !sbn.isClearable -> "ongoing"
      RoutineEngine.isAllowed(pkg) -> "allowed"
      else -> "not-allowed"
    }
  }
}
