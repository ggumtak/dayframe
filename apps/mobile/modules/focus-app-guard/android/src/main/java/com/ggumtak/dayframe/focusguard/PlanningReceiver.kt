package com.ggumtak.dayframe.focusguard

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

class PlanningReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent != null) dispatch(this, context, intent)
  }

  companion object {
    // Serial, idle threads expire. Boot's bounded launch acknowledgement never holds the state lock.
    private val worker by lazy {
      ScheduledThreadPoolExecutor(1).apply {
        setKeepAliveTime(10, TimeUnit.SECONDS)
        allowCoreThreadTimeOut(true)
      }
    }

    internal fun dispatch(receiver: BroadcastReceiver?, context: Context, intent: Intent?) {
      runCatching {
        val app = context.applicationContext
        if (!PlanningStore.exists(app)) return
        val pending = receiver?.goAsync()
        try {
          worker.execute {
            try {
              runCatching { PlanningController.event(app, intent)?.let { BootLauncher.dispatch(app, it) } }
                .onFailure { runCatching { GuardLog.mark(app, System.currentTimeMillis(), "PLANNING_EVENT_FAILED") } }
            } finally {
              runCatching { pending?.finish() }
            }
          }
        } catch (error: Throwable) {
          pending?.finish()
        }
      }
    }
  }
}
