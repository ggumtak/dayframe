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

    /** The connected service, which may open an app while Dayframe is not in front. */
    @Volatile internal var instance: FocusGuardService? = null

    /** A routine run began, moved on or ended: listen to every app during one, to the chosen few otherwise. */
    internal fun refresh() {
      instance?.updateFilter()
    }
  }

  private val prefs by lazy { guardPrefs(this) }
  private fun selected() = prefs.getStringSet("apps", emptySet()).orEmpty()

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
    prefs.registerOnSharedPreferenceChangeListener(this)
    updateFilter()
  }

  private fun updateFilter() {
    val info = serviceInfo ?: return
    // During a routine run every app but the allowed ones is closed, so every window change is needed.
    // Otherwise an empty packageNames would also mean every package; our own is the idle filter.
    info.packageNames = if (RoutineEngine.isActive(this)) null else selected().ifEmpty { setOf(packageName) }.toTypedArray()
    serviceInfo = info
  }

  override fun onSharedPreferenceChanged(shared: SharedPreferences, key: String?) {
    if (key == "apps") updateFilter()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
    val pkg = event.packageName?.toString() ?: return
    if (RoutineEngine.isActive(this)) {
      if (RoutineEngine.blocks(this, pkg)) performGlobalAction(GLOBAL_ACTION_HOME)
      return
    }
    if (pkg !in selected()) return
    val scopes = prefs.getStringSet("scopes", emptySet()).orEmpty()
    val focusing = "pomodoro" in scopes && System.currentTimeMillis() < prefs.getLong("until", 0L)
    if (focusing || routine in scopes) performGlobalAction(GLOBAL_ACTION_HOME)
  }

  override fun onInterrupt() {}

  override fun onUnbind(intent: android.content.Intent?): Boolean {
    if (instance === this) instance = null
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    prefs.unregisterOnSharedPreferenceChangeListener(this)
    super.onDestroy()
  }
}
