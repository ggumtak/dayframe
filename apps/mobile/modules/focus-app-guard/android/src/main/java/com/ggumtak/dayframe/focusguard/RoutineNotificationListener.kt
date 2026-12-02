package com.ggumtak.dayframe.focusguard

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * While a routine runs, notifications of apps that are not allowed are put away and come back by themselves:
 * each is snoozed for a few minutes at a time, and put away again if the run is still going when it returns.
 * Calls, alarms, ongoing notifications and Dayframe's own are never touched. Does nothing outside a run, or once
 * a run has outlived its routine (`RoutineEngine.isArmed`).
 */
class RoutineNotificationListener : NotificationListenerService() {
  override fun onListenerConnected() {
    instance = this
    sweepNow()
  }

  override fun onListenerDisconnected() {
    if (instance === this) instance = null
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn != null && shouldHide(sbn)) runCatching { snoozeNotification(sbn.key, SNOOZE_MS) }
  }

  private fun sweepNow() {
    if (!RoutineEngine.isArmed(this)) return
    runCatching { activeNotifications?.forEach { if (shouldHide(it)) snoozeNotification(it.key, SNOOZE_MS) } }
  }

  private fun shouldHide(sbn: StatusBarNotification): Boolean {
    if (!RoutineEngine.isArmed(this)) return false
    val pkg = sbn.packageName ?: return false
    if (pkg == packageName || pkg == "android" || RoutineEngine.isAllowed(pkg)) return false
    if (sbn.isOngoing || !sbn.isClearable) return false
    val notification = sbn.notification ?: return false
    if (notification.flags and Notification.FLAG_FOREGROUND_SERVICE != 0) return false
    return notification.category != Notification.CATEGORY_CALL && notification.category != Notification.CATEGORY_ALARM
  }

  companion object {
    // Short, so that what was put away is back within minutes of the run ending.
    private const val SNOOZE_MS = 5 * 60_000L

    @Volatile private var instance: RoutineNotificationListener? = null

    /** Puts away what is already showing when a routine begins. */
    fun sweep() {
      instance?.sweepNow()
    }
  }
}
