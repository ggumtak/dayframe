package com.ggumtak.dayframe.focuslive

/** A button and when it was tapped: the app answers seconds later, but pauses or ends the timer as of the tap. */
internal data class Tap(val action: String, val at: Long)

/**
 * The last button tapped (notification or pill) while no screen was there to answer it. The app opens and asks for it
 * with the session it finds. It is handed out once, for that session only, and only shortly after the tap: a timer must
 * not pause or end minutes later because the app happened to be opened then. `write` throws when it could not save.
 */
internal class PendingAction(private val read: () -> String?, private val write: (String?) -> Unit) {
  companion object {
    /** Long enough for a cold start of the app, unlocking the phone included. */
    const val FRESH_MS = 60_000L
  }

  fun save(action: String, session: String, now: Long) = write(if (session.isEmpty()) null else "$now|$session|$action")

  /** The tap waiting for `session`, or null. Taken off the disk first, so it can never be applied twice. */
  fun take(session: String, now: Long): Tap? {
    val parts = read()?.split('|', limit = 3)?.takeIf { it.size == 3 } ?: return null
    val at = parts[0].toLongOrNull() ?: 0L
    val fresh = now - at in 0 until FRESH_MS
    // Another session may still be on the screen while the app loads: its own may follow.
    if (fresh && parts[1] != session) return null
    write(null)
    return if (fresh) Tap(parts[2], at) else null
  }
}
