package com.ggumtak.dayframe.apkinstaller

import android.content.Context

/**
 * Native screens of the app that hold typed text only in Android's saved state, which an update throws away. It is
 * kept on disk because that state outlives the process. For other modules: call [opened] in onCreate and [closed]
 * with its result once the screen is finished.
 */
object OpenScreens {
  fun opened(context: Context, name: String): Long {
    val since = System.currentTimeMillis()
    prefs(context).edit().putLong(name, since).commit()
    IdleInstall.disarm(context.applicationContext)
    return since
  }

  /** Android may destroy the old screen only after a new one of the same name has opened, which then stays noted. */
  fun closed(context: Context, name: String, since: Long) {
    val prefs = prefs(context)
    if (prefs.getLong(name, 0L) == since) prefs.edit().remove(name).commit()
  }

  fun any(context: Context, now: Long): Boolean =
    prefs(context).all.values.any { it is Long && UpdateRules.stillOpen(it, now) }

  private fun prefs(context: Context) = context.getSharedPreferences("dayframe-open-screens", Context.MODE_PRIVATE)
}
