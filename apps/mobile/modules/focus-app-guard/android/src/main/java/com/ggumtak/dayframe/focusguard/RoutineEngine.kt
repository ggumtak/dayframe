package com.ggumtak.dayframe.focusguard

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.provider.AlarmClock
import android.provider.Settings
import android.telecom.TelecomManager
import org.json.JSONArray
import org.json.JSONObject

/** One routine of a run: the habit it checks off, the app it opens, and how long it lasts (0: until "완료"). */
internal data class RoutineStep(val id: String, val name: String, val app: String?, val seconds: Long)

/**
 * Runs a chain of routines without JavaScript, which Android puts to sleep as soon as another app is in front:
 * it opens each routine's app, keeps every other launchable app closed, hides other apps' notifications, and
 * moves on when the routine's timer ends or its "완료" is tapped. What was finished is kept for the app to record
 * (habit check-ins, focus time) the next time it is awake.
 */
internal object RoutineEngine {
  const val ACTION_STEP_END = "com.ggumtak.dayframe.focusguard.STEP_END"
  const val ACTION_DONE = "com.ggumtak.dayframe.focusguard.ROUTINE_DONE"
  const val ACTION_STOP = "com.ggumtak.dayframe.focusguard.ROUTINE_STOP"
  const val ACTION_DISARM = "com.ggumtak.dayframe.focusguard.ROUTINE_DISARM"
  private const val REQ_DISARM = 42301
  private const val KEY_QUIET = "quiet"
  private const val LIVE_RECEIVER = "com.ggumtak.dayframe.focuslive.FocusLiveActionReceiver"
  private const val LIVE_SHOW = "com.ggumtak.dayframe.focuslive.ROUTINE_SHOW"
  private const val LIVE_DISMISS = "com.ggumtak.dayframe.focuslive.ROUTINE_DISMISS"
  private const val REQ_STEP_END = 42300

  /** Told when a run starts, moves on or ends, so the app's screens can follow while it is awake. */
  @Volatile var onChange: (() -> Unit)? = null

  // Read on every window change and every notification, so the current state is kept in memory.
  @Volatile private var loaded = false
  @Volatile private var steps: List<RoutineStep> = emptyList()
  @Volatile private var index = 0
  @Volatile private var startedAt = 0L
  @Volatile private var endsAt = 0L
  @Volatile private var allowed: Set<String> = emptySet()
  @Volatile private var launchable: Set<String> = emptySet()

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("routine-run", Context.MODE_PRIVATE)

  private fun load(context: Context) {
    if (loaded) return
    synchronized(this) {
      if (loaded) return
      val prefs = prefs(context)
      steps = parseSteps(prefs.getString("steps", null))
      index = prefs.getInt("index", 0)
      startedAt = prefs.getLong("startedAt", 0L)
      endsAt = prefs.getLong("endsAt", 0L)
      allowed = prefs.getStringSet("allowed", emptySet()).orEmpty().toSet()
      launchable = prefs.getStringSet("launchable", emptySet()).orEmpty().toSet()
      loaded = true
    }
  }

  private fun parseSteps(raw: String?): List<RoutineStep> = runCatching {
    val array = JSONArray(raw ?: "[]")
    (0 until array.length()).map { i ->
      val item = array.getJSONObject(i)
      RoutineStep(
        id = item.getString("id"), name = item.optString("name"),
        app = item.optString("app").ifBlank { null }, seconds = item.optLong("seconds", 0L).coerceAtLeast(0L),
      )
    }
  }.getOrDefault(emptyList())

  fun isActive(context: Context): Boolean {
    load(context)
    return index < steps.size
  }

  /**
   * Whether the run still closes apps and hides notifications: until the routine's timer ends (plus grace for a late
   * alarm), or for a few hours for one that waits for "완료". A run whose alarm was lost (force stop) or that was
   * simply left open stops closing apps on its own; its routine stays on screen to be finished or ended.
   */
  fun isArmed(context: Context, now: Long = System.currentTimeMillis()): Boolean = now < armedUntil(context)

  private fun armedUntil(context: Context): Long =
    if (isActive(context)) GuardRules.runArmedUntil(startedAt, endsAt) else 0L

  /** The run as the window guard sees it (`armedUntil` 0: none). Only apps one can launch are ever closed. */
  fun guard(context: Context): RunGuard =
    RunGuard(armedUntil(context), allowed, current()?.app, launchable, current()?.name.orEmpty())

  private fun current(): RoutineStep? = steps.getOrNull(index)

  /** The common list, the routine's own app, and what must always work (phone, home, settings, alarms). */
  fun isAllowed(pkg: String): Boolean = pkg in allowed || pkg == current()?.app

