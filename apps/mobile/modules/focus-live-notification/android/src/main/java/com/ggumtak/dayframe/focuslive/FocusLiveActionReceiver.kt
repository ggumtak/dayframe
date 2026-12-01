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
    if (intent?.action == ACTION_TICK) {
      runCatching { FocusLiveRenderer.redraw(context) }
      return
    }
    val action = intent?.getStringExtra(EXTRA_ACTION) ?: return
    val delivered = FocusLiveNotificationModule.dispatchAction(action)
    if (!delivered) {
      // App JS context was cold/killed; open the Focus tab cleanly so the user can see and control the timer.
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
  }
}
