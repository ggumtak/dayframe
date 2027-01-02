package com.ggumtak.dayframe.focuslive

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.View
import android.widget.RemoteViews
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.time.Duration
import java.time.Instant

/** What JavaScript last asked to show. Kept on disk so an alarm can redraw it while the app is asleep. */
internal data class LiveState(
  val phase: String,
  val isCountdown: Boolean,
  val targetEpochMs: Long,
  val pausedText: String,
  val title: String,
  val badgeText: String,
  val subtitle: String,
  val progress: Int,
  val progressMax: Int,
  val canExtend: Boolean,
  val accentColor: String,
  /** A routine run (focus-app-guard's RoutineEngine): its buttons go to that engine, not to JavaScript. */
  val routine: Boolean = false,
  /** The focus session or break shown (JavaScript's own name for it); empty for a routine run. */
  val session: String = "",
  /** When this was asked for: `progress` was true then. */
  val savedAt: Long = 0L,
  /** The workout (WorkoutLive), which has its own saved state. Never saved or loaded here. */
  val workout: Boolean = false,
  /** What follows by itself, each from the end of the one before: the break, the next round. See `at` (FocusSteps). */
  val next: List<LiveState> = emptyList(),
) {
  val isPaused get() = phase == "paused"
  val isBreak get() = phase == "break"

  fun save(prefs: SharedPreferences) {
    prefs.edit()
      .putBoolean(KEY_SHOWN, true)
      .putString("phase", phase).putBoolean("isCountdown", isCountdown).putLong("targetEpochMs", targetEpochMs)
      .putString("pausedText", pausedText).putString("title", title).putString("badgeText", badgeText)
      .putString("subtitle", subtitle).putInt("progress", progress).putInt("progressMax", progressMax)
      .putBoolean("canExtend", canExtend).putString("accentColor", accentColor).putBoolean("routine", routine)
      .putString("session", session).putLong("savedAt", savedAt).putString("next", nextText(next))
      .apply()
  }

  companion object {
    const val KEY_SHOWN = "shown"

    fun load(prefs: SharedPreferences): LiveState? {
      if (!prefs.getBoolean(KEY_SHOWN, false)) return null
      return LiveState(
        phase = prefs.getString("phase", null) ?: return null,
        isCountdown = prefs.getBoolean("isCountdown", true),
        targetEpochMs = prefs.getLong("targetEpochMs", 0L),
        pausedText = prefs.getString("pausedText", "").orEmpty(),
        title = prefs.getString("title", "").orEmpty(),
        badgeText = prefs.getString("badgeText", "").orEmpty(),
        subtitle = prefs.getString("subtitle", "").orEmpty(),
        progress = prefs.getInt("progress", 0),
        progressMax = prefs.getInt("progressMax", 1000),
        canExtend = prefs.getBoolean("canExtend", false),
        accentColor = prefs.getString("accentColor", null).orEmpty(),
        routine = prefs.getBoolean("routine", false),
        session = prefs.getString("session", null).orEmpty(),
        savedAt = prefs.getLong("savedAt", 0L),
        next = parseNext(prefs.getString("next", null).orEmpty()),
      )
    }
  }
}

/**
 * Draws the running focus timer as an ongoing notification and, where the phone allows it, as the timer in the
 * status bar. Which route reaches the status bar depends on the phone:
 *
 * - Android 17: `Notification.MetricStyle` with the timer as its critical metric. The system counts it down by
 *   itself in the chip, also on One UI 9.
 * - Android 16, not Samsung: a promoted ongoing notification whose chronometer the chip counts down by itself.
 * - Android 16 on a Galaxy (One UI 8.5): the chip shows the notification's short text rather than its
 *   chronometer, so the minutes left are written there and redrawn by an alarm each time the minute changes.
 *   A workout's rest is counted in seconds there (WorkoutLive).
 * - Before Android 16 nothing can put text in the status bar; the timer counts in the notification shade only.
 *
 * One UI shows a status-bar chip only for apps on Samsung's own list unless the notification carries the
 * `automation` extra below or the owner turned on Developer options > "모든 앱의 실시간 정보 보기".
 *
 * While the pill over other apps shows the timer (FocusOverlay.standsIn), the notification stays in the list without a
 * chip. A workout has no pill and always keeps its chip.
 */
