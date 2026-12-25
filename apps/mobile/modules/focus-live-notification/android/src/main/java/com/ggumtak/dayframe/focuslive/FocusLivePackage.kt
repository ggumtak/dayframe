package com.ggumtak.dayframe.focuslive

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/** Watches Dayframe's screens from the first moment of the process, before any of them and with or without JavaScript. */
class FocusLivePackage : Package {
  override fun createApplicationLifecycleListeners(context: Context) =
    listOf<ApplicationLifecycleListener>(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        runCatching { FocusOverlay.watch(application) }
      }
    })
}
