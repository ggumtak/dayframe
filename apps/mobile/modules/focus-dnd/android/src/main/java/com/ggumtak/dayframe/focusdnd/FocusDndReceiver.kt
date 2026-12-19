package com.ggumtak.dayframe.focusdnd

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Ends the silence when the session's alarm fires, and puts things right after a restart or an app update. */
class FocusDndReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    runCatching { FocusDnd.sync(context) }
  }

  companion object {
    const val ACTION_END = "com.ggumtak.dayframe.focusdnd.END"
  }
}