internal object FocusLiveRenderer {
  private const val CHANNEL_ID = "focus-live-timer"
  private const val CHANNEL_NAME = "실시간 집중 타이머"
  private const val CATEGORY_STOPWATCH = "stopwatch"
  private const val NOTIFICATION_ID = 42077
  private const val ROUTINE_NOTIFICATION_ID = 42078
  const val WORKOUT_NOTIFICATION_ID = 42080
  private const val WORKOUT_GROUP_NOTIFICATION_ID = 42081
  private const val WORKOUT_GROUP = "workout"
  /** The group outlives the workout in it: going first, it would take that along, which reads as swiped away. */
  private const val WORKOUT_GROUP_EXTRA_MS = 60_000L
  /** What the group standing was last given as the end of the workout. */
  private var workoutGroupUntil = 0L
  private const val REQ_OPEN_FOCUS = 42100
  private const val REQ_ACTION_TOGGLE = 42101
  private const val REQ_ACTION_EXTEND = 42102
  private const val REQ_ACTION_STOP = 42103
  private const val REQ_ACTION_END_REST = 42104
  private const val REQ_TICK = 42105
  private const val REQ_ROUTINE_DONE = 42106
  private const val REQ_ROUTINE_STOP = 42107
  private const val ROUTINE_RECEIVER = "com.ggumtak.dayframe.focusguard.RoutineReceiver"
  private const val ROUTINE_DONE = "com.ggumtak.dayframe.focusguard.ROUTINE_DONE"
  private const val ROUTINE_STOP = "com.ggumtak.dayframe.focusguard.ROUTINE_STOP"
  private const val ROUTINE_PAUSE = "com.ggumtak.dayframe.focusguard.ROUTINE_PAUSE"
  private const val ROUTINE_RESUME = "com.ggumtak.dayframe.focusguard.ROUTINE_RESUME"
  private const val REQ_ROUTINE_TOGGLE = 42109
  private const val REQ_PHASE = 42116
  private const val KEY_ON_PILL = "onPill"
  private const val KEY_FOLLOWED = "followed"
  private const val ANDROID_17 = 37

  // Undocumented One UI keys, read by its SystemUI (One UI 8.5 and 9): they let a notification that already
  // meets Android's own Live Update rules past Samsung's app list. No other key of that family may be added;
  // `android.ongoingActivityNoti.style` in particular sends the notification down a path that cancels this one.
  private const val SAMSUNG_AUTOMATION = "android.ongoingActivityNoti.automation"
  private const val SAMSUNG_AUTOMATION_PACKAGE = "android.ongoingActivityNoti.automationPackage"
  private const val SAMSUNG_ALL_APPS_LIVE = "enable_notification_nowbar_test"

  @Volatile
  var lastPromotable: Boolean? = null
    private set

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-live", Context.MODE_PRIVATE)

  val isSamsung: Boolean get() = Build.MANUFACTURER.equals("samsung", ignoreCase = true)

  /** One UI's "모든 앱의 실시간 정보 보기": 1 on, 0 off, -1 absent (not a Galaxy), -2 not readable. */
  fun samsungAllAppsLive(context: Context): Int = runCatching {
    Settings.Secure.getInt(context.contentResolver, SAMSUNG_ALL_APPS_LIVE, -1)
  }.getOrDefault(-2)

  /** A Galaxy on Android 16 draws the short text in its chip, never the chronometer. */
  val chipNeedsText: Boolean
    get() = isSamsung && Build.VERSION.SDK_INT == Build.VERSION_CODES.BAKLAVA

  /**
   * A focus timer and a routine run each have their own notification and saved state (a "slot"), so ending one
   * never takes the other's notification or pill away. The timer pill shows the slot drawn last, and the other one
   * when that ends.
   */
  private fun slotPrefs(context: Context, routine: Boolean): SharedPreferences =
    if (routine) context.getSharedPreferences("focus-live-routine", Context.MODE_PRIVATE) else prefs(context)

  private fun notificationId(routine: Boolean) = if (routine) ROUTINE_NOTIFICATION_ID else NOTIFICATION_ID

  /**
   * What a slot shows now. Builds before the two slots kept a routine run in the focus timer's: a routine found there
   * (an update installed mid-run) is read as nothing, and taken down when the routine's own is.
   */
  private fun loadSlot(app: Context, routine: Boolean): LiveState? = savedSlot(app, routine)?.at(System.currentTimeMillis())

  /** As it was saved, which may be over with the next one begun. */
  private fun savedSlot(app: Context, routine: Boolean): LiveState? =
    LiveState.load(slotPrefs(app, routine))?.takeIf { it.routine == routine }

  @Synchronized
  fun show(context: Context, next: LiveState) {
    val app = context.applicationContext
    val now = System.currentTimeMillis()
    draw(app, next.copy(savedAt = now).at(now), now)
  }

  private fun draw(app: Context, state: LiveState, now: Long) {
    shownHere += state.routine
    returned -= state.routine
    state.save(slotPrefs(app, state.routine))
    val posted = runCatching { post(app, state) }
    planTick(app, now)
    if (!state.routine) planPhase(app, state)
    // Also when the notification failed: the pill must not go on counting a timer that was paused.
    FocusOverlay.show(app, state)
    posted.getOrThrow()
  }

  /**
   * The focus round or break shown is over: what follows it takes its place, without the app, which is asleep while
   * another app is in front. It counts the same once it wakes (focus/chain.ts).
   */
  @Synchronized
  fun advance(context: Context) {
    val app = context.applicationContext
    // What an earlier process saved no longer counts beside the app's screens.
    if (appDraws && false !in shownHere) return
    val saved = savedSlot(app, routine = false) ?: return
    val now = System.currentTimeMillis()
    if (!pillEnded(saved, now)) return planPhase(app, saved)
    val begun = saved.begunBy(now)
    // Nothing follows: its notification and its pill leave by themselves.
    val state = begun.lastOrNull()?.takeIf { !pillEnded(it, now) } ?: return
    // The app records them as they were shown.
    val prefs = prefs(app)
    prefs.edit().putString(KEY_FOLLOWED, keepBegun(prefs.getString(KEY_FOLLOWED, null).orEmpty(), begun)).apply()
    draw(app, state, now)
  }

