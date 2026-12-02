package com.ggumtak.dayframe.focusguard

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Other apps' notifications while focusing (a focus stretch of any mode, or the whole session with 휴식 · 일시정지
 * 중에도 숨기기) or during a routine run — one owner for both, so neither can end the other's quiet. The setting
 * 집중 · 루틴 중 알림 (`QuietMode`) picks how:
 *
 * - HIDE: a notification of an app that is not allowed is taken out of the list the moment it arrives (never
 *   snoozed: Android brings a snoozed one back as a new alert) and put back silently, as Dayframe's, when the quiet
 *   stretch ends (`HiddenNotices`). Android plays its sound and shows its pop-up as it posts it, in parallel with this
 *   listener, so an instant of either can still slip through.
 * - DND: Do Not Disturb while any stretch is on, if it was off; ended when none is (a Do Not Disturb the owner had
 *   on is theirs and left alone). Android has no way for an app to let chosen apps through it.
 * - OFF: nothing.
 *
 * A focus stretch is given as a deadline (capped), a run as its armed deadline, so a JavaScript side that was killed
 * can never leave the phone quiet; an alarm at the end sets things right while the app sleeps.
 */
internal object QuietController {
  private const val REQ_DISARM = 42301
  private const val ALLOWED_TTL_MS = 10 * 60_000L

  private const val KEY_MODE = "mode"
  private const val KEY_FOCUS_UNTIL = "focusUntil"
  private const val KEY_SINCE = "since"
  private const val KEY_DND = "dnd"
  /** Keys of the notifications in the list when the quiet stretch began (keys only, no content). */
  private const val KEY_PREEXISTING = "preexisting"
  /** Where an earlier build kept the titles of what it put away; never written any more, removed on sight. */
  private const val KEY_LEGACY_HIDDEN = "hidden"

  @Volatile private var systemAllowed: Set<String> = emptySet()
  @Volatile private var systemAllowedAt = 0L

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("quiet", Context.MODE_PRIVATE)

  fun mode(context: Context): QuietMode = QuietMode.of(prefs(context).getString(KEY_MODE, null))

  fun setMode(context: Context, id: String) {
    val next = QuietMode.of(id)
    if (next == mode(context) && prefs(context).contains(KEY_MODE)) return
    prefs(context).edit().putString(KEY_MODE, next.id).apply()
    log(context, System.currentTimeMillis(), "QUIET_MODE ${next.id}")
    sync(context)
  }

  /** The focus stretch in progress ends at `until` (0: none). Capped, should the app never say it ended. */
  fun setFocusUntil(context: Context, until: Long) {
    val now = System.currentTimeMillis()
    val capped = if (until <= now) 0L else minOf(until, now + GuardRules.FOCUS_QUIET_MAX_MS)
    if (capped == focusUntil(context)) return
    prefs(context).edit().putLong(KEY_FOCUS_UNTIL, capped).apply()
    log(context, now, if (capped > 0L) "FOCUS_QUIET until ${clock(capped)}" else "FOCUS_QUIET none")
    sync(context)
  }

  fun focusUntil(context: Context): Long = prefs(context).getLong(KEY_FOCUS_UNTIL, 0L)

  private fun routineUntil(context: Context, now: Long): Long =
    RoutineEngine.armedUntil(context).takeIf { it > now } ?: 0L

  /** Until when a focus stretch or a routine run keeps notifications quiet (0 or past: neither). */
  fun quietUntil(context: Context, now: Long = System.currentTimeMillis()): Long =
    maxOf(routineUntil(context, now), focusUntil(context).takeIf { it > now } ?: 0L)

  /** Whether this controller turned Do Not Disturb on (for the diagnostic log). */
  fun dndEngaged(context: Context): Boolean = prefs(context).getBoolean(KEY_DND, false)

  /** How many notifications are waiting to be put back (for the diagnostic log; no content). */
  fun hiddenCount(context: Context): Int = HiddenNotices.count(context)

  /** Brings Do Not Disturb, the end alarm and the return of hidden notifications in line with now. Any time. */
  fun sync(context: Context) {
    // The run is read from storage once per process under RoutineEngine's lock; that happens here, before this
    // object's lock is taken, so the two locks are only ever taken in one order (RoutineEngine, then this).
    RoutineEngine.isActive(context)
    syncLocked(context)
  }

  @Synchronized
  private fun syncLocked(context: Context) {
    val app = context.applicationContext
    val prefs = prefs(app)
    if (prefs.contains(KEY_LEGACY_HIDDEN)) prefs.edit().remove(KEY_LEGACY_HIDDEN).apply()
    val now = System.currentTimeMillis()
    val until = quietUntil(app, now)
    val active = until > now
    val wasActive = prefs.getLong(KEY_SINCE, 0L) != 0L
    if (active && !wasActive) {
      // What is in the list as the stretch begins is left alone unless it alerts again.
      val keys = RoutineNotificationListener.activeKeys()
      prefs.edit().putLong(KEY_SINCE, now).putStringSet(KEY_PREEXISTING, keys.orEmpty()).apply()
      val source = if (routineUntil(app, now) > now) "routine" else "focus"
      log(app, now, "QUIET_ON ${mode(app).id} $source until ${clock(until)}" +
        if (keys == null) " listener-not-connected" else " existing ${keys.size}")
    }
    syncDnd(app, prefs, active && mode(app) == QuietMode.DND)
    if (active) {
      if (mode(app) == QuietMode.HIDE) RoutineNotificationListener.rebindIfNeeded(app, now)
      scheduleDisarm(app, until)
      return
    }
    cancelDisarm(app)
    if (wasActive) {
      prefs.edit().putLong(KEY_SINCE, 0L).remove(KEY_PREEXISTING).apply()
      log(app, now, "QUIET_OFF")
    }
    val restored = runCatching { HiddenNotices.restore(app) }.getOrDefault(0)
    if (restored > 0) log(app, now, "RESTORED $restored")
  }

