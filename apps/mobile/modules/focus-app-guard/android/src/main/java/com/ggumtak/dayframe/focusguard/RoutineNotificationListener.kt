package com.ggumtak.dayframe.focusguard

import android.content.ComponentName
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Notification access (설정 > 알림 접근), which also lets Dayframe switch Do Not Disturb. While focusing or during a
 * routine run, `QuietController` handles each notification as 집중 · 루틴 중 알림 says: with the ranking Android gave
 * it (whether Do Not Disturb held it back, how loud its channel is), and on removal. Nothing is ever snoozed:
 * Android brings a snoozed notification back as a new, alerting post, which is what made old notifications pop up
 * again every five minutes during a run.
 *
 * Being allowed in 알림 접근 is not the same as being connected: Android binds the listener when it decides to (after
 * an update, a restart, or the process being stopped it can take a while, or not happen at all on some phones). So
 * connection is tracked here, logged, and asked for again (`requestRebind`) when a quiet stretch needs it.
 */
class RoutineNotificationListener : NotificationListenerService() {
  override fun onListenerConnected() {
    instance = this
    runCatching { GuardLog.mark(this, System.currentTimeMillis(), "LISTENER_CONNECTED") }
    runCatching { QuietController.sync(this) }
  }

  override fun onListenerDisconnected() {
    if (instance === this) instance = null
    runCatching { GuardLog.mark(this, System.currentTimeMillis(), "LISTENER_DISCONNECTED") }
    // Asks Android to bind it again; without this a disconnected listener may stay so until the next restart.
    runCatching { NotificationListenerService.requestRebind(ComponentName(this, RoutineNotificationListener::class.java)) }
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?, rankingMap: RankingMap?) {
    if (sbn == null) return
    val ranking = rankingMap?.let { map -> Ranking().takeIf { map.getRanking(sbn.key, it) } }
    runCatching { QuietController.onPosted(this, sbn, ranking) }
  }

  override fun onNotificationRemoved(sbn: StatusBarNotification?) {
    if (sbn == null) return
    runCatching { QuietController.onRemoved(this, sbn) }
  }

  companion object {
    @Volatile private var instance: RoutineNotificationListener? = null
    @Volatile private var rebindAskedAt = 0L

    /** Whether Android has the listener bound right now (not only allowed in 알림 접근). */
    fun connected(): Boolean = instance != null

    /** The keys of what is in the notification list now (null: not connected, so unknown). */
    fun activeKeys(): Set<String>? = instance?.let { listener ->
      runCatching { listener.activeNotifications?.mapNotNullTo(HashSet()) { it.key } }.getOrNull()
    }

    /** Asks Android to bind the listener again when it is allowed but not connected; at most once a minute. */
    fun rebindIfNeeded(context: Context, now: Long) {
      if (instance != null || now - rebindAskedAt in 0 until 60_000L) return
      rebindAskedAt = now
      runCatching {
        NotificationListenerService.requestRebind(ComponentName(context, RoutineNotificationListener::class.java))
        GuardLog.mark(context, now, "LISTENER_REBIND_ASKED")
      }
    }
  }
}
