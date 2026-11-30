package com.ggumtak.dayframe.focusguard

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FocusGuardModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("DayframeFocusGuard")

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
      guardPrefs(context).edit().putLong("until", until.toLong()).apply()
    }
    Function("setRoutine") { group: String ->
      FocusGuardService.routine = group
    }
  }
}
