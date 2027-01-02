package com.ggumtak.dayframe.focuslive

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * Receives notification shade quick-action taps (pause, resume, +5m, stop, skip break) and dispatches to JS,
 * and the minute alarm that redraws the status-bar text on phones whose chip cannot count by itself.
 */
class FocusLiveActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action == ACTION_CHIME) {
      // Keeps the process alive while the half-second chime plays.
      val pending = goAsync()
      runCatching { FocusChime.onAlarm(context) }
      android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ pending.finish() }, 1200)
      return
    }
    if (intent?.action == ACTION_TICK) {
      FocusOverlay.lookAgain(context)
      return
    }
    if (intent?.action == ACTION_PHASE) {
      runCatching { FocusLiveRenderer.advance(context) }
      return
    }
    if (intent?.action == ACTION_WORKOUT_TICK) {
      WorkoutLive.redraw(context, goAsync()::finish)
      return
    }
    if (intent?.action == ACTION_WORKOUT_REST) {
      WorkoutLive.restEnded(context, goAsync()::finish)
      return
    }
    // Android forgets alarms with a restart of the phone, and some phones with an update of the app.
    if (intent?.action == Intent.ACTION_BOOT_COMPLETED || intent?.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
      if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) runCatching { FocusLiveRenderer.advance(context) }
      WorkoutLive.restarted(context, goAsync()::finish)
      return
    }
    val press = intent?.action?.removePrefix(ACTION_WORKOUT_PRESS)?.let { word -> PressKind.entries.find { it.word == word } }
    if (press != null) {
      WorkoutLive.press(context, press, intent, goAsync()::finish)
      return
    }
    if (intent?.action == ACTION_WORKOUT_LEFT) {
      WorkoutLive.left(context, intent, goAsync()::finish)
      return
    }
    if (intent?.action == ACTION_BREAK_BANNER) {
      runCatching {
        FocusBreakBanner.show(
          context = context,
          title = intent.getStringExtra("title").orEmpty(),
          badge = intent.getStringExtra("badge").orEmpty(),
          subtitle = intent.getStringExtra("subtitle").orEmpty(),
          isStart = intent.getBooleanExtra("isStart", true),
          postNotification = true,
          onlyWhenBackground = true,
        )
      }
      return
    }
    if (intent?.action == ACTION_BREAK_BANNER_ALARM) {
      runCatching { FocusBreakBanner.onAlarm(context) }
      return
    }
    // A routine run is drawn for its engine (focus-app-guard), which reaches this module only by broadcast.
    if (intent?.action == ACTION_ROUTINE_SHOW) {
      runCatching {
        val timed = intent.getBooleanExtra("timed", false)
        val paused = intent.getBooleanExtra("paused", false)
        val isBreak = intent.getBooleanExtra("isBreak", false)
        FocusLiveRenderer.show(context, LiveState(
          phase = if (paused) "paused" else if (isBreak) "break" else "focus", isCountdown = timed,
          targetEpochMs = intent.getLongExtra("target", System.currentTimeMillis()),
          pausedText = if (paused) intent.getStringExtra("pausedText").orEmpty() else "",
          title = intent.getStringExtra("title").orEmpty(), badgeText = intent.getStringExtra("badge").orEmpty(),
          subtitle = intent.getStringExtra("subtitle").orEmpty(), progress = 0, progressMax = 1000, canExtend = false,
          accentColor = FocusLiveRenderer.lastAccent(context), routine = true,
        ))
      }
      return
    }
    if (intent?.action == ACTION_ROUTINE_DISMISS) {
      runCatching { FocusLiveRenderer.dismiss(context, routine = true) }
      return
    }
    val action = intent?.getStringExtra(EXTRA_ACTION) ?: return
    if (!FocusLiveRenderer.answer(context, action)) {
      // No screen of the app is there to answer (closed or swiped away): it opens and answers the kept tap.
      val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse("dayframe:///focus")).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      runCatching { context.startActivity(openIntent) }
    }
  }

  companion object {
    const val EXTRA_ACTION = "dayframe_focus_live_action"
    const val ACTION_TICK = "com.ggumtak.dayframe.focuslive.TICK"
    /** The focus round or break shown is over. */
    const val ACTION_PHASE = "com.ggumtak.dayframe.focuslive.PHASE"
    const val ACTION_WORKOUT_TICK = "com.ggumtak.dayframe.focuslive.WORKOUT_TICK"
    /** Followed by the word of its PressKind. */
    const val ACTION_WORKOUT_PRESS = "com.ggumtak.dayframe.focuslive.WORKOUT_PRESS_"
    const val ACTION_WORKOUT_LEFT = "com.ggumtak.dayframe.focuslive.WORKOUT_LEFT"
    const val ACTION_WORKOUT_REST = "com.ggumtak.dayframe.focuslive.WORKOUT_REST"
    const val ACTION_CHIME = "com.ggumtak.dayframe.focuslive.CHIME"
    const val ACTION_ROUTINE_SHOW = "com.ggumtak.dayframe.focuslive.ROUTINE_SHOW"
    const val ACTION_ROUTINE_DISMISS = "com.ggumtak.dayframe.focuslive.ROUTINE_DISMISS"
    const val ACTION_BREAK_BANNER = "com.ggumtak.dayframe.focuslive.BREAK_BANNER"
    const val ACTION_BREAK_BANNER_ALARM = "com.ggumtak.dayframe.focuslive.BREAK_BANNER_ALARM"
  }
}
