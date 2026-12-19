package com.ggumtak.dayframe.focusguard

import android.app.Activity
import android.content.Context
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** A native resume acknowledges a boot launch before the JS bundle or account data has loaded. */
class PlanningPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context) =
    listOf<ReactActivityLifecycleListener>(object : ReactActivityLifecycleListener {
      override fun onResume(activity: Activity) {
        PlanningController.opening = PlanningOpening(System.currentTimeMillis())
        BootLauncher.resumed()
        PlanningReceiver.dispatch(null, activity, null)
      }
      override fun onPause(activity: Activity) {
        PlanningController.opening = null
        BootLauncher.paused()
      }
    })
}
