package com.ggumtak.dayframe.focuslive

/** The running workout as JavaScript saved it last. Everything shown follows from these times, so no one has to be awake. */
internal data class Workout(
  /** The workout itself: one swiped away stays away. */
  val session: String,
  val title: String,
  val startedAt: Long,
  /** When the rest began, 0 without one. */
  val restStart: Long,
  /** When it ends, 0 for a rest without an end. In the past, the rest is over and the workout time shows again. */
  val restEnd: Long,
  /** A workout nobody touched for so long is forgotten, not running: it leaves the status bar by itself. */
  val until: Long,
) {
  fun rests(now: Long) = restEnd > now

  /** A rest of no set length: it counts up from its own start until the next set. */
  val openRest get() = restStart > 0L && restEnd == 0L

  /** What counts up while no rest counts down. */
  val countsFrom get() = if (openRest) restStart else startedAt
}

/** The system takes a rest down so long after its end, should nobody have drawn the workout again by then. */
internal const val REST_GRACE_MS = 2_000L

/**
 * When the system itself is to take away the notification drawn at `now`. An alarm can be late or refused, and a rest
 * would go on counting past zero.
 */
internal fun workoutExpiry(workout: Workout, now: Long) =
  if (workout.rests(now)) (workout.restEnd + REST_GRACE_MS).coerceAtMost(workout.until) else workout.until

/** Whether a notification with this expiry went by itself, rather than by the owner's hand. */
internal fun ranOut(expiresAt: Long, now: Long) = now >= expiresAt - REST_GRACE_MS

/**
 * Whether an alarm may draw a notification that is not there any more. Not one taken down before its time, and not one
 * a service held when the process ended: Active apps > Stop removes that one without telling.
 */
internal fun mayReturn(expiresAt: Long, held: Boolean, now: Long) = !held && ranOut(expiresAt, now)

/** Taps on "+5초" follow each other faster than a notification should change: the next drawing waits so long. */
internal const val BURST_MS = 500L
internal fun burstWait(drawnAt: Long, now: Long): Long =
  if (drawnAt == 0L || now < drawnAt) 0L else (drawnAt + BURST_MS - now).coerceAtLeast(0L)

/** Longer rests show minutes until this is left. */
internal const val WORKOUT_SECONDS_MS = 10 * 60_000L

/** "25분", "1시간 5분" from an hour on. */
internal fun minutesLabel(minutes: Long): String =
  if (minutes < 60) "${minutes}분" else "${minutes / 60}시간 ${minutes % 60}분"

private fun minutesUp(ms: Long) = (ms + 59_999L) / 60_000L

/** The notification: the rest counting down (or up, without an end), otherwise the workout time. Null once it is over. */
internal fun workoutFace(workout: Workout, now: Long, accentColor: String = ""): LiveState? {
  if (now >= workout.until) return null
  val counts = workout.rests(now)
  val rests = counts || workout.openRest
  return LiveState(
    phase = if (rests) "break" else "focus", isCountdown = counts,
    targetEpochMs = if (counts) workout.restEnd else workout.countsFrom, pausedText = "", title = workout.title,
    badgeText = if (rests) "휴식" else "운동", subtitle = "", progress = 0, progressMax = 1000, canExtend = false,
    accentColor = accentColor, workout = true,
  )
}

/**
 * The words in a chip that cannot count by itself. Under 7 characters, which a chip always shows whole. Only a rest
 * reads "1:23", so minutes of a rest say so to be told from minutes of the workout.
 */
internal fun workoutChip(workout: Workout, now: Long, seconds: Boolean): String {
  if (!workout.rests(now)) {
    val minutes = (now - workout.countsFrom).coerceAtLeast(0L) / 60_000L
    // An hour of rest is a forgotten one: its words would not fit beside the time.
    return if (workout.openRest && minutes < 60) "휴식 ${minutes}분" else minutesLabel(minutes)
  }
  val left = workout.restEnd - now
  if (!seconds) return "휴식 ${minutesUp(left)}분"
  val total = (left + 999L) / 1000L
  return "${total / 60}:${(total % 60).toString().padStart(2, '0')}"
}

/** Whether this moment of the workout is worth a new text each second. */
internal fun workoutCountsSeconds(workout: Workout, now: Long) =
  workout.rests(now) && workout.restEnd - now <= WORKOUT_SECONDS_MS

/** How long until the seconds of the rest read differently. */
internal fun nextRestSecond(workout: Workout, now: Long): Long = (workout.restEnd - now - 1).coerceAtLeast(0L) % 1000L + 1

/**
 * When the notification has to be drawn again without the app: as the rest ends, as the workout is given up, and with
 * `minutes` (a chip that cannot count) each time its minutes change.
 */
internal fun nextWorkoutDraw(workout: Workout, now: Long, minutes: Boolean): Long {
  val next = when {
    workout.rests(now) -> if (minutes) workout.restEnd - (minutesUp(workout.restEnd - now) - 1) * 60_000L else workout.restEnd
    minutes -> workout.countsFrom + ((now - workout.countsFrom).coerceAtLeast(0L) / 60_000L + 1) * 60_000L
    else -> workout.until
  }
  return next.coerceAtMost(workout.until)
}
