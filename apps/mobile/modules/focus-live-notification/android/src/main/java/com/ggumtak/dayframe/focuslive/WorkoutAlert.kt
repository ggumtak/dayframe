package com.ggumtak.dayframe.focuslive

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.DateTrigger
import expo.modules.notifications.service.NotificationsService

/**
 * The alert at the end of a rest, for one that a button began or ended while the app may not run. It goes into the very
 * place the app itself keeps it in (src/lib/alerts.ts): the app replaces or cancels it like its own, and never adds a
 * second one. Each is named by the end of its rest: a late one finds nothing of its name left, not the alert of the
 * next rest.
 */
internal object WorkoutAlert {
  private const val ID = "dayframe-workout"
  private const val CHANNEL = "workout-rest"
  private fun name(at: Long) = "$ID-$at"
  /** The number expo-notifications posts everything under, told apart by the name above. */
  private const val SOUNDED = 0

  fun set(context: Context, at: Long, title: String, body: String) {
    if (title.isEmpty()) return
    ensureChannel(context)
    val content = NotificationContent.Builder().setTitle(title).setText(body).setAutoDismiss(true).build()
    NotificationsService.schedule(context, NotificationRequest(name(at), content, DateTrigger(CHANNEL, at)))
  }

  /** Also the name that all had up to 3.10.0. */
  fun cancel(context: Context, at: Long) = NotificationsService.removeScheduledNotifications(context, listOf(name(at), ID))

  /** One that has sounded calls for a set that is under way: above the buttons, it would only hide them. */
  fun clear(context: Context) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    for (row in manager.activeNotifications) if (row.id == SOUNDED && row.tag?.startsWith(ID) == true) manager.cancel(row.tag, row.id)
  }

  /** As the app makes it before its first alert, should that not have been yet. */
  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (manager.getNotificationChannel(CHANNEL) != null) return
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "운동 휴식", NotificationManager.IMPORTANCE_HIGH).apply {
      vibrationPattern = longArrayOf(0, 200, 100, 200)
      enableVibration(true)
    })
  }
}
