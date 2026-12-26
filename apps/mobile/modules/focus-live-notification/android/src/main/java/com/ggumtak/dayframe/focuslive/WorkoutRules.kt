package com.ggumtak.dayframe.focuslive

/** The running workout as JavaScript saved it last. Everything shown follows from these times, so no one has to be awake. */
internal data class Workout(
  /** The workout itself: one swiped away stays away. */
  val session: String,
  val title: String,
  val startedAt: Long,
  /** When the rest ends, 0 without one. In the past, the rest is over and the workout time shows again. */
  val restEnd: Long,
  /** A workout nobody touched for so long is forgotten, not running: it leaves the status bar by itself. */
  val until: Long,
) {
  fun rests(now: Long) = restEnd > now
}

/** Longer rests show minutes until this is left. */
internal const val WORKOUT_SECONDS_MS = 10 * 60_000L

/** "25분", "1시간 5분" from an hour on. */
internal fun minutesLabel(minutes: Long): String =
  if (minutes < 60) "${minutes}분" else "${minutes / 60}시간 ${minutes % 60}분"

private fun minutesUp(ms: Long) = (ms + 59_999L) / 60_000L

/** The notification: the rest counting down, otherwise the workout time counting up. Null once it is over. */
internal fun workoutFace(workout: Workout, now: Long, accentColor: String = ""): LiveState? {
  if (now >= workout.until) return null
  val rests = workout.rests(now)
  return LiveState(
    phase = if (rests) "break" else "focus", isCountdown = rests,
    targetEpochMs = if (rests) workout.restEnd else workout.startedAt, pausedText = "", title = workout.title,
    badgeText = if (rests) "휴식" else "운동", subtitle = "", progress = 0, progressMax = 1000, canExtend = false,
    accentColor = accentColor, workout = true,
  )
}

/**
 * The words in a chip that cannot count by itself. Under 7 characters, which a chip always shows whole. Only a rest
 * reads "1:23", so minutes of a rest say so to be told from minutes of the workout.
 */
internal fun workoutChip(workout: Workout, now: Long, seconds: Boolean): String {
  if (!workout.rests(now)) return minutesLabel((now - workout.startedAt).coerceAtLeast(0L) / 60_000L)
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
    minutes -> workout.startedAt + ((now - workout.startedAt).coerceAtLeast(0L) / 60_000L + 1) * 60_000L
    else -> workout.until
  }
  return next.coerceAtMost(workout.until)
}
