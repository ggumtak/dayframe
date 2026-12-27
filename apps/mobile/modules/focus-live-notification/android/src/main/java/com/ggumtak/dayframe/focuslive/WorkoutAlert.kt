package com.ggumtak.dayframe.focuslive

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * The alert at the end of a rest: one alarm and one notification, whoever began the rest. WorkoutLive alone says when. It
 * sounds in the channel the app has used for it since before (src/lib/alerts.ts), as it is set in the phone's settings.
 */
internal object WorkoutAlert {
  private const val CHANNEL = "workout-rest"
  private const val NOTIFICATION_ID = 42082
  private const val REQ_ALARM = 42115

  /** Takes the place of the one set before. 0: none. */
  fun set(app: Context, at: Long) {
    val alarms = app.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = PendingIntent.getBroadcast(app, REQ_ALARM,
      Intent(app, FocusLiveActionReceiver::class.java).setAction(FocusLiveActionReceiver.ACTION_WORKOUT_REST).addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    if (at == 0L) return alarms.cancel(intent)
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    if (!exact || runCatching { alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent) }.isFailure)
      alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
  }

  fun ring(app: Context, title: String, body: String) {
    if (!NotificationManagerCompat.from(app).areNotificationsEnabled()) return
    ensureChannel(app)
    NotificationManagerCompat.from(app).notify(NOTIFICATION_ID, NotificationCompat.Builder(app, CHANNEL)
      .setSmallIcon(FocusLiveRenderer.resolveSmallIcon(app))
      .setColor(FocusLiveRenderer.accentInt(app, FocusLiveRenderer.lastAccent(app)))
      .setContentTitle(title).setContentText(body).setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_HIGH).setDefaults(NotificationCompat.DEFAULT_SOUND).setVibrate(VIBRATION)
      .setAutoCancel(true).setContentIntent(FocusLiveRenderer.openWorkout(app))
      .build())
  }

  /** One that has sounded calls for a set that is under way: above the buttons, it would only hide them. */
  fun clear(app: Context) = NotificationManagerCompat.from(app).cancel(NOTIFICATION_ID)

  private val VIBRATION = longArrayOf(0, 200, 100, 200)

  /** As the app made it before, should that not have been yet. */
  private fun ensureChannel(app: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (manager.getNotificationChannel(CHANNEL) != null) return
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "운동 휴식", NotificationManager.IMPORTANCE_HIGH).apply {
      vibrationPattern = VIBRATION
      enableVibration(true)
    })
  }
}