  fun followed(context: Context, session: String): Long =
    begunAt(prefs(context.applicationContext).getString(KEY_FOLLOWED, null).orEmpty(), session)

  /** Wakes the phone too: an always-on display shows the timer, and the break's own alert rings at the same moment. */
  private fun planPhase(app: Context, state: LiveState?) {
    val alarms = app.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = PendingIntent.getBroadcast(app, REQ_PHASE,
      Intent(app, FocusLiveActionReceiver::class.java).setAction(FocusLiveActionReceiver.ACTION_PHASE),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val at = state?.let(::nextPhaseAt)
    if (at == null) {
      runCatching { alarms.cancel(intent) }
      return
    }
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    runCatching {
      if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
    }.onFailure { runCatching { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent) } }
  }

  private fun pending(context: Context): PendingAction {
    val prefs = prefs(context.applicationContext)
    // Saved before going on: the process may end right after.
    return PendingAction({ prefs.getString("pendingAction", null) }) {
      check(prefs.edit().putString("pendingAction", it).commit())
    }
  }

  /** Hands a tapped button to the app's screens. False when none is there: the tap is kept for the app to open. */
  fun answer(context: Context, action: String): Boolean {
    val session = runCatching { loadSlot(context.applicationContext, routine = false)?.session }.getOrNull().orEmpty()
    if (FocusLiveNotificationModule.dispatchAction(action, session)) return true
    runCatching { keepAction(context, action) }
    return false
  }

  @Synchronized
  private fun keepAction(context: Context, action: String) {
    val session = loadSlot(context.applicationContext, routine = false)?.session.orEmpty()
    pending(context).save(action, session, System.currentTimeMillis())
  }

  /** The tap kept for `session`, once. */
  @Synchronized
  fun takeAction(context: Context, session: String): Tap? = pending(context).take(session, System.currentTimeMillis())

  /** The timers shown by this process, by `routine`. Another saved one is only what an earlier process left. */
  private val shownHere = mutableSetOf<Boolean>()

  /** Those of an earlier process that this one gave the pill, their notification being there at the time. */
  private val returned = mutableSetOf<Boolean>()

  private fun known(state: LiveState) = state.routine in shownHere || state.routine in returned

  /** Which start of the phone this is: a timer from before a restart is over. */
  private fun boot(app: Context): Int = Settings.Global.getInt(app.contentResolver, Settings.Global.BOOT_COUNT, -1)

  /**
   * Remembers whether the pill has a timer, for a later process: its notification may have been swiped away meanwhile,
   * and then nothing else says that the timer still runs.
   */
  private fun keepOnPill(app: Context, routine: Boolean, onPill: Boolean) {
    val slot = slotPrefs(app, routine)
    if (onPillBefore(app, routine) == onPill) return
    if (onPill) slot.edit().putInt(KEY_ON_PILL, boot(app)).apply() else slot.edit().remove(KEY_ON_PILL).apply()
  }

  /** Also for a second timer beside the one on the pill: its chip is left out just the same. */
  @Synchronized
  fun keepOnPill(app: Context, onPill: Boolean) {
    // Also one that only its notification from an earlier process tells of: that can be swiped away from here on.
    val kept = if (onPill) running(app, unsure = false).filter { it.routine || !appDraws || known(it) } else shownSlots(app).filter { known(it) }
    kept.forEach { keepOnPill(app, it.routine, onPill) }
  }

  private fun onPillBefore(app: Context, routine: Boolean): Boolean =
    boot(app).let { it >= 0 && slotPrefs(app, routine).getInt(KEY_ON_PILL, -1) == it }

  /** As above, and for the focus timer only until the app's screens speak for it: it may have ended on another device. */
  private fun leftOnPill(app: Context, routine: Boolean) = (routine || !appDraws) && onPillBefore(app, routine)

  /** Whether the app's screens draw the focus timer in this process: what an earlier one saved no longer counts. */
  private var appDraws = false

  /**
   * Gives the pill the timer an earlier process left running, unless something was shown in this one already. Holding
   * the lock of `show` and `dismiss`, so it never replaces what they say.
   */
  @Synchronized
  fun returnPill(app: Context) {
    val saved = listOfNotNull(if (appDraws) null else loadSlot(app, routine = false), loadSlot(app, routine = true))
    if (saved.isEmpty()) return
    // Over: a clock set back later must not bring it back.
    saved.filter { pillEnded(it, System.currentTimeMillis()) }.forEach { keepOnPill(app, it.routine, onPill = false) }
    val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val state = pillToReturn(saved, System.currentTimeMillis()) { slot ->
      leftOnPill(app, slot.routine) || manager.activeNotifications.any { it.id == notificationId(slot.routine) }
    } ?: return
    returned += state.routine
    FocusOverlay.returned(if (state.routine) state.copy(accentColor = lastAccent(app)) else state)
  }

