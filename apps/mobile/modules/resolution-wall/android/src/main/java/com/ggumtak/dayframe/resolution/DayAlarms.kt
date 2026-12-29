package com.ggumtak.dayframe.resolution

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import java.util.TimeZone
import java.util.concurrent.Executors

/** Work on the lock screen picture, one at a time and off every other thread. Android waits for it when an alarm comes. */
internal val drawing = Executors.newSingleThreadExecutor { Thread(it, "dayframe-resolution") }
/** Copying the owner's photo may wait for a download, so nothing else waits behind it. */
internal val importing = Executors.newSingleThreadExecutor { Thread(it, "dayframe-resolution-photo") }

/**
 * The two things that change by the clock with the app closed: the wall's light once a day, and the widget at 21:00 and
 * when the day ends. The alarms never wake a sleeping phone (RTC, not RTC_WAKEUP): one missed at night comes when the
 * phone is next awake.
 */
internal object DayAlarms {
  private const val KEY_DAY = "day"
  private const val KEY_EVENING = "evening"
  private const val KEY_NEXT = "next"
  private const val WINDOW = 10 * 60_000L

  private fun prefs(context: Context) = context.getSharedPreferences("resolution-turns", Context.MODE_PRIVATE)
  /** Made by react-native-android-widget from app.config.ts. */
  private fun widget(context: Context) = ComponentName(context.packageName, context.packageName + ".widget.Resolution")
  private fun widgetIds(context: Context): IntArray =
    runCatching { AppWidgetManager.getInstance(context)?.getAppWidgetIds(widget(context)) }.getOrNull() ?: IntArray(0)

  /** The hours at which the widget turns to the evening's question and back. [plan] goes by them. */
  fun setTurns(context: Context, day: Int, evening: Int) {
    val prefs = prefs(context)
    if (prefs.getInt(KEY_DAY, -1) != day || prefs.getInt(KEY_EVENING, -1) != evening) {
      prefs.edit().putInt(KEY_DAY, day).putInt(KEY_EVENING, evening).apply()
    }
  }

  /**
   * Sets both alarms anew. Safe to call at any time: a turn that has come but whose alarm has not is taken now, since the
   * new alarm replaces it. Returns whether it was.
   */
  @Synchronized
  fun plan(context: Context, redraw: Boolean = true): Boolean {
    val now = System.currentTimeMillis()
    val zone = TimeZone.getDefault()
    set(context, DayReceiver.LIGHT, LockScreen.nextLight(context, now))
    val prefs = prefs(context)
    val hours = listOf(prefs.getInt(KEY_DAY, -1), prefs.getInt(KEY_EVENING, -1)).filter { it in 0..23 }
    val next = if (widgetIds(context).isEmpty()) null else hours.minOfOrNull { WallRules.next(now, it, zone) }
    val planned = prefs.getLong(KEY_NEXT, 0)
    if (planned != (next ?: 0L)) prefs.edit().putLong(KEY_NEXT, next ?: 0L).apply()
    set(context, DayReceiver.TURN, next)
    val turned = redraw && next != null && WallRules.passed(planned, now)
    if (turned) turnWidget(context)
    return turned
  }

  private fun set(context: Context, action: String, at: Long?) {
    val alarms = context.getSystemService(AlarmManager::class.java) ?: return
    val intent = PendingIntent.getBroadcast(context, 0, Intent(context, DayReceiver::class.java).setAction(action),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    runCatching { if (at == null) alarms.cancel(intent) else alarms.setWindow(AlarmManager.RTC, at, WINDOW, intent) }
  }

  /** Has the widget drawn again, the way Android itself asks for it. */
  fun turnWidget(context: Context) {
    val ids = widgetIds(context)
    if (ids.isEmpty()) return
    context.sendBroadcast(Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).setComponent(widget(context))
      .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids))
  }
}

/** The alarms, a restart, an app update and a changed clock. */
class DayReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val app = context.applicationContext
    val action = intent?.action
    val pending = goAsync()
    drawing.execute {
      try {
        if (action == LIGHT) LockScreen.sync(app)
        else {
          // Android draws the widgets itself after a restart and an app update.
          val clock = action == TURN || action == Intent.ACTION_TIME_CHANGED || action == Intent.ACTION_TIMEZONE_CHANGED
          if (!DayAlarms.plan(app, redraw = clock) && clock) DayAlarms.turnWidget(app)
        }
      } catch (_: Exception) {
      } finally {
        pending.finish()
      }
    }
  }

  companion object {
    const val LIGHT = "com.ggumtak.dayframe.resolution.LIGHT"
    const val TURN = "com.ggumtak.dayframe.resolution.TURN"
  }
}
