package com.ggumtak.dayframe.focuslive

import android.app.Application
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.lang.ref.WeakReference

class FocusLivePayload : Record {
  @Field var phase: String = "focus"
  @Field var isCountdown: Boolean = true
  @Field var targetEpochMs: Double = 0.0
  @Field var pausedText: String = "00:00"
  @Field var title: String = ""
  @Field var badgeText: String = "뽀모도로"
  @Field var subtitle: String = ""
  @Field var progress: Int = 0
  @Field var progressMax: Int = 1000
  @Field var canExtend: Boolean = false
  /** The theme's accent; empty falls back to the default 블루 in res/values/colors.xml. */
  @Field var accentColor: String = ""
  /** The session or break shown, so a tap answered later reaches no other one. Empty before app code sent it. */
  @Field var session: String = ""
  /** What follows by itself (FocusSteps). Empty before app code sent it. */
  @Field var next: String = ""

  internal fun toState() = LiveState(
    phase = phase, isCountdown = isCountdown, targetEpochMs = targetEpochMs.toLong(), pausedText = pausedText,
    title = title, badgeText = badgeText, subtitle = subtitle, progress = progress, progressMax = progressMax,
    canExtend = canExtend, accentColor = accentColor, session = session,
    next = parseNext(next),
  )
}

class WorkoutLivePayload : Record {
  @Field var session: String = ""
  @Field var title: String = ""
  @Field var startedAt: Double = 0.0
  @Field var restStart: Double = 0.0
  @Field var restEnd: Double = 0.0
  @Field var until: Double = 0.0
  /** The open sets (WorkoutSteps). Empty before app code sent them. */
  @Field var steps: String = ""
  @Field var alertTitle: String = ""
  @Field var alertBody: String = ""

  internal fun toWorkout() = Workout(session, title, startedAt.toLong(), restStart.toLong(), restEnd.toLong(), until.toLong(), parseSteps(steps))
}

/**
 * The JavaScript side of the live focus timer: shows and dismisses it (FocusLiveRenderer draws it), passes on the
 * notification's button taps, and reports why the timer does or does not reach the status bar on this phone.
 */
class FocusLiveNotificationModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  @Volatile
  private var observing = false

  override fun definition() = ModuleDefinition {
    Name("DayframeFocusLiveNotification")

    Events(EVENT_ACTION, EVENT_PRESS)

    OnCreate {
      activeInstance = WeakReference(this@FocusLiveNotificationModule)
      // Normally done by FocusLivePackage as the process started. Else a screen is taken to be in front already.
      runCatching {
        (appContext.reactContext?.applicationContext as? Application)?.let { FocusOverlay.watch(it, inFront = true) }
      }
    }

    OnStartObserving(EVENT_ACTION) {
      observing = true
      activeInstance = WeakReference(this@FocusLiveNotificationModule)
      runCatching { FocusLiveRenderer.appTakesOver(context) }
    }

    OnStopObserving(EVENT_ACTION) {
      observing = false
    }

    OnDestroy {
      observing = false
      if (activeInstance?.get() === this@FocusLiveNotificationModule) {
        activeInstance = null
      }
    }

    Function("isAvailable") {
      true
    }

    Function("show") { payload: FocusLivePayload ->
      runCatching { FocusLiveRenderer.show(context, payload.toState()) }
    }

    // When this round or break, one of `next`, took its place on the phone while JavaScript slept; 0 if it did not.
    Function("followed") { session: String ->
      runCatching { FocusLiveRenderer.followed(context, session).toDouble() }.getOrDefault(0.0)
    }

    Function("dismiss") {
      runCatching { FocusLiveRenderer.dismiss(context, routine = false) }
    }

    // The running workout, in its own notification (WorkoutLive). False when the phone does not allow it now.
    Function("showWorkout") { payload: WorkoutLivePayload ->
      runCatching { WorkoutLive.show(context, payload.toWorkout(), payload.steps, payload.alertTitle, payload.alertBody) }.getOrDefault(false)
    }

    // The buttons pressed on it that JavaScript has not saved yet, and its word that it has.
    Function("workoutPresses") {
      WorkoutLive.presses(context).map {
        mapOf("n" to it.n.toDouble(), "kind" to it.kind.word, "session" to it.session, "key" to it.key,
          "print" to it.print, "at" to it.at.toDouble())
      }
    }

    Function("workoutPressesDone") { ns: List<Double> ->
      WorkoutLive.answered(context, ns.map { it.toLong() }.toSet())
    }

    Function("dismissWorkout") {
      runCatching { WorkoutLive.dismiss(context) }
    }

    // The button tapped for this session or break while no screen was there to answer it (null: none). Once only.
    Function("takeAction") { session: String ->
      runCatching { FocusLiveRenderer.takeAction(context, session) }.getOrNull()
        ?.let { mapOf("action" to it.action, "at" to it.at.toDouble()) }
    }

    // The app's accent as it is now, so a routine run's notification (drawn without JavaScript) matches it.
    Function("setAccent") { hex: String ->
      runCatching { FocusLiveRenderer.setAccent(context, hex) }
    }

    // Why the status-bar timer does or does not show on this phone; read by 설정 > 정보 and the copied error log.
    Function("chipStatus") {
      chipStatus()
    }

    Function("openChipSettings") {
      openChipSettings()
    }

    // The soft chime at the end of a focus round or a break (FocusChime).
    Function("setChimes") { json: String ->
      runCatching { FocusChime.set(context, json) }
    }
    Function("earphonesConnected") {
      FocusChime.earphonesConnected(context)
    }
    Function("previewChime") { rising: Boolean ->
      FocusChime.play(context, rising)
    }

    // Scheduled and immediate break start/end heads-up alerts + floating popups over other apps (FocusBreakBanner).
    Function("setBreakBanners") { json: String ->
      runCatching { FocusBreakBanner.setScheduled(context, json) }
    }
    Function("showBreakBanner") { title: String, badge: String, subtitle: String, isStart: Boolean ->
      runCatching {
        FocusBreakBanner.show(
          context = context,
          title = title,
          badge = badge,
          subtitle = subtitle,
          isStart = isStart,
          postNotification = true,
          onlyWhenBackground = true,
        )
      }
    }

    // The timer pill over other apps (FocusOverlay).
    Function("overlayAllowed") {
      FocusOverlay.allowed(context)
    }
    Function("setOverlayEnabled") { enabled: Boolean ->
      FocusOverlay.setEnabled(context, enabled)
    }
    Function("openOverlaySettings") {
      val activity = appContext.throwingActivity
      val own = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + activity.packageName))
      if (runCatching { activity.startActivity(own) }.isFailure) {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
      }
    }
  }

  private fun emitAction(action: String, session: String): Boolean {
    if (!observing) return false
    return runCatching {
      sendEvent(EVENT_ACTION, mapOf("action" to action, "session" to session))
      true
    }.getOrDefault(false)
  }

  private fun emitPress() {
    runCatching { sendEvent(EVENT_PRESS, emptyMap<String, Any>()) }
  }

  private fun chipStatus(): Map<String, Any?> {
    val ctx = context
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    return mapOf(
      "sdk" to Build.VERSION.SDK_INT,
      "maker" to Build.MANUFACTURER,
      "oneUi" to oneUiVersion(),
      "supported" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA),
      "notificationsOn" to NotificationManagerCompat.from(ctx).areNotificationsEnabled(),
      "channelOn" to FocusLiveRenderer.channelOn(ctx),
      // The per-app "실시간 알림" switch of Android 16. One UI answers "no" even while it shows the chip.
      "liveAllowed" to liveAllowed(manager),
      // Whether the last timer notification met the system's rules for a status-bar chip; null before any timer ran.
      "promotable" to FocusLiveRenderer.lastPromotable,
      "samsungAllApps" to FocusLiveRenderer.samsungAllAppsLive(ctx),
    )
  }

  private fun liveAllowed(manager: NotificationManager?): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA) return false
    return runCatching { manager?.canPostPromotedNotifications() == true }.getOrDefault(false)
  }

  private fun openChipSettings() {
    val ctx = context
    val intents = buildList {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
        add(Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName))
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        add(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName))
      }
      add(Intent(Settings.ACTION_SETTINGS))
    }
    val activity = appContext.throwingActivity
    for (intent in intents) {
      if (runCatching { activity.startActivity(intent) }.isSuccess) return
    }
  }

  /** "8.5" on a Galaxy, null elsewhere. Samsung keeps it as 90000 + major * 10000 + minor * 100. */
  private fun oneUiVersion(): String? = runCatching {
    val value = Build.VERSION::class.java.getDeclaredField("SEM_PLATFORM_INT").getInt(null) - 90000
    if (value < 0) null else "${value / 10000}.${(value % 10000) / 100}"
  }.getOrNull()

  companion object {
    private const val EVENT_ACTION = "onFocusLiveAction"
    private const val EVENT_PRESS = "onWorkoutPress"

    @Volatile
    private var activeInstance: WeakReference<FocusLiveNotificationModule>? = null

    fun dispatchAction(action: String, session: String): Boolean {
      return activeInstance?.get()?.emitAction(action, session) ?: false
    }

    /** Nobody there: the app asks for it as it starts. */
    fun dispatchPress() {
      activeInstance?.get()?.emitPress()
    }
  }
}
