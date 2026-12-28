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

/**
 * What a pill dragged away stays away for: the session or break as the app names it, or this step of a routine run with
 * its breaks (paused, a break can no longer be told from its step).
 */
internal fun pillKey(state: LiveState): String = when {
  state.routine -> "true:${state.title}"
  state.session.isNotEmpty() -> state.session
  else -> "false:${state.title}:${state.isBreak}"
}

/**
 * The pills dragged away, one for each timer: drawing a routine run must not bring back the focus pill put away before
 * it, nor the other way round.
 */
internal class PillDismissals(private val read: (String) -> String?, private val write: (String, String?) -> Unit) {
  private fun slot(routine: Boolean) = if (routine) "dismissedRoutine" else "dismissed"

  fun dismiss(state: LiveState) = write(slot(state.routine), pillKey(state))

  /** Whether `state` stays away. Another session or step of the same timer ends what was put away before it. */
  fun hides(state: LiveState): Boolean {
    val kept = read(slot(state.routine)) ?: return false
    if (kept == pillKey(state)) return true
    forget(state.routine)
    return false
  }

  /** This timer ended. */
  fun forget(routine: Boolean) {
    if (read(slot(routine)) != null) write(slot(routine), null)
  }
}

/** What the pill's always visible button does. */
internal enum class PillButton { PAUSE, RESUME, END_REST }

/** Only a break of the focus timer is ended here; a routine run is paused in its breaks too, as in its notification. */
internal fun pillButton(state: LiveState): PillButton = when {
  state.isBreak && !state.routine -> PillButton.END_REST
  state.isPaused -> PillButton.RESUME
  else -> PillButton.PAUSE
}

/** A countdown past its end: the app (asleep) has not said yet what comes next. */
internal fun pillEnded(state: LiveState, now: Long): Boolean =
  state.isCountdown && !state.isPaused && state.targetEpochMs <= now

/**
 * Whether the pill stands in for the status-bar chip: only one of the two shows a timer at a time. `drawn`: it is on
 * screen, `covered`: the lock screen is over it. Between two rounds (`ended`) the one that showed the last goes on.
 */
internal fun pillStandsIn(drawn: Boolean, covered: Boolean, ended: Boolean, before: Boolean): Boolean =
  if (ended) before else drawn && !covered

/** The instant at which the minutes of a running timer next read differently. */
internal fun nextMinuteChange(state: LiveState, now: Long): Long {
  if (state.isCountdown) {
    val left = (state.targetEpochMs - now).coerceAtLeast(0L)
    val shown = (left + 59_999L) / 60_000L
    return state.targetEpochMs - (shown - 1) * 60_000L + 200L
  }
  val elapsed = (now - state.targetEpochMs).coerceAtLeast(0L)
  return state.targetEpochMs + (elapsed / 60_000L + 1) * 60_000L + 200L
}

/**
 * Whether a notification that does not fit the pill is drawn again. A pill that goes always leaves the chip of its timer
 * (`shownHere`). Else one swiped away, or left by an earlier process and over since, stays away. `posted`: whether it is
 * there, null when Android gives no answer.
 */
internal fun drawAgain(chip: Boolean, shownHere: Boolean, posted: () -> Boolean?): Boolean =
  chip && shownHere || posted() == true

private const val PAUSED_LOOK_MS = 60_000L

/**
 * When the timers (`shown`) are next looked after, or null for never. A chip that cannot count (`byText`) needs its
 * next minute. A pill that stands in for the chip is looked after too: should Android end the process, neither would
 * be left, and this alarm brings the pill back.
 */
internal fun nextLook(shown: List<LiveState>, now: Long, standsIn: Boolean, byText: Boolean): Long? =
  shown.filter { !pillEnded(it, now) && (standsIn || byText && !it.isPaused) }
    .minOfOrNull { if (it.isPaused) now + PAUSED_LOOK_MS else nextMinuteChange(it, now) }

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
