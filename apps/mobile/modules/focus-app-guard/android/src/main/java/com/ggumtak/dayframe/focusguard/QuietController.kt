package com.ggumtak.dayframe.focusguard

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Other apps' notifications while focusing (a focus stretch of any mode) or during a routine run — one owner for
 * both, so neither can end the other's quiet. The setting 집중 · 루틴 중 알림 (`QuietMode`) picks how:
 *
 * - HIDE: a notification of an app that is not allowed is taken out of the list the moment it arrives (never
 *   snoozed: Android brings a snoozed one back as a new alert) and listed in one silent Dayframe notification when
 *   the quiet stretch ends. Android plays its sound and shows its pop-up as it posts it, in parallel with this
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
  private const val REQ_SUMMARY = 42311
  private const val SUMMARY_ID = 42310
  private const val CHANNEL = "dayframe-quiet-summary"
  private const val MAX_HIDDEN = 200
  private const val ALLOWED_TTL_MS = 10 * 60_000L

  private const val KEY_MODE = "mode"
  private const val KEY_FOCUS_UNTIL = "focusUntil"
  private const val KEY_SINCE = "since"
  private const val KEY_DND = "dnd"
  private const val KEY_HIDDEN = "hidden"

  @Volatile private var systemAllowed: Set<String> = emptySet()
  @Volatile private var systemAllowedAt = 0L

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("quiet", Context.MODE_PRIVATE)

  fun mode(context: Context): QuietMode = QuietMode.of(prefs(context).getString(KEY_MODE, null))

  fun setMode(context: Context, id: String) {
    val next = QuietMode.of(id)
    if (next == mode(context)) return
    prefs(context).edit().putString(KEY_MODE, next.id).apply()
    sync(context)
  }

  /** The focus stretch in progress ends at `until` (0: none). Capped, should the app never say it ended. */
  fun setFocusUntil(context: Context, until: Long) {
    val now = System.currentTimeMillis()
    val capped = if (until <= now) 0L else minOf(until, now + GuardRules.FOCUS_QUIET_MAX_MS)
    if (capped == focusUntil(context)) return
    prefs(context).edit().putLong(KEY_FOCUS_UNTIL, capped).apply()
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

  /** Brings Do Not Disturb, the end alarm and the summary in line with now. Safe to call at any time. */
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
    val now = System.currentTimeMillis()
    val until = quietUntil(app, now)
    val active = until > now
    if (active && prefs.getLong(KEY_SINCE, 0L) == 0L) prefs.edit().putLong(KEY_SINCE, now).apply()
    syncDnd(app, prefs, active && mode(app) == QuietMode.DND)
    if (active) {
      scheduleDisarm(app, until)
      return
    }
    cancelDisarm(app)
    prefs.edit().putLong(KEY_SINCE, 0L).apply()
    postSummary(app)
  }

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
    if (until <= now) {
      // The end alarm may be late: the summary and Do Not Disturb are put right on the next notification.
      if (prefs.getLong(KEY_SINCE, 0L) != 0L || prefs.getBoolean(KEY_DND, false)) sync(listener)
      return
    }
    val pkg = sbn.packageName ?: return
    val notification = sbn.notification ?: return
    val routine = routineUntil(listener, now) > now
    val extras = notification.extras
    val media = extras?.containsKey(Notification.EXTRA_MEDIA_SESSION) == true ||
      extras?.getString(Notification.EXTRA_TEMPLATE)?.contains("MediaStyle") == true
    val verdict = GuardRules.notice(
      NoticeInput(
        pkg = pkg, now = now, mode = mode(listener), quietUntil = until,
        quietSince = prefs.getLong(KEY_SINCE, 0L).takeIf { it > 0L } ?: now,
        allowed = allowed(listener, now, routine), own = listener.packageName,
        ongoing = sbn.isOngoing, clearable = sbn.isClearable,
        foregroundService = notification.flags and Notification.FLAG_FOREGROUND_SERVICE != 0,
        category = notification.category, media = media, `when` = notification.`when`,
      ),
    )
    val removed = verdict.action == NoticeAction.REMOVE && runCatching { listener.cancelNotification(sbn.key) }.isSuccess
    runCatching {
      GuardLog.notification(listener, now, pkg, if (removed) "removed" else verdict.reason.let { if (it == "dnd") "dnd" else "kept" }, verdict.reason)
    }
    if (removed) {
      val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty().take(80)
      record(listener, JSONObject().put("p", pkg).put("t", title).put("at", now).put("s", if (routine) "routine" else "focus"))
    }
  }

  @Synchronized
  private fun record(context: Context, entry: JSONObject) {
    val prefs = prefs(context)
    val list = runCatching { JSONArray(prefs.getString(KEY_HIDDEN, "[]")) }.getOrDefault(JSONArray())
    if (list.length() >= MAX_HIDDEN) return
    list.put(entry)
    prefs.edit().putString(KEY_HIDDEN, list.toString()).apply()
  }

  /** How many notifications the stretch in progress has put away (for the diagnostic log). */
  fun hiddenCount(context: Context): Int =
    runCatching { JSONArray(prefs(context).getString(KEY_HIDDEN, "[]")).length() }.getOrDefault(0)

  /** One silent notification listing what was put away, posted when a quiet stretch ends. */
  private fun postSummary(app: Context) {
    val prefs = prefs(app)
    val list = runCatching { JSONArray(prefs.getString(KEY_HIDDEN, "[]")) }.getOrDefault(JSONArray())
    if (list.length() == 0) return
    prefs.edit().remove(KEY_HIDDEN).apply()
    val entries = (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    val pm = app.packageManager
    val labels = HashMap<String, String>()
    fun label(pkg: String) = labels.getOrPut(pkg) {
      runCatching { pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString() }.getOrDefault(pkg)
    }
    val sources = entries.map { it.optString("s") }.toSet()
    val who = when (sources) {
      setOf("routine") -> "루틴"
      setOf("focus") -> "집중"
      else -> "집중 · 루틴"
    }
    val counts = entries.groupingBy { label(it.optString("p")) }.eachCount().entries.sortedByDescending { it.value }
    val text = counts.joinToString(" · ") { "${it.key} ${it.value}" }
    val clock = SimpleDateFormat("HH:mm", Locale.KOREA)
    val style = NotificationCompat.InboxStyle().setBigContentTitle("$who 중 숨긴 알림 ${entries.size}개")
    entries.takeLast(6).reversed().forEach { entry ->
      val title = entry.optString("t")
      style.addLine(clock.format(Date(entry.optLong("at"))) + " " + label(entry.optString("p")) + if (title.isNotEmpty()) " · $title" else "")
    }
    if (entries.size > 6) style.setSummaryText("외 ${entries.size - 6}개")
    val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      runCatching { manager.createNotificationChannel(NotificationChannel(CHANNEL, "숨긴 알림 요약", NotificationManager.IMPORTANCE_LOW)) }
    }
    val open = pm.getLaunchIntentForPackage(app.packageName)?.let {
      PendingIntent.getActivity(app, REQ_SUMMARY, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val icon = app.resources.getIdentifier("notification_icon", "drawable", app.packageName).takeIf { it != 0 }
      ?: app.applicationInfo.icon
    val notification = NotificationCompat.Builder(app, CHANNEL)
      .setSmallIcon(icon)
      .setContentTitle("$who 중 숨긴 알림 ${entries.size}개")
      .setContentText(text)
      .setStyle(style)
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(open)
      .build()
    runCatching { manager.notify(SUMMARY_ID, notification) }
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
