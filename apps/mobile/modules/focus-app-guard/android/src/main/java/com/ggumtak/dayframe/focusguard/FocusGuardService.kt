package com.ggumtak.dayframe.focusguard

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.SharedPreferences
import android.view.accessibility.AccessibilityEvent

internal fun guardPrefs(context: Context): SharedPreferences =
  context.getSharedPreferences("focus-app-guard", Context.MODE_PRIVATE)

class FocusGuardService : AccessibilityService(), SharedPreferences.OnSharedPreferenceChangeListener {
  companion object {
    // Routine progress belongs to the open runner and is discarded if its process ends.
    @Volatile internal var routine = ""
  }

  private val prefs by lazy { guardPrefs(this) }
  private fun selected() = prefs.getStringSet("apps", emptySet()).orEmpty()

  override fun onServiceConnected() {
    super.onServiceConnected()
    prefs.registerOnSharedPreferenceChangeListener(this)
    updateFilter()
  }

  private fun updateFilter() {
    val info = serviceInfo ?: return
    // An empty packageNames means every package on Android. Use our own as the idle filter.
    info.packageNames = selected().ifEmpty { setOf(packageName) }.toTypedArray()
    serviceInfo = info
  }

  override fun onSharedPreferenceChanged(shared: SharedPreferences, key: String?) {
    if (key == "apps") updateFilter()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
    if (event.packageName?.toString() !in selected()) return
    val scopes = prefs.getStringSet("scopes", emptySet()).orEmpty()
    val focusing = "pomodoro" in scopes && System.currentTimeMillis() < prefs.getLong("until", 0L)
    if (focusing || routine in scopes) performGlobalAction(GLOBAL_ACTION_HOME)
  }

  override fun onInterrupt() {}
  override fun onDestroy() {
    prefs.unregisterOnSharedPreferenceChangeListener(this)
    super.onDestroy()
  }
}
