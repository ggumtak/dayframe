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
  /** The sets, for the buttons. Null where the app told nothing about them. */
  val steps: Steps? = null,
) {
  fun rests(now: Long) = restEnd > now

  /** A rest of no set length: it counts up from its own start until the next set. */
  val openRest get() = restStart > 0L && restEnd == 0L

  /** What counts up while no rest counts down. */
  val countsFrom get() = if (openRest) restStart else startedAt
}

/** The system takes a rest down so long after its end, should nobody have drawn the workout again by then. */
internal const val REST_GRACE_MS = 2_000L

/** So long after its end the alert of a rest says nothing any more: it does not ring. */
internal fun tooLate(end: Long, now: Long) = now - end >= 60_000L

/**
 * The end of a rest that its alert is to ring for, 0 for none. `set`: the one it is set for and has not rung for yet. That
 * one stays, also a moment late. An end that is over by the time it is heard of does not ring any more, and neither does
 * the one it `rung` for, also with the clock set back since.
 */
internal fun restAlarm(set: Long, end: Long, now: Long, rung: Long): Long =
  if (end != rung && (end > now || (end == set && !tooLate(end, now)))) end else 0L

/** How long until something that could not be written is tried again. Not for ever: the app sends it again on the way back to it. */
internal fun retryWait(tries: Int): Long? = if (tries < 7) 1_000L shl tries else null

/**
 * Android puts off an alarm asked for less than 5 s ahead. What has to be drawn sooner, the running app draws by itself;
 * the alarm still comes, late, should the app be gone by then.
 */
internal const val NEAR_MS = 6_000L
internal fun isNear(at: Long, now: Long) = at - now < NEAR_MS

/** With the app gone, the system takes so short a rest down before its time falls under zero. */
internal const val SHORT_GRACE_MS = 400L
internal fun endsSoon(workout: Workout, now: Long) = workout.rests(now) && isNear(workout.restEnd, now)

/**
 * When the system itself is to take away the notification drawn at `now`. An alarm can be late or refused, and a rest
 * would go on counting past zero.
 */
internal fun workoutExpiry(workout: Workout, now: Long) = if (!workout.rests(now)) workout.until
  else (workout.restEnd + if (endsSoon(workout, now)) SHORT_GRACE_MS else REST_GRACE_MS).coerceAtMost(workout.until)

/**
 * When a notification went, by the clock since boot. A process started only to hear of it hears late, so for one that
 * has drawn nothing yet its start counts.
 */
internal fun wentAt(now: Long, processStart: Long, drawn: Boolean) =
  if (!drawn && now - processStart in 0L until 3_000L) processStart else now

/**
 * Whether an alarm may draw a notification that is not there any more. Not one taken down before its time, and not one
 * a service held when the process ended: Active apps > Stop removes that one without telling.
 */
internal fun mayReturn(expiresAt: Long, held: Boolean, now: Long) = !held && now >= expiresAt

/**
 * How long after the app was left its service is still asked for. Android refuses a start some 5 s after (the default of
 * its own setting). A set checked on the way out is saved within that time.
 */
internal const val LEFT_MS = 4_000L
internal fun justLeft(leftAt: Long, now: Long) = leftAt > 0L && now - leftAt in 0L until LEFT_MS

/** Taps on "+5초" follow each other faster than a notification should change: the next drawing waits so long. */
internal const val BURST_MS = 500L
internal fun burstWait(drawnAt: Long, now: Long): Long =
  if (drawnAt == 0L || now < drawnAt) 0L else (drawnAt + BURST_MS - now).coerceAtLeast(0L)

/**
 * The alarm while a drawing waits. Should the process end before it, the alarm draws what was saved, long before the end
 * the notification still counts to.
 */
internal fun burstAlarm(workout: Workout, now: Long, wait: Long, minutes: Boolean): Long =
  nextWorkoutDraw(workout, now, minutes).coerceAtMost(now + wait + 1_000L)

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
    badgeText = if (rests) "휴식" else "운동", subtitle = workoutLine(workout, now), progress = 0, progressMax = 1000, canExtend = false,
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
