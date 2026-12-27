package com.ggumtak.dayframe.focusguard

import android.app.AlarmManager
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

/**
 * One routine of a run: the habit it checks off, the app it opens, and how long it lasts (0: until "완료"). A
 * 뽀모도로 routine (`focus` > 0) alternates `focus` and `rest` seconds instead, for `rounds` focus rounds (0: until
 * "완료").
 */
internal data class RoutineStep(
  val id: String, val name: String, val app: String?, val seconds: Long,
  val focus: Long = 0L, val rest: Long = 0L, val rounds: Int = 0,
) {
  val pomodoro get() = focus > 0L
  val isBreakStep get() = id.startsWith("__break__:")
  val isLongBreakStep get() = id.startsWith("__break__:long:")
}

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
  const val ACTION_PAUSE = "com.ggumtak.dayframe.focusguard.ROUTINE_PAUSE"
  const val ACTION_RESUME = "com.ggumtak.dayframe.focusguard.ROUTINE_RESUME"
  const val ACTION_PAUSE_EXPIRED = "com.ggumtak.dayframe.focusguard.ROUTINE_PAUSE_EXPIRED"
  private const val REQ_PAUSE_EXPIRED = 42302
  private const val LIVE_RECEIVER = "com.ggumtak.dayframe.focuslive.FocusLiveActionReceiver"
  private const val LIVE_SHOW = "com.ggumtak.dayframe.focuslive.ROUTINE_SHOW"
  private const val LIVE_DISMISS = "com.ggumtak.dayframe.focuslive.ROUTINE_DISMISS"
  private const val LIVE_BREAK_BANNER = "com.ggumtak.dayframe.focuslive.BREAK_BANNER"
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
  /** The owner's 허용 앱 list, kept with or without a run (focus sessions let their notifications through too). */
  @Volatile private var common: Set<String> = emptySet()
  /** When the routine in progress was paused (0: running). */
  @Volatile private var pausedAt = 0L
  /** A timed routine's time left when it was paused. */
  @Volatile private var remaining = 0L
  /** A 뽀모도로 routine: whether it is on a break, which focus round it is in (from 1), and when this phase began. */
  @Volatile private var resting = false
  @Volatile private var round = 0
  @Volatile private var phaseStartedAt = 0L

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
      common = prefs.getStringSet("common", emptySet()).orEmpty().toSet()
      pausedAt = prefs.getLong("pausedAt", 0L)
      remaining = prefs.getLong("remaining", 0L)
      resting = prefs.getBoolean("resting", false)
      round = prefs.getInt("round", 0)
      phaseStartedAt = prefs.getLong("phaseStartedAt", 0L)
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
        focus = item.optLong("focus", 0L).coerceAtLeast(0L), rest = item.optLong("rest", 0L).coerceAtLeast(0L),
        rounds = item.optInt("rounds", 0).coerceAtLeast(0),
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

  /** True while the active routine run is on a synthetic long-break step (`__break__:long:...`). */
  fun isOnLongBreak(context: Context): Boolean =
    isActive(context) && current()?.isLongBreakStep == true

  /** Until when the run in progress closes apps (0: no run, paused, or on a long break). */
  fun armedUntil(context: Context): Long =
    if (isActive(context) && pausedAt == 0L && current()?.isLongBreakStep != true) {
      GuardRules.runArmedUntil(startedAt, endsAt)
    } else {
      0L
    }

  /**
   * Until when the run keeps notifications quiet: while it closes apps; long breaks always release DND/quiet;
   * short breaks and pauses stay quiet only with 휴식 · 일시정지 중에도 숨기기 (`spanPauses`).
   */
  fun quietUntil(context: Context, spanPauses: Boolean): Long {
    if (!isActive(context)) return 0L
    val step = current() ?: return 0L
    if (step.isLongBreakStep) return 0L
    if (pausedAt == 0L) {
      val onShortBreak = (resting && step.pomodoro) || step.isBreakStep
      return if (onShortBreak && !spanPauses) 0L else armedUntil(context)
    }
    return if (spanPauses) pausedAt + GuardRules.ROUTINE_PAUSE_MS else 0L
  }

  /** Whether the routine in progress is paused. */
  fun isPaused(context: Context): Boolean = isActive(context) && pausedAt != 0L

  /** The run as the window guard sees it (`armedUntil` 0: none). Only apps one can launch are ever closed. */
  fun guard(context: Context): RunGuard = RunGuard(
    armedUntil(context), allowed, current()?.app, launchable, current()?.name.orEmpty(), stepApps(), common,
  )

  private fun current(): RoutineStep? = steps.getOrNull(index)

  /** The app of every routine of the run, each allowed for the whole run. */
  fun stepApps(): Set<String> = steps.mapNotNullTo(mutableSetOf()) { it.app }

  /** The owner's 허용 앱 list. */
  fun common(context: Context): Set<String> {
    load(context)
    return common
  }

  /** The common list, every routine app of the run, and what must always work (phone, home, settings, alarms). */
  fun isAllowed(pkg: String): Boolean = pkg in allowed || pkg in stepApps()

  @Synchronized
  fun start(context: Context, stepsJson: String, common: List<String>) {
    val app = context.applicationContext
    load(app)
    val parsed = parseSteps(stepsJson)
    if (parsed.isEmpty()) return
    steps = parsed
    index = 0
    this.common = common.toSet()
    allowed = (common + alwaysAllowed(app)).toSet()
    launchable = launchablePackages(app)
    prefs(app).edit()
      .putString("steps", stepsJson).putStringSet("allowed", allowed).putStringSet("launchable", launchable)
      .putStringSet("common", this.common)
      .apply()
    begin(app)
  }

  private fun stepsToJson(list: List<RoutineStep>): String {
    val array = JSONArray()
    for (step in list) {
      val item = JSONObject()
        .put("id", step.id)
        .put("name", step.name)
        .put("app", step.app ?: "")
        .put("seconds", step.seconds)
      if (step.pomodoro) {
        item.put("focus", step.focus).put("rest", step.rest).put("rounds", step.rounds)
      }
      array.put(item)
    }
    return array.toString()
  }

  /**
   * Appends routines to the active run without interrupting the current step, timer, or quiet mode.
   * Upcoming steps already queued with the same id are deduplicated.
   */
  @Synchronized
  fun appendSteps(context: Context, stepsJson: String) {
    val app = context.applicationContext
    load(app)
    val parsed = parseSteps(stepsJson)
    if (parsed.isEmpty()) return
    if (!isActive(app)) {
      start(app, stepsJson, common.toList())
      return
    }
    val queuedIds = steps.drop(index).mapTo(mutableSetOf()) { it.id }
    val toAdd = mutableListOf<RoutineStep>()
    for (step in parsed) {
      if (queuedIds.add(step.id)) toAdd.add(step)
    }
    if (toAdd.isEmpty()) return
    steps = steps + toAdd
    prefs(app).edit().putString("steps", stepsToJson(steps)).apply()
    current()?.let { showNotification(app, it) }
    FocusGuardService.refresh()
    syncQuiet(app)
    runCatching { GuardLog.mark(app, System.currentTimeMillis(), "ROUTINE_APPEND +${toAdd.size} total=${steps.size}") }
    runCatching { onChange?.invoke() }
  }

  /**
   * The 허용 앱 list changed, or finished loading (the app reads it from storage only after it starts). Kept with or
   * without a run, for focus sessions' notifications; a run in progress follows it at once.
   */
  @Synchronized
  fun setCommon(context: Context, list: List<String>) {
    val app = context.applicationContext
    load(app)
    val next = list.toSet()
    if (next != common) {
      common = next
      prefs(app).edit().putStringSet("common", next).apply()
    }
    if (!isActive(app)) return
    val nextAllowed = (next + alwaysAllowed(app)).toSet()
    if (nextAllowed == allowed) return
    allowed = nextAllowed
    prefs(app).edit().putStringSet("allowed", nextAllowed).apply()
  }

  /** The current routine is finished, by its timer or by the owner. Moves on, or ends the run after the last. */
  @Synchronized
  fun completeCurrent(context: Context) {
    val app = context.applicationContext
    if (!isActive(app)) return
    val step = current() ?: return
    // Finished while paused: it ended when the pause began (paused time never counts as routine time).
    val endedAt = if (pausedAt != 0L) pausedAt else System.currentTimeMillis()
    if (step.pomodoro) {
      // The focus round in progress counts as far as it went; breaks never count. The routine itself is then
      // checked in by an entry of no length.
      if (!resting && phaseStartedAt > 0L) recordDone(app, step, phaseStartedAt, endedAt, step.focus, round = true)
      recordDone(app, step, endedAt, endedAt, 0L, round = false)
      runCatching { GuardLog.mark(app, endedAt, "POMODORO_DONE rounds=${if (resting) round else round - 1}") }
    } else {
      recordDone(app, step, startedAt, endedAt, step.seconds, round = false)
    }
    clearPause(app)
    clearPomodoro(app)
    index += 1
    if (index < steps.size) begin(app) else end(app, finished = true)
  }

  /**
   * What was done, for the app to record when it is awake: `round` entries are 뽀모도로 focus rounds (focus time
   * only); the others check the habit in, with the routine's own time.
   */
  private fun recordDone(context: Context, step: RoutineStep, from: Long, to: Long, seconds: Long, round: Boolean) {
    val done = JSONArray(prefs(context).getString("done", "[]"))
    val entry = JSONObject().put("id", step.id).put("startedAt", from).put("endedAt", to).put("seconds", seconds)
    if (round) entry.put("round", true)
    done.put(entry)
    prefs(context).edit().putString("done", done.toString()).apply()
  }

  /**
   * A 뽀모도로 routine's phase ended (its alarm): focus → break (or the next round when there is no break), break →
   * the next focus round. After its set number of rounds, or once it has gone on for `GuardRules.POMODORO_STEP_MS`,
   * the routine is complete and the run moves on.
   */
  private fun nextPhase(context: Context, step: RoutineStep) {
    val now = System.currentTimeMillis()
    // A late alarm (Doze) does not stretch the round that ended.
    val phaseEnd = minOf(now, endsAt.takeIf { it > 0L } ?: now)
    val wasResting = resting
    val next = GuardRules.pomodoroNext(resting, round, step.rounds, step.rest, now - startedAt)
    if (next.keepRound) recordDone(context, step, phaseStartedAt, phaseEnd, step.focus, round = true)
    if (next.done) {
      recordDone(context, step, phaseEnd, phaseEnd, 0L, round = false)
      runCatching { GuardLog.mark(context, now, "POMODORO_DONE rounds=$round") }
      clearPomodoro(context)
      index += 1
      if (index < steps.size) begin(context) else end(context, finished = true)
      return
    }
    resting = next.resting
    round = next.round
    phaseStartedAt = now
    endsAt = now + (if (resting) step.rest else step.focus) * 1000
    persistPomodoro(context)
    prefs(context).edit().putLong("endsAt", endsAt).apply()
    cancelAlarm(context)
    scheduleAlarm(context, endsAt)
    showNotification(context, step)
    FocusGuardService.refresh()
    syncQuiet(context)
    buzz(context)
    if (!wasResting && resting) {
      val mins = ((step.rest + 30L) / 60L).coerceAtLeast(1L)
      sendBreakBanner(
        context = context,
        title = "쉬는 시간 시작",
        badge = "${mins}분",
        subtitle = if (step.name.isNotBlank()) "${step.name} · 잠시 숨을 고르고 쉬어 가세요." else "잠시 숨을 고르고 눈을 쉬게 해 주세요.",
        isStart = true,
      )
    } else if (wasResting && !resting) {
      sendBreakBanner(
        context = context,
        title = "쉬는 시간 끝",
        badge = "",
        subtitle = if (step.name.isNotBlank()) "‘${step.name}’ 집중을 시작해요." else "다시 집중을 시작할 시간이에요.",
        isStart = false,
      )
      step.app?.let { launch(context, it) }
    }
    runCatching { GuardLog.mark(context, now, if (resting) "POMODORO_BREAK after $round" else "POMODORO_FOCUS $round") }
    runCatching { onChange?.invoke() }
  }

  private fun persistPomodoro(context: Context) {
    prefs(context).edit().putBoolean("resting", resting).putInt("round", round).putLong("phaseStartedAt", phaseStartedAt).apply()
  }

  private fun clearPomodoro(context: Context) {
    resting = false
    round = 0
    phaseStartedAt = 0L
    prefs(context).edit().remove("resting").remove("round").remove("phaseStartedAt").apply()
  }

  /** A short buzz as a 뽀모도로 phase changes (the focus tab's end sounds belong to JavaScript, asleep here). */
  private fun buzz(context: Context) {
    runCatching {
      val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? android.os.VibratorManager)?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? android.os.Vibrator
      } ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vibrator.vibrate(android.os.VibrationEffect.createWaveform(longArrayOf(0, 120, 120, 120), -1))
      } else {
        @Suppress("DEPRECATION")
        vibrator.vibrate(longArrayOf(0, 120, 120, 120), -1)
      }
    }
  }

  /**
   * Pauses the routine in progress: a timed one keeps its time left, the alarm that would end it is cancelled, apps
   * are no longer closed (the owner needs the phone for something else) and notifications follow 휴식 · 일시정지 중에도
   * 숨기기. A pause left for `GuardRules.ROUTINE_PAUSE_MS` ends the run, as 끝내기 does.
   */
  @Synchronized
  fun pause(context: Context) {
    val app = context.applicationContext
    if (!isActive(app) || pausedAt != 0L) return
    val step = current() ?: return
    val now = System.currentTimeMillis()
    pausedAt = now
    remaining = if (endsAt > 0) (endsAt - now).coerceAtLeast(0L) else 0L
    prefs(app).edit().putLong("pausedAt", pausedAt).putLong("remaining", remaining).apply()
    cancelAlarm(app)
    schedulePauseExpiry(app, now + GuardRules.ROUTINE_PAUSE_MS)
    showNotification(app, step)
    FocusGuardService.refresh()
    syncQuiet(app)
    runCatching { GuardLog.mark(app, now, "ROUTINE_PAUSED ${remaining / 1000}s left") }
    runCatching { onChange?.invoke() }
  }

  /** Carries on where the pause left off: the same time left, the alarm, the closed apps and quiet notifications. */
  @Synchronized
  fun resume(context: Context) {
    val app = context.applicationContext
    if (!isActive(app) || pausedAt == 0L) return
    val step = current() ?: return
    val now = System.currentTimeMillis()
    // The paused stretch is left out of the routine's time, and of the 뽀모도로 phase it fell in.
    val pausedFor = (now - pausedAt).coerceAtLeast(0L)
    startedAt += pausedFor
    if (step.pomodoro && phaseStartedAt > 0L) {
      phaseStartedAt += pausedFor
      persistPomodoro(app)
    }
    endsAt = if (step.seconds > 0 || step.pomodoro) now + remaining else 0L
    clearPause(app)
    prefs(app).edit().putLong("startedAt", startedAt).putLong("endsAt", endsAt).apply()
    if (endsAt > 0) scheduleAlarm(app, endsAt)
    showNotification(app, step)
    FocusGuardService.refresh()
    syncQuiet(app)
    runCatching { GuardLog.mark(app, now, "ROUTINE_RESUMED") }
    runCatching { onChange?.invoke() }
  }

  /** The pause ran out (`forPausedAt` tells the pause apart from a later one): the run ends, as 끝내기 ends it. */
  fun onPauseExpired(context: Context, forPausedAt: Long) {
    load(context)
    if (!isActive(context) || pausedAt == 0L || pausedAt != forPausedAt) return
    runCatching { GuardLog.mark(context, System.currentTimeMillis(), "ROUTINE_PAUSE_EXPIRED stopped") }
    stop(context)
  }

  private fun clearPause(context: Context) {
    if (pausedAt == 0L && remaining == 0L) return
    cancelPauseExpiry(context)
    pausedAt = 0L
    remaining = 0L
    prefs(context).edit().remove("pausedAt").remove("remaining").apply()
  }

  private fun pauseExpiryIntent(context: Context, forPausedAt: Long): PendingIntent = PendingIntent.getBroadcast(
    context, REQ_PAUSE_EXPIRED,
    Intent(context, RoutineReceiver::class.java).setAction(ACTION_PAUSE_EXPIRED).putExtra("pausedAt", forPausedAt),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun schedulePauseExpiry(context: Context, at: Long) = scheduleExact(context, at, pauseExpiryIntent(context, pausedAt))

  private fun cancelPauseExpiry(context: Context) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    runCatching { alarms.cancel(pauseExpiryIntent(context, 0L)) }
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
    val prevStep = steps.getOrNull(index - 1)
    clearPause(context)
    startedAt = System.currentTimeMillis()
    if (step.pomodoro) {
      // A 뽀모도로 routine begins with its first focus round.
      resting = false
      round = 1
      phaseStartedAt = startedAt
      persistPomodoro(context)
      endsAt = startedAt + step.focus * 1000
      runCatching { GuardLog.mark(context, startedAt, "POMODORO_FOCUS 1 (${step.focus / 60}m/${step.rest / 60}m x${step.rounds})") }
    } else {
      clearPomodoro(context)
      endsAt = if (step.seconds > 0) startedAt + step.seconds * 1000 else 0L
    }
    prefs(context).edit().putInt("index", index).putLong("startedAt", startedAt).putLong("endsAt", endsAt).apply()
    cancelAlarm(context)
    if (endsAt > 0) scheduleAlarm(context, endsAt)
    showNotification(context, step)
    FocusGuardService.refresh()
    syncQuiet(context)
    if (step.isBreakStep) {
      buzz(context)
      val mins = ((step.seconds + 30L) / 60L).coerceAtLeast(1L)
      val nextName = steps.getOrNull(index + 1)?.name
      val subtitle = when {
        !nextName.isNullOrBlank() -> "다음: $nextName"
        step.isLongBreakStep -> "잠시 자리에서 일어나 스트레칭해 보세요."
        else -> "잠시 숨을 고르고 눈을 쉬게 해 주세요."
      }
      sendBreakBanner(
        context = context,
        title = if (step.isLongBreakStep) "긴 휴식 시작" else "쉬는 시간 시작",
        badge = "${mins}분",
        subtitle = subtitle,
        isStart = true,
      )
    } else if (prevStep?.isBreakStep == true) {
      buzz(context)
      sendBreakBanner(
        context = context,
        title = if (prevStep.isLongBreakStep) "긴 휴식 끝" else "쉬는 시간 끝",
        badge = "",
        subtitle = if (step.name.isNotBlank()) "‘${step.name}’ 시작" else "다시 집중을 시작할 시간이에요.",
        isStart = false,
      )
    }
    step.app?.let { launch(context, it) }
    runCatching { onChange?.invoke() }
  }

  private fun end(context: Context, finished: Boolean) {
    cancelAlarm(context)
    clearPause(context)
    clearPomodoro(context)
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

  /**
   * `{ active, index, total, id, name, app, startedAt, endsAt, next, pausedAt, remaining, phase, round, rounds }` for
   * the app's screens (`pausedAt` 0: running; `remaining`: a paused timed routine's time left, in ms; `phase`
   * "focus" / "rest" for a 뽀모도로 routine, "" otherwise; `rounds` 0: until 완료).
   */
  fun stateJson(context: Context): String {
    load(context)
    val step = current()
    val state = JSONObject().put("active", step != null)
    if (step != null) {
      state.put("index", index).put("total", steps.size).put("id", step.id).put("name", step.name)
        .put("app", step.app ?: "").put("startedAt", startedAt).put("endsAt", endsAt)
        .put("next", steps.getOrNull(index + 1)?.name ?: "")
        .put("pausedAt", pausedAt).put("remaining", remaining)
        .put("phase", if (!step.pomodoro) "" else if (resting) "rest" else "focus")
        .put("round", if (step.pomodoro) round else 0).put("rounds", step.rounds)
    }
    return state.toString()
  }

  /**
   * The routines finished since the app last asked, oldest first. Asking empties the list (app builds before
   * `pendingDone` / `ackDone`).
   */
  @Synchronized
  fun drainDone(context: Context): String {
    val prefs = prefs(context)
    val done = prefs.getString("done", "[]") ?: "[]"
    if (done != "[]") prefs.edit().remove("done").apply()
    return done
  }

  /**
   * What was done and not yet kept by the app, oldest first, left in place: the app stores it on its side first and
   * then removes it here with `ackDone`, so a process killed in between loses nothing (it is read again, and the app
   * drops what it already holds).
   */
  @Synchronized
  fun pendingDone(context: Context): String = prefs(context).getString("done", "[]") ?: "[]"

  /** The app has kept the first `count` entries of `pendingDone`; anything recorded since stays. */
  @Synchronized
  fun ackDone(context: Context, count: Int) {
    if (count <= 0) return
    val prefs = prefs(context)
    val done = runCatching { JSONArray(prefs.getString("done", "[]")) }.getOrElse { JSONArray() }
    val rest = JSONArray()
    for (i in count until done.length()) rest.put(done.get(i))
    prefs.edit().apply { if (rest.length() == 0) remove("done") else putString("done", rest.toString()) }.commit()
    runCatching { GuardLog.mark(context, System.currentTimeMillis(), "DONE_KEPT n=$count left=${rest.length()}") }
  }

  /** After a restart the alarm is gone and nothing is in front any more, so the run is ended. */
  fun onBoot(context: Context) {
    if (isActive(context)) stop(context) else syncQuiet(context)
  }

  /** Notifications follow the run: `QuietController` keeps them in line with every quiet stretch (runs and focus). */
  fun syncQuiet(context: Context) = QuietController.sync(context)


  /** The alarm of a routine that was already left behind (stopped, finished by hand) must not end the next one. */
  fun onStepEnd(context: Context, forIndex: Int, forEndsAt: Long) {
    load(context)
    synchronized(this) {
      // A paused routine's alarm was cancelled; one that fires anyway must not finish it.
      if (!isActive(context) || pausedAt != 0L || forIndex != index || forEndsAt != endsAt || endsAt <= 0) return
      val step = current() ?: return
      if (step.pomodoro) nextPhase(context.applicationContext, step) else completeCurrent(context)
    }
  }

  private fun sendBreakBanner(context: Context, title: String, badge: String, subtitle: String, isStart: Boolean) {
    val intent = Intent(LIVE_BREAK_BANNER).setComponent(ComponentName(context.packageName, LIVE_RECEIVER))
      .putExtra("title", title)
      .putExtra("badge", badge)
      .putExtra("subtitle", subtitle)
      .putExtra("isStart", isStart)
    context.sendBroadcast(intent)
  }

  private fun showNotification(context: Context, step: RoutineStep) {
    val next = steps.getOrNull(index + 1)?.name
    val isBreak = (step.pomodoro && resting) || step.isBreakStep
    // A 뽀모도로 or break step shows its phase: "집중 2회차" (of 4: "집중 2/4"), "휴식", or "긴 휴식".
    val phase = when {
      step.isLongBreakStep -> "긴 휴식"
      step.isBreakStep -> "휴식"
      !step.pomodoro -> null
      resting -> "휴식"
      step.rounds > 0 -> "집중 $round/${step.rounds}"
      else -> "집중 ${round}회차"
    }
    val badge = "루틴 ${index + 1}/${steps.size}"
    val intent = Intent(LIVE_SHOW).setComponent(ComponentName(context.packageName, LIVE_RECEIVER))
      .putExtra("title", step.name)
      .putExtra("badge", if (phase != null) "$phase · $badge" else badge)
      .putExtra("subtitle", if (next != null) "다음: $next" else "마지막 루틴")
      .putExtra("timed", endsAt > 0)
      .putExtra("target", if (endsAt > 0) endsAt else startedAt)
      .putExtra("isBreak", isBreak)
    if (pausedAt != 0L) {
      // A stopped clock: the time left of a timed routine, or the time spent so far on one that waits for 완료.
      intent.putExtra("paused", true).putExtra("pausedText", clockText(if (endsAt > 0) remaining else pausedAt - startedAt))
    }
    context.sendBroadcast(intent)
  }

  /** "8:50", "1:02:05". */
  private fun clockText(ms: Long): String {
    val total = (ms.coerceAtLeast(0L) + 999) / 1000
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
  }

  /**
   * Opens `pkg` as a standalone app. For external packages with `fresh = true` (starting a routine, moving to the
   * next subject, or resuming focus after a break), resolves the launcher main activity cleanly and sets
   * `FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK` via a non-Activity context so the chosen app always
   * starts cleanly in its own task and never embeds inside Dayframe's task.
   */
  fun launch(context: Context, pkg: String, fresh: Boolean = true) {
    val appContext = context.applicationContext
    val pm = appContext.packageManager
    val isSelf = pkg == appContext.packageName
    val intent = if (!isSelf) {
      val query = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg)
      val activityInfo = pm.queryIntentActivities(query, 0).firstOrNull()?.activityInfo
      if (activityInfo != null) {
        Intent(Intent.ACTION_MAIN)
          .addCategory(Intent.CATEGORY_LAUNCHER)
          .setPackage(pkg)
          .setComponent(ComponentName(activityInfo.packageName, activityInfo.name))
      } else {
        pm.getLaunchIntentForPackage(pkg)
      }
    } else {
      pm.getLaunchIntentForPackage(pkg)
    } ?: return

    intent.flags = if (!isSelf && fresh) {
      Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
    } else {
      Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
    }
    // Always launch from a non-Activity context (accessibility service when connected, else applicationContext)
    // so Android never attaches the target activity onto Dayframe's task stack.
    runCatching { (FocusGuardService.instance ?: appContext).startActivity(intent) }
  }

  private fun alarmIntent(context: Context, forEndsAt: Long): PendingIntent = PendingIntent.getBroadcast(
    context, REQ_STEP_END,
    Intent(context, RoutineReceiver::class.java).setAction(ACTION_STEP_END).putExtra("index", index).putExtra("endsAt", forEndsAt),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun scheduleAlarm(context: Context, at: Long) = scheduleExact(context, at, alarmIntent(context, at))

  /**
   * Every alarm of this module: exact (on time also with the phone locked and idle) wherever Android allows it,
   * which the app's USE_EXACT_ALARM does; else as close as Android lets it be. An alarm that ends something armed
   * (a routine, a pause, a quiet stretch) must never wait for the phone to wake up for other reasons.
   */
  internal fun scheduleExact(context: Context, at: Long, intent: PendingIntent) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    val set = runCatching {
      if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
    }.isSuccess
    if (!set) runCatching { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent) }
    if (!exact || !set) runCatching { GuardLog.mark(context, System.currentTimeMillis(), "ALARM_INEXACT at=$at") }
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
  fun alwaysAllowed(context: Context): Set<String> {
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