  /**
   * The app's screens are there and show the focus timer themselves from now on. One brought back from before them goes
   * first: the session may have ended on another device meanwhile, which they do not report as an end.
   */
  @Synchronized
  fun appTakesOver(context: Context) {
    if (appDraws) return
    appDraws = true
    returned -= false
    if (false !in shownHere) keepOnPill(context.applicationContext, routine = false, onPill = false)
    FocusOverlay.forgetReturnedFocus(context.applicationContext)
  }

  private fun shownSlots(app: Context): List<LiveState> = listOf(false, true).mapNotNull { routine ->
    // A routine's notification is drawn without JavaScript: it takes the accent the app saved last.
    loadSlot(app, routine)?.let { if (routine) it.copy(accentColor = lastAccent(app)) else it }
  }

  /**
   * Whether a timer's notification was last drawn here with its chip, by `routine`. Absent: not drawn in this process,
   * or drawing it failed.
   */
  private val chipDrawn = mutableMapOf<Boolean, Boolean>()

  private fun fitsPill(state: LiveState) = chipDrawn[state.routine] == !FocusOverlay.standsIn

  /**
   * The timers that still run. One saved by an earlier process counts only while its notification is there: without it,
   * the timer ended or the phone restarted meanwhile. Unanswered, it is asked again later (`unsure`).
   */
  private fun running(app: Context, unsure: Boolean): List<LiveState> {
    val now = System.currentTimeMillis()
    return shownSlots(app).filter { !pillEnded(it, now) && (known(it) || leftOnPill(app, it.routine) || posted(app, it.routine) ?: unsure) }
  }

  /** The countdown on the pill is over and the app asleep: the other timer has the pill from here, if one still runs. */
  @Synchronized
  fun handOver(app: Context, ended: LiveState) {
    // As in `returnPill`: what an earlier process saved of the focus timer no longer counts beside the app's screens.
    val next = running(app, unsure = false).firstOrNull {
      it.routine != ended.routine && (it.routine || !appDraws || false in shownHere)
    } ?: return
    if (next.routine !in shownHere) returned += next.routine
    FocusOverlay.takeOver(ended, next, fromBefore = next.routine !in shownHere)
  }

  /** Called by the minute alarm and when the accent changes: redraws whatever is still showing. */
  @Synchronized
  fun redraw(context: Context) {
    val app = context.applicationContext
    val from = System.currentTimeMillis()
    // With the pill in place of the chip, nothing in the notification reads differently a minute later.
    if (!FocusOverlay.standsIn) running(app, unsure = false).filter { !it.isPaused }.forEach { runCatching { post(app, it) } }
    planTick(app, from)
  }

