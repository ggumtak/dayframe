package com.ggumtak.dayframe.focusguard

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.annotation.RequiresApi
import com.ggumtak.dayframe.focusdnd.DayframeZenRule

/** Independent immutable identities. An exact safety alarm is mandatory before contributing DND. */
internal class PlanningAlarms(private val app: Context, private val store: PlanningStore) : PlanningDevice {
  private val alarms = app.getSystemService(AlarmManager::class.java)
  private val manager = app.getSystemService(NotificationManager::class.java)

  companion object {
    private const val START = "com.ggumtak.dayframe.planning.START"
    const val END = "com.ggumtak.dayframe.planning.END"
    const val TOKEN = "token"
    private const val REQ_START = 42601
    private const val REQ_END = 42602
  }

  override fun save(state: PlanningQuiet) {
    store.quiet = state
    store.commit()
  }

  fun exact() = runCatching {
    alarms != null && (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms())
  }.getOrDefault(false)

  private fun cancel(action: String, code: Int) {
    runCatching {
      val intent = Intent(app, PlanningReceiver::class.java).setAction(action)
      PendingIntent.getBroadcast(app, code, intent, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
        ?.let { alarms?.cancel(it) }
    }
  }

  // Keep the old PendingIntent identity solely to retire alarms from earlier builds.
  override fun cancelStart() = cancel(START, REQ_START)
  override fun cancelEnd() = cancel(END, REQ_END)

  override fun endAt(lease: PlanningLease): Boolean = runCatching {
    val service = alarms ?: return false
    if (!exact()) return false
    val intent = Intent(app, PlanningReceiver::class.java).setAction(END).putExtra(TOKEN, lease.token)
    val pending = PendingIntent.getBroadcast(app, REQ_END, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    service.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, lease.elapsed, pending)
    true
  }.getOrDefault(false)

  override fun allowed() = runCatching {
    Build.VERSION.SDK_INT >= 29 && manager?.isNotificationPolicyAccessGranted == true
  }.getOrDefault(false)

  override fun dndOff() = runCatching {
    manager?.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL
  }.getOrDefault(false)

  @RequiresApi(29)
  private fun rule() = DayframeZenRule(app, checkNotNull(manager), DayframeZenRule.Kind.PLANNING)

  override fun resolveRule(previous: String?) = if (Build.VERSION.SDK_INT >= 29) {
    rule().resolve(previous, checkNotNull(store.config).getString("ruleName"))
  } else null
  override fun setActive(id: String, active: Boolean) = Build.VERSION.SDK_INT >= 29 && rule().signal(id, active)
}