  @Synchronized
  fun start(context: Context, stepsJson: String, common: List<String>) {
    val app = context.applicationContext
    load(app)
    val parsed = parseSteps(stepsJson)
    if (parsed.isEmpty()) return
    steps = parsed
    index = 0
    allowed = (common + alwaysAllowed(app)).toSet()
    launchable = launchablePackages(app)
    prefs(app).edit()
      .putString("steps", stepsJson).putStringSet("allowed", allowed).putStringSet("launchable", launchable)
      .apply()
    begin(app)
  }

  /**
   * The 허용 앱 list changed, or finished loading after the run began (the app reads it from storage only after it
   * starts): the run in progress follows it at once. Nothing to do without a run.
   */
  @Synchronized
  fun setCommon(context: Context, common: List<String>) {
    val app = context.applicationContext
    if (!isActive(app)) return
    val next = (common + alwaysAllowed(app)).toSet()
    if (next == allowed) return
    allowed = next
    prefs(app).edit().putStringSet("allowed", next).apply()
  }

  /** The current routine is finished, by its timer or by the owner. Moves on, or ends the run after the last. */
  @Synchronized
  fun completeCurrent(context: Context) {
    val app = context.applicationContext
    if (!isActive(app)) return
    val step = current() ?: return
    val now = System.currentTimeMillis()
    val done = JSONArray(prefs(app).getString("done", "[]"))
    done.put(JSONObject().put("id", step.id).put("startedAt", startedAt).put("endedAt", now).put("seconds", step.seconds))
    prefs(app).edit().putString("done", done.toString()).apply()
    index += 1
    if (index < steps.size) begin(app) else end(app, finished = true)
  }

  /** The owner ends the run early; the routine in progress is not counted. */
  @Synchronized
  fun stop(context: Context) {
    val app = context.applicationContext
    if (!isActive(app)) return
    end(app, finished = false)
  }

  private fun begin(context: Context) {
    val step = current() ?: return
    startedAt = System.currentTimeMillis()
    endsAt = if (step.seconds > 0) startedAt + step.seconds * 1000 else 0L
    prefs(context).edit().putInt("index", index).putLong("startedAt", startedAt).putLong("endsAt", endsAt).apply()
    cancelAlarm(context)
    if (endsAt > 0) scheduleAlarm(context, endsAt)
    showNotification(context, step)
    FocusGuardService.refresh()
    syncQuiet(context)
    step.app?.let { launch(context, it) }
    runCatching { onChange?.invoke() }
  }

  private fun end(context: Context, finished: Boolean) {
    cancelAlarm(context)
    steps = emptyList()
    index = 0
    startedAt = 0L
    endsAt = 0L
    prefs(context).edit().remove("steps").remove("index").remove("startedAt").remove("endsAt").apply()
    context.sendBroadcast(Intent(LIVE_DISMISS).setComponent(ComponentName(context.packageName, LIVE_RECEIVER)))
    FocusGuardService.refresh()
    syncQuiet(context)
    // Back to Dayframe after the last routine, which also lets it record what was done straight away.
    if (finished) launch(context, context.packageName)
    runCatching { onChange?.invoke() }
  }

  /** `{ active, index, total, id, name, app, startedAt, endsAt, next }` for the app's screens. */
  fun stateJson(context: Context): String {
    load(context)
    val step = current()
    val state = JSONObject().put("active", step != null)
    if (step != null) {
      state.put("index", index).put("total", steps.size).put("id", step.id).put("name", step.name)
        .put("app", step.app ?: "").put("startedAt", startedAt).put("endsAt", endsAt)
        .put("next", steps.getOrNull(index + 1)?.name ?: "")
    }
    return state.toString()
  }

  /** The routines finished since the app last asked, oldest first. Asking empties the list. */
  @Synchronized
  fun drainDone(context: Context): String {
    val prefs = prefs(context)
    val done = prefs.getString("done", "[]") ?: "[]"
    if (done != "[]") prefs.edit().remove("done").apply()
    return done
  }

  /** After a restart the alarm is gone and nothing is in front any more, so the run is ended. */
  fun onBoot(context: Context) {
    if (isActive(context)) stop(context) else syncQuiet(context)
  }

