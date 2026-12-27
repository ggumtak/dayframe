package com.ggumtak.dayframe.focuslive

import android.content.SharedPreferences
import org.junit.Assert.*
import org.junit.Test

class WorkoutStoreTest {
  /** As Android's: a commit that fails still holds in this process. */
  private class Prefs(val memory: MutableMap<String, Any?> = mutableMapOf()) : SharedPreferences {
    var broken = false
    val disk = memory.toMutableMap()
    override fun getAll() = memory
    override fun getString(key: String?, or: String?) = (memory[key] ?: or) as String?
    override fun getStringSet(key: String?, or: MutableSet<String>?) = or
    override fun getInt(key: String?, or: Int) = (memory[key] ?: or) as Int
    override fun getLong(key: String?, or: Long) = (memory[key] ?: or) as Long
    override fun getFloat(key: String?, or: Float) = or
    override fun getBoolean(key: String?, or: Boolean) = (memory[key] ?: or) as Boolean
    override fun contains(key: String?) = key in memory
    override fun registerOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(l: SharedPreferences.OnSharedPreferenceChangeListener?) = Unit
    override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
      var clears = false
      val changes = mutableMapOf<String, Any?>()
      fun put(key: String?, value: Any?) = apply { changes[key!!] = value }
      override fun putString(key: String?, value: String?) = put(key, value)
      override fun putStringSet(key: String?, value: MutableSet<String>?) = put(key, value)
      override fun putInt(key: String?, value: Int) = put(key, value)
      override fun putLong(key: String?, value: Long) = put(key, value)
      override fun putFloat(key: String?, value: Float) = put(key, value)
      override fun putBoolean(key: String?, value: Boolean) = put(key, value)
      override fun remove(key: String?) = put(key, null)
      override fun clear() = apply { clears = true }
      override fun apply() { commit() }
      override fun commit(): Boolean {
        if (clears) memory.clear()
        for ((key, value) in changes) if (value == null) memory.remove(key) else memory[key] = value
        if (broken) return false
        disk.clear()
        disk += memory
        return true
      }
    }
  }

  @Test fun whatIsNotOnTheDiskIsNotTrueEither() {
    val prefs = Prefs(mutableMapOf("steps" to "old", "pressed" to 4L, "shown" to true, "count" to 1))
    val before = prefs.memory.toMap()
    prefs.broken = true
    assertFalse(prefs.write { putString("steps", "new").putLong("pressed", 5L).remove("shown").putString("more", "x") })
    assertEquals(before, prefs.memory)
    prefs.broken = false
    assertTrue(prefs.write { putString("steps", "new") })
    assertEquals("new", prefs.disk["steps"])
    assertEquals(4L, prefs.disk["pressed"])
  }

  @Test fun somethingOfAnotherKindIsReadAsNothing() {
    val prefs = Prefs(mutableMapOf("steps" to 5L, "restEnd" to "soon", "shown" to "yes"))
    assertNull(prefs.text("steps"))
    assertEquals(0L, prefs.number("restEnd"))
    assertFalse(prefs.flag("shown"))
    assertEquals(5L, prefs.number("steps"))
  }
}
