package com.ggumtak.dayframe.focuslive

/**
 * Whether one of Dayframe's own screens is in front. Counted from the start of the process: a widget, an alarm or a
 * bound service starts it with no screen at all.
 */
internal class ScreenCount {
  private var started = 0
  val visible get() = started > 0
  fun started() { started += 1 }
  fun stopped() { started = (started - 1).coerceAtLeast(0) }
}

/** Whether a new process shows the pill of a session still running: not if the owner dragged it away in that session. */
internal fun pillReturns(session: String, dismissed: String): Boolean = session.isNotEmpty() && session != dismissed