  /**
   * Other apps' notifications while a run closes apps: Do Not Disturb, turned on while the run is armed and off
   * right after. Android lets a notification listener (설정 > 알림 접근) switch it, but has no way for an app to
   * let chosen apps through; the owner's own exceptions in the phone's Do Not Disturb settings still apply.
   * Nothing is taken out of the notification list, so nothing comes back later as a new alert. A Do Not Disturb
   * the owner (or a focus session) already had on is theirs: it is neither changed nor ended here. Safe to call any
   * time; the alarm set here turns it off when a run that was left behind stops being armed.
   */
  @Synchronized
  fun syncQuiet(context: Context) {
    val app = context.applicationContext
    val prefs = prefs(app)
    val engaged = prefs.getBoolean(KEY_QUIET, false)
    val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val granted = runCatching { manager.isNotificationPolicyAccessGranted }.getOrDefault(false)
    val until = armedUntil(app)
    if (System.currentTimeMillis() < until) {
      if (!engaged && granted && manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL) {
        runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY) }
          .onSuccess { prefs.edit().putBoolean(KEY_QUIET, true).apply() }
      }
      scheduleDisarm(app, until)
      return
    }
    cancelDisarm(app)
    if (!engaged) return
    prefs.edit().putBoolean(KEY_QUIET, false).apply()
    if (!granted) return
    // From Android 15 (API 35) this only ends the mode this app started. Before that it is global, so it is
    // skipped unless the phone is still in the state the run put it in.
    if (Build.VERSION.SDK_INT >= 35 || manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_PRIORITY) {
      runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL) }
    }
  }

  /** Whether the run turned Do Not Disturb on (for the diagnostic log). */
  fun quietEngaged(context: Context): Boolean = prefs(context).getBoolean(KEY_QUIET, false)

  private fun disarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context, REQ_DISARM,
    Intent(context, RoutineReceiver::class.java).setAction(ACTION_DISARM),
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

  /** The alarm of a routine that was already left behind (stopped, finished by hand) must not end the next one. */
  fun onStepEnd(context: Context, forIndex: Int, forEndsAt: Long) {
    load(context)
    if (isActive(context) && forIndex == index && forEndsAt == endsAt && endsAt > 0) completeCurrent(context)
  }

  private fun showNotification(context: Context, step: RoutineStep) {
    val next = steps.getOrNull(index + 1)?.name
    val intent = Intent(LIVE_SHOW).setComponent(ComponentName(context.packageName, LIVE_RECEIVER))
      .putExtra("title", step.name)
      .putExtra("badge", "루틴 ${index + 1}/${steps.size}")
      .putExtra("subtitle", if (next != null) "다음: $next" else "마지막 루틴")
      .putExtra("timed", endsAt > 0)
      .putExtra("target", if (endsAt > 0) endsAt else startedAt)
    context.sendBroadcast(intent)
  }

  fun launch(context: Context, pkg: String) {
    val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: return
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    // Android lets an app with a connected accessibility service open another app while it is not in front.
    runCatching { (FocusGuardService.instance ?: context).startActivity(intent) }
  }

  private fun alarmIntent(context: Context, forEndsAt: Long): PendingIntent = PendingIntent.getBroadcast(
    context, REQ_STEP_END,
    Intent(context, RoutineReceiver::class.java).setAction(ACTION_STEP_END).putExtra("index", index).putExtra("endsAt", forEndsAt),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun scheduleAlarm(context: Context, at: Long) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = alarmIntent(context, at)
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    runCatching {
      if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
    }.onFailure { runCatching { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent) } }
  }

  private fun cancelAlarm(context: Context) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    runCatching { alarms.cancel(alarmIntent(context, 0L)) }
  }

  /** Every app with an icon in the launcher. Only these are ever sent home; system dialogs and overlays are not. */
  fun launchablePackages(context: Context): Set<String> = runCatching {
    val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    context.packageManager.queryIntentActivities(intent, 0).mapNotNull { it.activityInfo?.packageName }.toSet()
  }.getOrDefault(emptySet())

  /** What a run never closes, so the phone stays a phone: Dayframe, home, calls, settings, the alarm clock. */
  private fun alwaysAllowed(context: Context): Set<String> {
    val pm = context.packageManager
    val result = mutableSetOf(
      context.packageName, "com.android.settings", "com.android.systemui", "com.android.phone", "com.android.server.telecom",
      "com.samsung.android.incallui", "com.samsung.android.dialer", "com.google.android.dialer", "com.android.dialer",
      "com.android.emergency", "com.sec.android.app.safetyassurance",
    )
    runCatching {
      pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0)
        .mapNotNullTo(result) { it.activityInfo?.packageName }
    }
    runCatching { (context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager)?.defaultDialerPackage?.let(result::add) }
    runCatching {
      pm.queryIntentActivities(Intent(AlarmClock.ACTION_SHOW_ALARMS), 0).mapNotNullTo(result) { it.activityInfo?.packageName }
    }
    runCatching {
      Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_INPUT_METHODS).orEmpty().split(':')
        .mapNotNullTo(result) { ComponentName.unflattenFromString(it)?.packageName }
    }
    return result
  }
}
