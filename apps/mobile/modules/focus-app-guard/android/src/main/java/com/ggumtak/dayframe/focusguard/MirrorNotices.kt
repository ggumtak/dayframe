package com.ggumtak.dayframe.focusguard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import java.util.Collections

/**
 * 허용 앱 알림만 받기: while Do Not Disturb keeps every app quiet, Dayframe alerts in their place for allowed apps.
 *
 * The alert is Dayframe's own notification on a channel created to pass Do Not Disturb. Android honours that only for
 * an app given 방해 금지 접근 (Do Not Disturb access) — notification access does not count — and only from Android 9
 * here (`ready`); without it, 허용 앱 알림만 받기 falls back to putting other apps' notifications away
 * (`HiddenNotices`). The original stays in the notification list, silent, with everything it carries; the alert
 * shows its app's name and icon, title, text and time, and a tap does what tapping the original does (while the
 * process holds its tap action) or opens the app. It goes when the original goes, when it is tapped, and when the
 * quiet stretch ends. Its sound is the phone's default notification sound, not the app's own.
 */
internal object MirrorNotices {
  /** Pop-up and sound (an original of importance high). */
  const val CHANNEL_HIGH = "dayframe-allowed-popup"
  /** Sound only (an original of importance default). */
  const val CHANNEL_SOUND = "dayframe-allowed-sound"
  private const val TAG = "dayframe-mirror:"
  private const val ID = 42430

  /** Keys alerted for during the stretch in progress (an alert-once update of one of them stays quiet). */
  private val alerted: MutableSet<String> = Collections.synchronizedSet(HashSet())

  fun isMirrorChannel(channel: String?): Boolean = channel == CHANNEL_HIGH || channel == CHANNEL_SOUND

  fun alertedFor(key: String): Boolean = key in alerted

  /**
   * Creates (or refreshes) the two channels and says whether Android lets them pass Do Not Disturb. A channel made
   * before 방해 금지 접근 was given is updated once it is, as long as the owner has not changed it by hand.
   */
  fun ready(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
    return runCatching {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_HIGH, "허용 앱 알림 (집중 · 루틴 중)", NotificationManager.IMPORTANCE_HIGH).apply {
          setBypassDnd(true)
          setShowBadge(false)
        },
      )
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_SOUND, "허용 앱 알림 · 소리만 (집중 · 루틴 중)", NotificationManager.IMPORTANCE_DEFAULT).apply {
          setBypassDnd(true)
          setShowBadge(false)
        },
      )
      manager.getNotificationChannel(CHANNEL_HIGH)?.canBypassDnd() == true &&
        manager.getNotificationChannel(CHANNEL_SOUND)?.canBypassDnd() == true
    }.getOrDefault(false)
  }

  /** Alerts for `sbn` (an allowed app's notification that Do Not Disturb held back). */
  fun post(context: Context, sbn: StatusBarNotification, label: String, popup: Boolean) {
    val original = sbn.notification ?: return
    val extras = original.extras ?: Bundle()
    val pm = context.packageManager
    val pkg = sbn.packageName
    val title = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) ?: extras.getCharSequence(Notification.EXTRA_TITLE))
      ?.toString().orEmpty().ifEmpty { label }
    val text = HiddenNotices.text(extras)
    val tap = original.contentIntent ?: pm.getLaunchIntentForPackage(pkg)?.let {
      PendingIntent.getActivity(context, ID + (sbn.key.hashCode() and 0xffff), it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName).takeIf { it != 0 }
      ?: context.applicationInfo.icon
    val builder = NotificationCompat.Builder(context, if (popup) CHANNEL_HIGH else CHANNEL_SOUND)
      .setSmallIcon(icon)
      .setLargeIcon(HiddenNotices.appIcon(context, pkg))
      .setContentTitle(title)
      .setContentText(text)
      .setSubText(label)
      .setWhen(original.`when`.takeIf { it > 0L } ?: sbn.postTime)
      .setShowWhen(true)
      .setAutoCancel(true)
      .setCategory(original.category)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPriority(if (popup) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
      .setContentIntent(tap)
    if (text.length > 40) builder.setStyle(NotificationCompat.BigTextStyle().bigText(text))
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (runCatching { manager.notify(TAG + sbn.key, ID, builder.build()) }.isSuccess) alerted += sbn.key
  }

  /** The original went away: so does its alert. */
  fun remove(context: Context, key: String) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    runCatching { manager.cancel(TAG + key, ID) }
  }

  /** The quiet stretch ended: every alert goes (the originals are in the list as they were). */
  fun clearAll(context: Context) {
    alerted.clear()
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    runCatching {
      manager.activeNotifications.filter { it.tag?.startsWith(TAG) == true }.forEach { manager.cancel(it.tag, it.id) }
    }
  }
}
