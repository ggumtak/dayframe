package com.ggumtak.dayframe.focusdnd

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FocusDndModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("DayframeFocusDnd")

    // A session that ended while the app was gone and whose alarm was lost (force stop) is cleaned up here.
    OnCreate {
      runCatching { appContext.reactContext?.let { FocusDnd.sync(it) } }
    }

    Function("hasAccess") {
      FocusDnd.hasAccess(context)
    }
    Function("openAccessSettings") {
      val activity = appContext.throwingActivity
      // Dayframe's own switch where the phone has that page (not a public constant), else the list of all apps.
      val own = Intent("android.settings.NOTIFICATION_POLICY_ACCESS_DETAIL_SETTINGS", Uri.parse("package:" + activity.packageName))
      if (runCatching { activity.startActivity(own) }.isFailure) {
        activity.startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
      }
    }
    Function("isQuiet") {
      FocusDnd.isQuiet(context)
    }
    Function("setUntil") { until: Double ->
      FocusDnd.setUntil(context, until.toLong())
    }
  }
}
