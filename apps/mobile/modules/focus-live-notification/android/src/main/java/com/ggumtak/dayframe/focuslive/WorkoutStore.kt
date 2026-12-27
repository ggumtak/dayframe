package com.ggumtak.dayframe.focuslive

import android.content.SharedPreferences

/** What is there under a name, or nothing, also where something of another kind is: it must never stop a sign-out. */
internal fun SharedPreferences.text(key: String): String? = runCatching { getString(key, null) }.getOrNull()
internal fun SharedPreferences.number(key: String): Long = runCatching { getLong(key, 0L) }.getOrDefault(0L)
internal fun SharedPreferences.flag(key: String): Boolean = runCatching { getBoolean(key, false) }.getOrDefault(false)

/** True once it is on the disk. If it cannot be, nothing is changed: what is shown must not outlive the process alone. */
internal fun SharedPreferences.write(change: SharedPreferences.Editor.() -> Unit): Boolean {
  val before = all.toMap()
  if (edit().apply(change).commit()) return true
  // A failed commit still holds for this process.
  val back = edit().clear()
  for ((key, value) in before) when (value) {
    is String -> back.putString(key, value)
    is Long -> back.putLong(key, value)
    is Boolean -> back.putBoolean(key, value)
    is Int -> back.putInt(key, value)
  }
  back.apply()
  return false
}
