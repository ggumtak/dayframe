package com.ggumtak.dayframe.focusguard

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FocusGuardModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  @Volatile
  private var observing = false

  override fun definition() = ModuleDefinition {
    Name("DayframeFocusGuard")

    Events(EVENT_ROUTINE)

    OnCreate {
      RoutineEngine.onChange = { if (observing) runCatching { sendEvent(EVENT_ROUTINE, mapOf("at" to System.currentTimeMillis().toDouble())) } }
      // Every start of the app puts Do Not Disturb and hidden notifications right: after a force stop or a deep
      // sleep the alarms that would have ended a quiet stretch are gone, and nothing else may run before this.
      runCatching {
        GuardLog.mark(context, System.currentTimeMillis(), "APP_START sync")
        QuietController.sync(context)
      }
    }
    OnStartObserving(EVENT_ROUTINE) { observing = true }
    OnStopObserving(EVENT_ROUTINE) { observing = false }
    OnDestroy {
      observing = false
      RoutineEngine.onChange = null
    }

    Function("isEnabled") {
      val service = ComponentName(context, FocusGuardService::class.java)
      Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
        .orEmpty().split(':').any { ComponentName.unflattenFromString(it) == service }
    }
    Function("openSettings") {
      appContext.throwingActivity.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
    }
    Function("configure") { apps: List<String>, scopes: List<String> ->
      guardPrefs(context).edit().putStringSet("apps", apps.toSet()).putStringSet("scopes", scopes.toSet()).apply()
    }
    Function("setFocusUntil") { until: Double ->
      // A paused pomodoro blocks for an hour from the pause (`PAUSE_GUARD_MS` in deadline.ts); any deadline is kept
      // for a few hours at most, should the app never say the session ended.
      val capped = minOf(until.toLong(), System.currentTimeMillis() + GuardRules.FOCUS_HOLD_MS)
      guardPrefs(context).edit().putLong("until", capped).apply()
    }
    Function("setRoutine") { group: String ->
      FocusGuardService.showRoutine(group)
    }

    // Routine runs: a chain of routines, each with an app to open, that goes on while JavaScript sleeps.
    Function("listApps") {
      val pm = context.packageManager
      val own = context.packageName
      pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        .mapNotNull { info ->
          val pkg = info.activityInfo?.packageName ?: return@mapNotNull null
          if (pkg == own) null else pkg to info.loadLabel(pm).toString()
        }
        .distinctBy { it.first }
        .sortedBy { it.second.lowercase() }
        .map { mapOf("package" to it.first, "label" to it.second) }
    }
    Function("routineStart") { stepsJson: String, allowed: List<String> ->
      RoutineEngine.start(context, stepsJson, allowed)
    }
    Function("routineAppend") { stepsJson: String ->
      RoutineEngine.appendSteps(context, stepsJson)
    }
    Function("routineAllow") { allowed: List<String> ->
      RoutineEngine.setCommon(context, allowed)
    }
    Function("guardLog") {
      GuardLog.json(context)
    }
    // 집중 · 루틴 중 알림: "hide", "dnd" or "off".
    Function("setQuietMode") { mode: String ->
      QuietController.setMode(context, mode)
    }
    // 휴식 · 일시정지 중에도 숨기기: whether a paused routine run keeps notifications quiet.
    Function("setQuietBreaks") { span: Boolean ->
      QuietController.setSpanPauses(context, span)
    }
    Function("routinePause") {
      RoutineEngine.pause(context)
    }
    Function("routineResume") {
      RoutineEngine.resume(context)
    }
    // The focus stretch in progress ends at this instant (0: none, paused, or on a break).
    Function("setFocusQuietUntil") { until: Double ->
      QuietController.setFocusUntil(context, until.toLong())
    }
    // Keep notifications quiet until today's remaining routines are done (0: off, done, or long break).
    Function("setDayQuietUntil") { until: Double ->
      QuietController.setDayQuietUntil(context, until.toLong())
    }
    // Keep chosen apps blocked until today's remaining routines are done (0: off, done, or long break).
    Function("setDayBlockUntil") { until: Double ->
      val now = System.currentTimeMillis()
      val raw = until.toLong()
      val capped = if (raw <= now) 0L else minOf(raw, now + GuardRules.DAY_LOCK_MAX_MS)
      val prefs = guardPrefs(context)
      if (prefs.getLong("dayBlockUntil", 0L) != capped) {
        prefs.edit().putLong("dayBlockUntil", capped).apply()
        runCatching { GuardLog.mark(context, now, if (capped > 0L) "DAY_BLOCK until $capped" else "DAY_BLOCK none") }
      }
      if (capped == 0L) FocusGuardService.dismissBlock()
    }
    Function("routineDone") {
      RoutineEngine.completeCurrent(context)
    }
    Function("routineStop") {
      RoutineEngine.stop(context)
    }
    Function("routineState") {
      RoutineEngine.stateJson(context)
    }
    Function("routineDrain") {
      RoutineEngine.drainDone(context)
    }
    Function("routinePending") {
      RoutineEngine.pendingDone(context)
    }
    Function("routineAck") { count: Int ->
      RoutineEngine.ackDone(context, count)
    }
    Function("listenerEnabled") {
      NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
    }
    // Dayframe turned Do Not Disturb on and lost the access to turn it off. Asked on every return to the settings,
    // so access given back meanwhile finishes the release first.
    Function("quietStuck") {
      QuietController.sync(context)
      QuietController.stuck(context)
    }
    // How 집중 · 루틴 중 알림 works on this phone now: "mirror" (Do Not Disturb + Dayframe alerts for allowed apps),
    // "hide" (fallback: put away as they arrive), "dnd" or "off".
    Function("quietStatus") {
      QuietController.status(context)
    }
    // Whether Dayframe's alerts for allowed apps may pass Do Not Disturb (needs 방해 금지 접근, Android 9+).
    Function("mirrorReady") {
      MirrorNotices.ready(context)
    }
    // The phone's own Do Not Disturb settings (its per-app exceptions live there).
    Function("openZenSettings") {
      val activity = appContext.throwingActivity
      val attempts = listOf(
        Intent(Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS),
        Intent("android.settings.ZEN_MODE_SETTINGS"),
        Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS),
      )
      attempts.firstOrNull { intent -> runCatching { activity.startActivity(intent) }.isSuccess } != null
    }
    // Allowed is not bound: when the listener is allowed but Android has not connected it, it is asked to.
    Function("listenerConnected") {
      val connected = RoutineNotificationListener.connected()
      if (!connected && NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)) {
        RoutineNotificationListener.rebindIfNeeded(context, System.currentTimeMillis())
      }
      connected
    }
    Function("openListenerSettings") {
      val activity = appContext.throwingActivity
      val own = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).putExtra(
        Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
        ComponentName(activity, RoutineNotificationListener::class.java).flattenToString(),
      )
      if (runCatching { activity.startActivity(own) }.isFailure) {
        activity.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
      }
    }
  }

  companion object {
    private const val EVENT_ROUTINE = "onRoutineChange"
  }
}