  /**
   * Draws the notifications that do not fit the pill again: without their chip while it is there, with it otherwise.
   * Asked at each look at the pill, so what did not work, or what an earlier process left, is put right by the next.
   */
  @Synchronized
  fun matchChips(app: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA) return
    val chip = !FocusOverlay.standsIn
    val now = System.currentTimeMillis()
    val wrong = shownSlots(app).filter { !pillEnded(it, now) && !fitsPill(it) }
    if (wrong.isEmpty()) return
    for (state in wrong) {
      if (drawAgain(chip, known(state) || leftOnPill(app, state.routine)) { posted(app, state.routine) }) runCatching { post(app, state) }
      // Swiped away: how it was drawn no longer counts, or it would seem to have its chip when the pill goes.
      else chipDrawn -= state.routine
    }
    planTick(app, now)
  }

  /** Whether the timer's notification is there; null when Android gives no answer. */
  private fun posted(app: Context, routine: Boolean): Boolean? = runCatching {
    val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.activeNotifications.any { it.id == notificationId(routine) }
  }.getOrNull()

  /** Takes down the focus timer's notification (`routine` false) or the routine run's, never the other one. */
  @Synchronized
  fun dismiss(context: Context, routine: Boolean = false) {
    val app = context.applicationContext
    slotPrefs(app, routine).edit().putBoolean(LiveState.KEY_SHOWN, false).remove(KEY_ON_PILL).apply()
    if (!routine) planPhase(app, null)
    NotificationManagerCompat.from(app).cancel(notificationId(routine))
    if (routine && LiveState.load(prefs(app))?.routine == true) {
      prefs(app).edit().putBoolean(LiveState.KEY_SHOWN, false).apply()
      NotificationManagerCompat.from(app).cancel(NOTIFICATION_ID)
    }
    shownHere -= routine
    returned -= routine
    chipDrawn -= routine
    val other = loadSlot(app, !routine)
    if (other != null && other.routine in shownHere) {
      FocusOverlay.show(app, if (other.routine) other.copy(accentColor = lastAccent(app)) else other)
    } else {
      // One left by an earlier process comes back through `returnPill`, if it really still runs.
      FocusOverlay.hide(app)
    }
    // The other one's minutes were not written now: a change that is due this moment is not skipped.
    planTick(app, System.currentTimeMillis() - 500L)
    FocusOverlay.forgetDismissal(app, routine)
  }

  private fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    // The timer (and a routine run) must stay in the status bar and the list while 집중 · 루틴 중 알림 has Do Not
    // Disturb hide everything else, so the channel asks to pass it. Android grants that only once Dayframe has
    // 방해 금지 접근; asking again updates a channel made before, as long as the owner has not changed it by hand.
    val existing = manager.getNotificationChannel(CHANNEL_ID)
    if (existing != null && existing.canBypassDnd()) return
    // IMPORTANCE_DEFAULT keeps the status-bar icon & live chip visible while staying completely silent.
    val channel = NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_DEFAULT).apply {
      description = "집중이나 뽀모도로 중에 상태바와 알림창에 실시간 타이머를 보여 줘요."
      setSound(null, null)
      enableVibration(false)
      enableLights(false)
      setShowBadge(false)
      setBypassDnd(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    runCatching { manager.createNotificationChannel(channel) }
  }

  fun channelOn(ctx: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return true
    return manager.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  /** Whether anything posted here can be seen: neither all notifications nor this channel alone is turned off. */
  fun canShow(ctx: Context): Boolean = NotificationManagerCompat.from(ctx).areNotificationsEnabled() && channelOn(ctx)

  /** Without the alarm for the next look: whoever calls this plans it once, afterwards. */
  private fun post(ctx: Context, state: LiveState) {
    if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) return
    val now = System.currentTimeMillis()
    val byText = chipNeedsText && !state.isPaused
    val chip = !FocusOverlay.standsIn
    chipDrawn -= state.routine
    NotificationManagerCompat.from(ctx).notify(notificationId(state.routine),
      notification(ctx, state, now, if (byText) minutesText(state, now) else null, withChip = chip))
    chipDrawn[state.routine] = chip
  }

  /** The workout's own notification. `chip`: the text for a chip that cannot count. */
  fun workoutNotification(ctx: Context, state: LiveState, chip: String, leaving: Leaving): Notification =
    notification(ctx, state, System.currentTimeMillis(), if (chipNeedsText) chip else null, leaving)

  fun postWorkout(ctx: Context, state: LiveState, chip: String, leaving: Leaving) {
    runCatching { groupWorkout(ctx, leaving.until) }
    NotificationManagerCompat.from(ctx).notify(WORKOUT_NOTIFICATION_ID, workoutNotification(ctx, state, chip, leaving))
  }

  /**
   * Android 16 pools an app's loose notifications and mutes what joins them, so the alert at the end of the rest would
   * come without its sound. A group with a summary is left alone. The summary itself is never seen: a group of one is
   * drawn as that one. Each set puts off its end with the workout's.
   */
  private fun groupWorkout(ctx: Context, until: Long) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA) return
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (workoutGroupUntil == until && manager.activeNotifications.any { it.id == WORKOUT_GROUP_NOTIFICATION_ID }) return
    ensureChannel(ctx)
    manager.notify(WORKOUT_GROUP_NOTIFICATION_ID, NotificationCompat.Builder(ctx, CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon(ctx))
      .setGroup(WORKOUT_GROUP)
      .setGroupSummary(true)
      .setSilent(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setTimeoutAfter((until - System.currentTimeMillis()).coerceAtLeast(0L) + WORKOUT_GROUP_EXTRA_MS)
      .build())
    workoutGroupUntil = until
  }

  fun cancelWorkout(ctx: Context) {
    val manager = NotificationManagerCompat.from(ctx)
    manager.cancel(WORKOUT_NOTIFICATION_ID)
    manager.cancel(WORKOUT_GROUP_NOTIFICATION_ID)
  }

  /** Whether the workout's notification is there. Unanswered, it is taken to be. */
  fun workoutPosted(ctx: Context): Boolean = runCatching {
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.activeNotifications.any { it.id == WORKOUT_NOTIFICATION_ID }
  }.getOrDefault(true)

  /**
   * How a workout's notification goes: the system takes it away at `at`, and `told` is sent then or when it is swiped.
   * `until`: when the workout itself is given up. `buttons`: their words and what they send.
   */
  class Leaving(val at: Long, val until: Long, val buttons: List<Pair<String, PendingIntent>>, val told: PendingIntent)

  private fun open(ctx: Context, link: String): PendingIntent = PendingIntent.getActivity(
    ctx,
    REQ_OPEN_FOCUS,
    Intent(Intent.ACTION_VIEW, Uri.parse(link)).apply {
      setPackage(ctx.packageName)
      addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    },
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )
  fun openWorkout(ctx: Context) = open(ctx, "dayframe:///workout")

  private fun notification(
    ctx: Context, state: LiveState, now: Long, chip: String?, leaving: Leaving? = null, withChip: Boolean = true,
  ): Notification {
    ensureChannel(ctx)

    val isPaused = state.isPaused
    val accentInt = accentInt(ctx, state)
    val canChip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA
    val liveChip = canChip && withChip

    // One UI hides a Live Update that opens nothing, so this is always an activity.
    val contentPendingIntent = if (state.workout) openWorkout(ctx) else open(ctx, if (state.routine) "dayframe:///" else "dayframe:///focus")

    val builder = NotificationCompat.Builder(ctx, CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon(ctx))
      .setColor(accentInt)
      .setContentTitle(state.title)
      .setContentText(if (isPaused) "${state.pausedText} · ${state.subtitle}" else state.subtitle)
      .setSubText(state.badgeText)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setAutoCancel(false)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(CATEGORY_STOPWATCH)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setContentIntent(contentPendingIntent)

    if (liveChip) {
      // Custom RemoteViews, a colorized background or a group summary would each cost the status chip.
      builder.setRequestPromotedOngoing(true)
      // Text set here wins over the system's own ticking clock, so it is used only where no clock would show:
      // a paused timer, and a Galaxy on Android 16.
      if (isPaused) {
        builder.setShortCriticalText(state.pausedText)
      } else if (chip != null) {
        builder.setShortCriticalText(chip)
      }
      if (isSamsung && samsungAllAppsLive(ctx) != 1) {
        builder.addExtras(Bundle().apply {
          putBoolean(SAMSUNG_AUTOMATION, true)
          putString(SAMSUNG_AUTOMATION_PACKAGE, ctx.packageName)
        })
      }
    } else if (!canChip) {
      applyLegacyLayout(ctx, builder, state, now)
    }

    if (!isPaused) {
      builder
        .setUsesChronometer(true)
        .setChronometerCountDown(state.isCountdown)
        .setWhen(state.targetEpochMs)
        .setShowWhen(true)
      // A countdown that reached zero while the app sleeps would sit there as a stale timer; the system
      // takes it down instead. An awake app replaces it first with the break or the next round. A workout says
      // itself when it is to go (below).
      if (state.isCountdown && !state.workout) builder.setTimeoutAfter((state.targetEpochMs - now).coerceAtLeast(0L) + 2000L)
    } else {
      builder
        .setUsesChronometer(false)
        .setShowWhen(false)
      // The list is sorted by it: drawn again with its chip or without, a paused timer stays in its place.
      if (state.savedAt > 0L) builder.setWhen(state.savedAt)
    }

    // Native notification shade action buttons.
    if (leaving != null) {
      for ((words, intent) in leaving.buttons) builder.addAction(0, words, intent)
      // Where the phone hides what notifications say on its lock screen, no exercise and no number shows either.
      builder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(publicWorkout(ctx, state, contentPendingIntent))
      builder.setContentText(state.subtitle.ifEmpty { state.badgeText }).setSubText(null).setDeleteIntent(leaving.told)
        .setTimeoutAfter((leaving.at - now).coerceAtLeast(1L))
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .setGroup(WORKOUT_GROUP)
    } else if (state.routine) {
      builder.addAction(0, "완료", routinePendingIntent(ctx, ROUTINE_DONE, REQ_ROUTINE_DONE))
      if (isPaused) builder.addAction(0, "이어하기", routinePendingIntent(ctx, ROUTINE_RESUME, REQ_ROUTINE_TOGGLE))
      else builder.addAction(0, "일시정지", routinePendingIntent(ctx, ROUTINE_PAUSE, REQ_ROUTINE_TOGGLE))
      builder.addAction(0, "끝내기", routinePendingIntent(ctx, ROUTINE_STOP, REQ_ROUTINE_STOP))
    } else if (state.isBreak) {
      builder.addAction(0, "휴식 끝내기", actionPendingIntent(ctx, "endRest", REQ_ACTION_END_REST))
    } else if (isPaused) {
      builder.addAction(0, "이어하기", actionPendingIntent(ctx, "resume", REQ_ACTION_TOGGLE))
      builder.addAction(0, "끝내기", actionPendingIntent(ctx, "stop", REQ_ACTION_STOP))
    } else {
      builder.addAction(0, "일시정지", actionPendingIntent(ctx, "pause", REQ_ACTION_TOGGLE))
      if (state.canExtend) {
        builder.addAction(0, "+5분", actionPendingIntent(ctx, "extend5", REQ_ACTION_EXTEND))
      }
      builder.addAction(0, "끝내기", actionPendingIntent(ctx, "stop", REQ_ACTION_STOP))
    }

    var notification = builder.build()
    if (liveChip && Build.VERSION.SDK_INT >= ANDROID_17) {
      // If the metric template is refused for any reason, the plain promoted notification above still goes out.
      notification = runCatching { withTimerMetric(ctx, notification, state, now) }.getOrDefault(notification)
    }
    notification.flags = notification.flags or Notification.FLAG_ONGOING_EVENT or Notification.FLAG_NO_CLEAR
    if (liveChip) {
      lastPromotable = runCatching { notification.hasPromotableCharacteristics() }.getOrNull()
    }
    return notification
  }

  /** The clock and whether it is a rest. No buttons: whoever holds the locked phone could press them. */
  private fun publicWorkout(ctx: Context, state: LiveState, open: PendingIntent): Notification =
    NotificationCompat.Builder(ctx, CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon(ctx)).setColor(accentInt(ctx, state.accentColor)).setContentTitle(state.badgeText)
      .setCategory(CATEGORY_STOPWATCH).setOngoing(true).setSilent(true).setContentIntent(open)
      .setUsesChronometer(true).setChronometerCountDown(state.isCountdown).setWhen(state.targetEpochMs).setShowWhen(true)
      .build()

  /** Android 17's timer template: the system itself counts the critical metric down in the status-bar chip. */
  @RequiresApi(ANDROID_17)
  private fun withTimerMetric(ctx: Context, base: Notification, state: LiveState, now: Long): Notification {
    val format = Notification.Metric.TimeDifference.FORMAT_CHRONOMETER
    val value = when {
      state.isPaused && state.isCountdown ->
        Notification.Metric.TimeDifference.forPausedTimer(pausedDuration(state.pausedText), format)
      state.isPaused ->
        Notification.Metric.TimeDifference.forPausedStopwatch(pausedDuration(state.pausedText), format)
      state.isCountdown ->
        Notification.Metric.TimeDifference.forTimer(Instant.ofEpochMilli(state.targetEpochMs.coerceAtLeast(now)), format)
      else ->
        Notification.Metric.TimeDifference.forStopwatch(Instant.ofEpochMilli(state.targetEpochMs.coerceAtMost(now)), format)
    }
    val label = when {
      state.isCountdown -> "남은 시간"
      !state.workout -> "집중 시간"
      state.isBreak -> "휴식 시간"
      else -> "운동 시간"
    }
    val style = Notification.MetricStyle()
      .addMetric(Notification.Metric(value, label))
      .setCriticalMetric(0)
    return Notification.Builder.recoverBuilder(ctx, base).setStyle(style).build()
  }

  /** "18:42" or "1:02:03" back to a duration. */
  private fun pausedDuration(text: String): Duration {
    val seconds = text.split(':').fold(0L) { total, part -> total * 60 + (part.trim().toLongOrNull() ?: 0L) }
    return Duration.ofSeconds(seconds.coerceAtLeast(0L))
  }

  /** "25분" down to "1분" for a countdown, "0분" upward for a stopwatch. */
  private fun minutesText(state: LiveState, now: Long): String {
    val minutes = if (state.isCountdown) {
      (state.targetEpochMs - now).coerceAtLeast(0L).let { (it + 59_999L) / 60_000L }
    } else {
      (now - state.targetEpochMs).coerceAtLeast(0L) / 60_000L
    }
    return minutesLabel(minutes)
  }

  private fun tickIntent(ctx: Context): PendingIntent = PendingIntent.getBroadcast(
    ctx,
    REQ_TICK,
    Intent(ctx, FocusLiveActionReceiver::class.java).setAction(FocusLiveActionReceiver.ACTION_TICK),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  /**
   * The one alarm of both timers, for whichever needs it first. `from`: before the minutes were written, so a minute
   * that changed meanwhile is not skipped.
   */
  private fun planTick(ctx: Context, from: Long = System.currentTimeMillis()) {
    val alarms = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val standsIn = Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA && FocusOverlay.standsIn
    val at = if (NotificationManagerCompat.from(ctx).areNotificationsEnabled()) {
      val shown = running(ctx, unsure = true)
      val wrong = Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA && shown.any { !fitsPill(it) }
      nextLook(shown, from, standsIn || wrong, chipNeedsText)
    } else {
      null
    }
    if (at != null) setAlarm(alarms, at, tickIntent(ctx)) else runCatching { alarms.cancel(tickIntent(ctx)) }
  }

  fun setAlarm(alarms: AlarmManager, at: Long, intent: PendingIntent) {
    // RTC, not RTC_WAKEUP: with the screen off nobody reads the chip, and the alarm fires as the phone wakes.
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    runCatching {
      if (exact) alarms.setExact(AlarmManager.RTC, at, intent) else alarms.set(AlarmManager.RTC, at, intent)
    }.onFailure {
      runCatching { alarms.set(AlarmManager.RTC, at, intent) }
    }
  }

  private fun applyLegacyLayout(ctx: Context, builder: NotificationCompat.Builder, state: LiveState, now: Long) {
    val isPaused = state.isPaused
    val baseElapsedMs = if (state.isCountdown) {
      val remainingMs = (state.targetEpochMs - now).coerceAtLeast(0L)
      SystemClock.elapsedRealtime() + remainingMs
    } else {
      val elapsedMs = (now - state.targetEpochMs).coerceAtLeast(0L)
      SystemClock.elapsedRealtime() - elapsedMs
    }

    val badgeDrawable = when (state.phase) {
      "break" -> if (state.workout) R.drawable.bg_focus_live_badge_focus else R.drawable.bg_focus_live_badge_break
      "paused" -> R.drawable.bg_focus_live_badge_paused
      else -> R.drawable.bg_focus_live_badge_focus
    }
    val timerColor = ContextCompat.getColor(
      ctx,
      when (state.phase) {
        "break" -> if (state.workout) R.color.dayframe_focus_timer_rest else R.color.dayframe_focus_timer_break
        "paused" -> R.color.dayframe_focus_timer_paused
        else -> R.color.dayframe_focus_timer
      },
    )

    val collapsed = RemoteViews(ctx.packageName, R.layout.notification_focus_live_collapsed)
    val expanded = RemoteViews(ctx.packageName, R.layout.notification_focus_live_expanded)

    bindCommonViews(collapsed, state, badgeDrawable, timerColor, baseElapsedMs, isPaused)
    bindCommonViews(expanded, state, badgeDrawable, timerColor, baseElapsedMs, isPaused)

    expanded.setTextViewText(R.id.focus_subtitle, state.subtitle)
    val maxProgress = state.progressMax.coerceAtLeast(1)
    val clampedProgress = state.progress.coerceIn(0, maxProgress)
    if (state.workout) {
      // Nothing redraws a bar as the rest goes by.
      expanded.setViewVisibility(R.id.focus_progress_focus, View.GONE)
      expanded.setViewVisibility(R.id.focus_progress_break, View.GONE)
    } else if (state.isBreak) {
      expanded.setViewVisibility(R.id.focus_progress_focus, View.GONE)
      expanded.setViewVisibility(R.id.focus_progress_break, View.VISIBLE)
      expanded.setProgressBar(R.id.focus_progress_break, maxProgress, clampedProgress, false)
    } else {
      expanded.setViewVisibility(R.id.focus_progress_break, View.GONE)
      expanded.setViewVisibility(R.id.focus_progress_focus, View.VISIBLE)
      expanded.setProgressBar(R.id.focus_progress_focus, maxProgress, clampedProgress, false)
    }

    builder.setStyle(NotificationCompat.DecoratedCustomViewStyle())
      .setCustomContentView(collapsed)
      .setCustomBigContentView(expanded)
  }

  private fun bindCommonViews(
    views: RemoteViews,
    state: LiveState,
    badgeDrawable: Int,
    timerColor: Int,
    baseElapsedMs: Long,
    isPaused: Boolean,
  ) {
    views.setTextViewText(R.id.focus_badge, state.badgeText)
    views.setInt(R.id.focus_badge, "setBackgroundResource", badgeDrawable)
    views.setTextViewText(R.id.focus_title, state.title)
    if (isPaused) {
      views.setViewVisibility(R.id.focus_chronometer, View.GONE)
      views.setViewVisibility(R.id.focus_paused_time, View.VISIBLE)
      views.setTextViewText(R.id.focus_paused_time, state.pausedText)
      views.setTextColor(R.id.focus_paused_time, timerColor)
    } else {
      views.setViewVisibility(R.id.focus_paused_time, View.GONE)
      views.setViewVisibility(R.id.focus_chronometer, View.VISIBLE)
      views.setTextColor(R.id.focus_chronometer, timerColor)
      views.setChronometer(R.id.focus_chronometer, baseElapsedMs, null, true)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        views.setChronometerCountDown(R.id.focus_chronometer, state.isCountdown)
      }
    }
  }

  private fun actionPendingIntent(ctx: Context, action: String, requestCode: Int): PendingIntent {
    val intent = Intent(ctx, FocusLiveActionReceiver::class.java).apply {
      putExtra(FocusLiveActionReceiver.EXTRA_ACTION, action)
    }
    return PendingIntent.getBroadcast(
      ctx,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  /** A button of a routine run, answered by the engine itself so it works while JavaScript sleeps. */
  private fun routinePendingIntent(ctx: Context, action: String, requestCode: Int): PendingIntent = PendingIntent.getBroadcast(
    ctx,
    requestCode,
    Intent(action).setComponent(ComponentName(ctx.packageName, ROUTINE_RECEIVER)),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  /**
   * The app's accent as JavaScript has it now. Before, only drawing the focus timer saved it, so a routine run's
   * notification kept the accent of the last focus session, an old palette's included; now it follows the theme. A
   * notification on screen is redrawn in the new colour.
   */
  fun setAccent(context: Context, hex: String) {
    val app = context.applicationContext
    val prefs = prefs(app)
    if (hex.isBlank() || prefs.getString("accentColor", null) == hex) return
    prefs.edit().putString("accentColor", hex).apply()
    runCatching { redraw(app) }
    runCatching { WorkoutLive.recolor(app) }
  }

  /** The last accent colour JavaScript used, so a routine's notification matches the app's theme ("" before any). */
  fun lastAccent(context: Context): String = prefs(context.applicationContext).getString("accentColor", null).orEmpty()

  /** The colour of this timer: the accent, and for a pomodoro's break one that is clearly another. */
  fun accentInt(context: Context, state: LiveState): Int =
    accentInt(context, if (state.isBreak && !state.workout) breakAccent(state.accentColor) else state.accentColor)

  /** The accent JavaScript sent, or the default 블루 of res/values(-night)/colors.xml when there is none. */
  fun accentInt(context: Context, hex: String): Int =
    runCatching { Color.parseColor(hex) }.getOrElse { ContextCompat.getColor(context, R.color.dayframe_focus_accent) }

  fun resolveSmallIcon(ctx: Context): Int {
    val resId = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (resId != 0) resId else ctx.applicationInfo.icon
  }
}
