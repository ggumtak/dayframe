package com.ggumtak.dayframe.focusdnd

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build

/**
 * Keeps Do Not Disturb on while a focus session runs. JavaScript only names the instant the session ends; the
 * alarm set here ends the silence on time even when the app is asleep or gone, so a phone is never left muted.
 */
internal object FocusDnd {
  private const val KEY_UNTIL = "until"
  private const val KEY_ENGAGED = "engaged"
  private const val REQ_END = 42200

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-dnd", Context.MODE_PRIVATE)

  private fun manager(context: Context): NotificationManager? =
    context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager

  fun hasAccess(context: Context): Boolean = manager(context)?.isNotificationPolicyAccessGranted == true

  /** Whether the phone is in any Do Not Disturb state right now, whoever turned it on. */
  fun isQuiet(context: Context): Boolean {
    val filter = manager(context)?.currentInterruptionFilter ?: return false
    return filter != NotificationManager.INTERRUPTION_FILTER_ALL && filter != NotificationManager.INTERRUPTION_FILTER_UNKNOWN
  }

  @Synchronized
  fun setUntil(context: Context, until: Long) {
    prefs(context).edit().putLong(KEY_UNTIL, until).apply()
    sync(context)
  }

  /** Brings the phone in line with the stored instant. Safe to call at any time, from any process start. */
  @Synchronized
  fun sync(context: Context) {
    val app = context.applicationContext
    val prefs = prefs(app)
    val until = prefs.getLong(KEY_UNTIL, 0L)
    val engaged = prefs.getBoolean(KEY_ENGAGED, false)
    val manager = manager(app) ?: return
    val granted = runCatching { manager.isNotificationPolicyAccessGranted }.getOrDefault(false)
    if (Build.VERSION.SDK_INT >= 29 && DayframeZenRule.requiresOwnedFocus(prefs, engaged)) {
      val wanted = until > System.currentTimeMillis()
      if (wanted) scheduleEnd(app, until) else cancelEnd(app)
      if (granted) {
        val rule = DayframeZenRule(app, manager, DayframeZenRule.Kind.TIMER)
        val allowStart = wanted && !engaged && runCatching {
          manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL
        }.getOrDefault(false)
        rule.syncFocus(prefs, KEY_ENGAGED, app.applicationInfo.loadLabel(app.packageManager).toString(), wanted, allowStart)
      }
      return
    }

    if (until > System.currentTimeMillis()) {
      // A Do Not Disturb the owner already had on is theirs: it is neither changed nor ended by a session.
      if (!engaged && granted && manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL) {
        runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY) }
          .onSuccess { prefs.edit().putBoolean(KEY_ENGAGED, true).apply() }
      }
      scheduleEnd(app, until)
      return
    }

    cancelEnd(app)
    if (!engaged) return
    prefs.edit().putBoolean(KEY_ENGAGED, false).apply()
    if (!granted) return
    // From Android 15 this call only ends the mode this app started. Before that it is global, so it is
    // skipped unless the phone is still in the state the session put it in.
    val ownRuleOnly = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM
    if (ownRuleOnly || manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_PRIORITY) {
      runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL) }
    }
  }

  private fun endIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    REQ_END,
    Intent(context, FocusDndReceiver::class.java).setAction(FocusDndReceiver.ACTION_END),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun scheduleEnd(context: Context, until: Long) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = endIntent(context)
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    runCatching {
      if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, until, intent)
      else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, until, intent)
    }.onFailure {
      runCatching { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, until, intent) }
    }
  }

  private fun cancelEnd(context: Context) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    runCatching { alarms.cancel(endIntent(context)) }
  }
}
