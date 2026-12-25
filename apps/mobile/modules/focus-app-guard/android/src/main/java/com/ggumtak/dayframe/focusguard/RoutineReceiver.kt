package com.ggumtak.dayframe.focusguard

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * The routine timer's alarm, the "완료", "일시정지" / "다시 시작" and "종료" buttons of its notification, the alarm that
 * ends a pause left too long, the alarm that lets go of a run left behind, a restart of the phone and an app update.
 */
class RoutineReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    runCatching {
      when (intent?.action) {
        RoutineEngine.ACTION_STEP_END ->
          RoutineEngine.onStepEnd(context, intent.getIntExtra("index", -1), intent.getLongExtra("endsAt", 0L))
        RoutineEngine.ACTION_DONE -> RoutineEngine.completeCurrent(context)
        RoutineEngine.ACTION_STOP -> RoutineEngine.stop(context)
        RoutineEngine.ACTION_PAUSE -> RoutineEngine.pause(context)
        RoutineEngine.ACTION_RESUME -> RoutineEngine.resume(context)
        RoutineEngine.ACTION_PAUSE_EXPIRED -> RoutineEngine.onPauseExpired(context, intent.getLongExtra("pausedAt", -1L))
        // The phone stays awake until the hidden notifications are back in the list.
        RoutineEngine.ACTION_DISARM -> {
          val pending = goAsync()
          try {
            RoutineEngine.syncQuiet(context)
            FocusGuardService.dismissBlock()
          } finally {
            QuietController.whenPutBack { pending?.finish() }
          }
        }
        Intent.ACTION_MY_PACKAGE_REPLACED -> {
          RoutineEngine.syncQuiet(context)
          FocusGuardService.dismissBlock()
        }
        Intent.ACTION_BOOT_COMPLETED -> RoutineEngine.onBoot(context)
      }
    }
    if (intent?.action == Intent.ACTION_BOOT_COMPLETED || intent?.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
      PlanningReceiver.dispatch(this, context, intent)
    }
  }
}
