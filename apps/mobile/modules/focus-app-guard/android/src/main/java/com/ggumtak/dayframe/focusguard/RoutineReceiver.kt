package com.ggumtak.dayframe.focusguard

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The routine timer's alarm, the "완료" and "종료" buttons of its notification, and a restart of the phone. */
class RoutineReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    runCatching {
      when (intent?.action) {
        RoutineEngine.ACTION_STEP_END ->
          RoutineEngine.onStepEnd(context, intent.getIntExtra("index", -1), intent.getLongExtra("endsAt", 0L))
        RoutineEngine.ACTION_DONE -> RoutineEngine.completeCurrent(context)
        RoutineEngine.ACTION_STOP -> RoutineEngine.stop(context)
        Intent.ACTION_BOOT_COMPLETED -> RoutineEngine.onBoot(context)
      }
    }
  }
}
