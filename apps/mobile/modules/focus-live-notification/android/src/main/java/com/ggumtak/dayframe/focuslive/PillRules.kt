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

/** What a pill dragged away stays away for: the session or break as the app names it, or this step of a routine run. */
internal fun pillKey(state: LiveState): String =
  if (!state.routine && state.session.isNotEmpty()) state.session else "${state.routine}:${state.title}:${state.isBreak}"

/** A countdown past its end: the app (asleep) has not said yet what comes next. */
internal fun pillEnded(state: LiveState, now: Long): Boolean =
  state.isCountdown && !state.isPaused && state.targetEpochMs <= now

/**
 * The timer a new process shows again, out of what the last one saved: the one drawn last, if it still runs and its
 * notification (`posted`) is still in the list. Without that one, the timer ended or the phone restarted meanwhile.
 */
internal fun pillToReturn(saved: List<LiveState>, now: Long, posted: (LiveState) -> Boolean): LiveState? =
  saved.filter { !pillEnded(it, now) }.sortedByDescending { it.savedAt }.firstOrNull(posted)

/**
 * The whole length of a countdown in ms, for the ring. Its progress was true when it was saved, which may be long ago
 * by the time it is drawn. A clock set back since then leaves only the time left to go by.
 */
internal fun countdownTotal(state: LiveState, now: Long): Long {
  val remaining = (state.targetEpochMs - now).coerceAtLeast(0L)
  val left = if (state.savedAt in 1L..now) state.targetEpochMs - state.savedAt else remaining
  val done = state.progress.toDouble() / state.progressMax.coerceAtLeast(1)
  return (if (done < 0.999) (left / (1 - done)).toLong() else left).coerceAtLeast(remaining)
}