  private fun log(context: Context, now: Long, what: String) {
    runCatching { GuardLog.mark(context, now, what) }
  }

  private fun clock(at: Long): String = SimpleDateFormat("HH:mm:ss", Locale.KOREA).format(Date(at))

  private fun syncDnd(app: Context, prefs: SharedPreferences, wanted: Boolean) {
    val engaged = prefs.getBoolean(KEY_DND, false)
    val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val granted = runCatching { manager.isNotificationPolicyAccessGranted }.getOrDefault(false)
    if (wanted) {
      if (!engaged && granted && manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL) {
        runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY) }
          .onSuccess { prefs.edit().putBoolean(KEY_DND, true).apply() }
      }
      return
    }
    if (!engaged) return
    prefs.edit().putBoolean(KEY_DND, false).apply()
    if (!granted) return
    // From Android 15 (API 35) this only ends the mode this app started. Before that it is global, so it is
    // skipped unless the phone is still in the state this app put it in.
    if (Build.VERSION.SDK_INT >= 35 || manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_PRIORITY) {
      runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL) }
    }
  }

  /** Apps whose notifications always come through while quiet: Dayframe, the 허용 앱 list, a run's routine apps, phone and system. */
  private fun allowed(context: Context, now: Long, routine: Boolean): Set<String> {
    if (systemAllowed.isEmpty() || now - systemAllowedAt !in 0 until ALLOWED_TTL_MS) {
      systemAllowed = runCatching { RoutineEngine.alwaysAllowed(context) }.getOrDefault(setOf(context.packageName))
      systemAllowedAt = now
    }
    val result = HashSet(systemAllowed)
    result += RoutineEngine.common(context)
    if (routine) result += RoutineEngine.stepApps()
    return result
  }

  /** A notification was posted (`listener` is the connected notification listener). */
  fun onPosted(listener: NotificationListenerService, sbn: StatusBarNotification) {
    val now = System.currentTimeMillis()
    val until = quietUntil(listener, now)
    val prefs = prefs(listener)
    val pkg = sbn.packageName ?: return
    val notification = sbn.notification ?: return
    if (until <= now) {
      // The end alarm may be late: Do Not Disturb and the hidden notifications are put right on the next one.
      if (prefs.getLong(KEY_SINCE, 0L) != 0L || prefs.getBoolean(KEY_DND, false) || HiddenNotices.count(listener) > 0) {
        sync(listener)
      }
      // Logged too, so a notification that came through shows whether anything was quiet at that moment.
      if (pkg != listener.packageName) {
        runCatching { GuardLog.notification(listener, now, pkg, "kept", if (mode(listener) == QuietMode.OFF) "off" else "not-quiet") }
      }
      return
    }
    val routine = routineUntil(listener, now) > now
    val extras = notification.extras
    val media = extras?.containsKey(Notification.EXTRA_MEDIA_SESSION) == true ||
      extras?.getString(Notification.EXTRA_TEMPLATE)?.contains("MediaStyle") == true
    val verdict = GuardRules.notice(
      NoticeInput(
        pkg = pkg, now = now, mode = mode(listener), quietUntil = until,
        preexisting = sbn.key in prefs.getStringSet(KEY_PREEXISTING, emptySet()).orEmpty(),
        alertOnce = notification.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0,
        allowed = allowed(listener, now, routine), own = listener.packageName,
        ongoing = sbn.isOngoing, clearable = sbn.isClearable,
        foregroundService = notification.flags and Notification.FLAG_FOREGROUND_SERVICE != 0,
        category = notification.category, media = media,
      ),
    )
    var removed = false
    var failed = false
    if (verdict.action == NoticeAction.REMOVE) {
      // Kept first, so nothing is lost if removing it fails halfway.
      val label = runCatching {
        val pm = listener.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
      }.getOrDefault(pkg)
      val kept = runCatching { HiddenNotices.keep(listener, sbn, label, if (routine) "routine" else "focus", now) }.getOrNull()
      removed = runCatching { listener.cancelNotification(sbn.key) }.isSuccess
      failed = !removed
      // Still in the list: nothing to put back later.
      if (!removed && kept != null) runCatching { HiddenNotices.forget(listener, kept) }
    }
    // Package, action and rule only: never a title or text.
    val action = when {
      removed -> "removed"
      failed -> "cancel-failed"
      verdict.reason == "dnd" -> "dnd"
      else -> "kept"
    }
    runCatching { GuardLog.notification(listener, now, pkg, action, verdict.reason) }
  }

  private fun disarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context, REQ_DISARM,
    Intent(context, RoutineReceiver::class.java).setAction(RoutineEngine.ACTION_DISARM),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun scheduleDisarm(context: Context, at: Long) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    runCatching { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, disarmIntent(context)) }
  }

  private fun cancelDisarm(context: Context) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    runCatching { alarms.cancel(disarmIntent(context)) }
  }
}
