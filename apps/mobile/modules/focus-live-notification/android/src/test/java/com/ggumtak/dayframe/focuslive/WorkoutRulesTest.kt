package com.ggumtak.dayframe.focuslive

import org.junit.Assert.*
import org.junit.Test

class WorkoutRulesTest {
  private val min = 60_000L
  private val start = 1_000_000_000_000L
  private fun workout(restEnd: Long = 0L, restStart: Long = if (restEnd > 0L) start else 0L) =
    Workout("w1", "Legs", start, restStart, restEnd, until = start + 360 * min)

  @Test fun aRestCountsDownAndTheWorkoutUpAgainAfterIt() {
    val now = start + 5 * min
    val resting = workout(restEnd = now + 90_000)
    val rest = workoutFace(resting, now)!!
    assertTrue(rest.isCountdown && rest.isBreak)
    assertEquals(now + 90_000, rest.targetEpochMs)
    assertEquals("휴식", rest.badgeText)
    val after = workoutFace(resting, now + 90_000)!!
    assertFalse(after.isCountdown || after.isBreak)
    assertEquals(start, after.targetEpochMs)
    assertEquals("운동", after.badgeText)
  }

  @Test fun itIsNeitherAFocusTimerNorARoutineRun() {
    val face = workoutFace(workout(), start)!!
    assertTrue(face.workout)
    assertFalse(face.routine || face.isPaused || face.canExtend)
    assertEquals("", face.session)
  }

  @Test fun aForgottenWorkoutLeavesByItself() {
    assertNotNull(workoutFace(workout(), start + 360 * min - 1))
    assertNull(workoutFace(workout(), start + 360 * min))
    assertEquals(start + 360 * min, nextWorkoutDraw(workout(), start + 359 * min, minutes = true))
    assertEquals(start + 360 * min, nextWorkoutDraw(workout(), start, minutes = false))
  }

  @Test fun aRestWithoutAnEndCountsUpFromItsOwnStart() {
    val began = start + 20 * min
    val open = workout(restStart = began)
    val face = workoutFace(open, began + 90_000)!!
    assertTrue(face.isBreak)
    assertFalse(face.isCountdown)
    assertEquals(began, face.targetEpochMs)
    assertEquals("휴식", face.badgeText)
    assertEquals("휴식 0분", workoutChip(open, began + 59_999, seconds = false))
    assertEquals("휴식 1분", workoutChip(open, began + min, seconds = false))
    assertEquals("1시간 5분", workoutChip(open, began + 65 * min, seconds = false))
    assertEquals(began + 2 * min, nextWorkoutDraw(open, began + min, minutes = true))
    assertFalse(workoutCountsSeconds(open, began + min))
    for (m in 0L until 60L) assertTrue(workoutChip(open, began + m * min, seconds = false).length < 7)
  }

  @Test fun anEndedRestGoesByItselfWithoutTheAlarm() {
    val rest = workout(restEnd = start + 90_000)
    assertEquals(rest.restEnd + REST_GRACE_MS, workoutExpiry(rest, start))
    assertEquals(rest.restEnd + REST_GRACE_MS, workoutExpiry(rest, rest.restEnd - NEAR_MS))
    // Too short for an alarm: gone before the time reads under zero.
    assertEquals(rest.restEnd + SHORT_GRACE_MS, workoutExpiry(rest, rest.restEnd - NEAR_MS + 1))
    assertEquals(rest.restEnd + SHORT_GRACE_MS, workoutExpiry(rest, rest.restEnd - 1))
    assertFalse(endsSoon(rest, rest.restEnd))
    assertFalse(endsSoon(workout(), start))
    // Drawn again after the rest, or without one, it stays for as long as the workout does.
    assertEquals(rest.until, workoutExpiry(rest, rest.restEnd))
    assertEquals(rest.until, workoutExpiry(workout(restStart = start), start + min))
    val late = rest.copy(restEnd = rest.until + min)
    assertEquals(rest.until, workoutExpiry(late, start))
  }

  @Test fun aRestSavedJustAfterLeavingMayStillBeCounted() {
    assertFalse("in front, or never left", justLeft(0L, 5_000L))
    assertTrue(justLeft(5_000L, 5_000L))
    assertTrue(justLeft(5_000L, 5_000L + LEFT_MS - 1))
    assertFalse(justLeft(5_000L, 5_000L + LEFT_MS))
    assertFalse(justLeft(5_000L, 4_000L))
  }

  @Test fun aWaitingDrawingIsMadeUpForByTheAlarm() {
    val shorter = workout(restEnd = start + 60_000)
    assertEquals(start + 400 + 1_000, burstAlarm(shorter, start, 400, minutes = false))
    // Skipped, there is no end to wait for: the rest still standing is not left until its old one.
    assertEquals(start + 400 + 1_000, burstAlarm(workout(), start, 400, minutes = false))
    val ending = workout(restEnd = start + 300)
    assertEquals(ending.restEnd, burstAlarm(ending, start, 400, minutes = true))
  }

  @Test fun aLateAlarmBringsBackOnlyWhatRanOut() {
    val expires = workoutExpiry(workout(restEnd = start + 90_000), start)
    assertTrue(mayReturn(expires, held = false, now = expires + min))
    assertTrue(mayReturn(expires, held = false, now = expires))
    assertFalse("swiped in the last two seconds", mayReturn(expires, held = false, now = expires - 1))
    assertFalse("taken down before its time", mayReturn(expires, held = false, now = start + 30_000))
    assertFalse("stopped with its service", mayReturn(expires, held = true, now = start + 30_000))
    assertFalse("stopped with its service, the alarm late", mayReturn(expires, held = true, now = expires + min))
  }

  @Test fun aSwipeHeardLateIsStillASwipe() {
    assertEquals("the process was started to hear of it", 10_000L, wentAt(10_350L, processStart = 10_000L, drawn = false))
    assertEquals("it drew the notification itself", 10_350L, wentAt(10_350L, processStart = 10_000L, drawn = true))
    assertEquals("it was there for something else", 90_000L, wentAt(90_000L, processStart = 10_000L, drawn = false))
  }

  @Test fun aBurstOfTapsIsDrawnAtItsStartAndEnd() {
    assertEquals(0L, burstWait(0L, 100L))
    assertEquals(BURST_MS, burstWait(1_000L, 1_000L))
    assertEquals(1L, burstWait(1_000L, 1_000L + BURST_MS - 1))
    assertEquals(0L, burstWait(1_000L, 1_000L + BURST_MS))
    assertEquals(0L, burstWait(9_000L, 10L))
  }

  @Test fun theChipCountsARestInSecondsOrSaysItsMinutes() {
    val rest = workout(restEnd = start + 90_000)
    assertEquals("1:30", workoutChip(rest, start, seconds = true))
    assertEquals("1:30", workoutChip(rest, start + 1, seconds = true))
    assertEquals("0:01", workoutChip(rest, start + 89_999, seconds = true))
    assertEquals("휴식 2분", workoutChip(rest, start, seconds = false))
    assertEquals("휴식 1분", workoutChip(rest, start + 30_000, seconds = false))
    assertEquals("1분", workoutChip(rest, start + 90_000, seconds = true))
    assertEquals("0분", workoutChip(workout(), start, seconds = true))
    assertEquals("1시간 5분", workoutChip(workout(), start + 65 * min, seconds = false))
  }

  @Test fun everyTextFitsAChip() {
    for (left in 1L..WORKOUT_SECONDS_MS step 997) {
      val rest = workout(restEnd = start + left)
      assertTrue(workoutChip(rest, start, seconds = true).length < 7)
      assertTrue(workoutChip(rest, start, seconds = false).length < 7)
    }
  }

  @Test fun secondsAreCountedOnlyInARestThatEndsSoon() {
    assertFalse(workoutCountsSeconds(workout(), start))
    val long = workout(restEnd = start + 12 * min)
    assertFalse(workoutCountsSeconds(long, start))
    assertTrue(workoutCountsSeconds(long, start + 2 * min))
    assertFalse(workoutCountsSeconds(long, start + 12 * min))
  }

  @Test fun eachSecondIsDrawnOnceAndTheLastDrawFindsTheRestOver() {
    var now = start + 250
    val rest = workout(restEnd = start + 90_000)
    val seen = mutableListOf<String>()
    while (rest.rests(now)) {
      seen += workoutChip(rest, now, seconds = true)
      now += nextRestSecond(rest, now)
    }
    assertEquals(90, seen.size)
    assertEquals(90, seen.toSet().size)
    assertEquals(rest.restEnd, now)
  }

  @Test fun theAlarmComesWhenTheMinutesChangeAndWhenTheRestEnds() {
    val rest = workout(restEnd = start + 90_000)
    val first = nextWorkoutDraw(rest, start, minutes = true)
    assertEquals("휴식 2분", workoutChip(rest, first - 1, seconds = false))
    assertEquals("휴식 1분", workoutChip(rest, first, seconds = false))
    assertEquals(rest.restEnd, nextWorkoutDraw(rest, first, minutes = true))
    // Then the workout time goes on by its own minutes.
    assertEquals(start + 2 * min, nextWorkoutDraw(rest, rest.restEnd, minutes = true))
    // A chip that counts by itself needs only the end.
    assertEquals(rest.restEnd, nextWorkoutDraw(rest, start, minutes = false))
  }

  /** Android: no alarm sooner than 5 s after it was asked for. */
  private fun comes(next: Long, now: Long) = if (isNear(next, now)) next else maxOf(next, now + 5_000)

  @Test fun noMinuteComesLateWheneverTheSetWasChecked() {
    for (second in 0L until 60L) for (ms in listOf(0L, 1L, 500L, 999L)) for (rest in listOf(0L, 5_000L, 20_000L, 63_000L, 90_000L, 540_000L)) {
      val began = start + second * 1_000 + ms
      val of = if (rest > 0) workout(restEnd = began + rest, restStart = began) else workout(restStart = began)
      var now = began
      repeat(12) {
        val drawn = workoutChip(of, now, seconds = false)
        val at = comes(nextWorkoutDraw(of, now, minutes = true), now)
        assertEquals("$second.$ms s, rest $rest", drawn, workoutChip(of, at - 1, seconds = false))
        assertNotEquals("$second.$ms s, rest $rest: drawn for nothing", drawn, workoutChip(of, at, seconds = false))
        now = at
      }
    }
  }

  @Test fun theMinuteAfterARestIsNotLate() {
    // Checked 28 s in, 90 s of rest: over at 1:58, two seconds before the next minute.
    val rest = workout(restEnd = start + 118_000, restStart = start + 28_000)
    val next = nextWorkoutDraw(rest, rest.restEnd, minutes = true)
    assertEquals(start + 120_000, next)
    assertTrue("the app draws it", isNear(next, rest.restEnd))
    assertFalse("the one after it is the alarm's", isNear(nextWorkoutDraw(rest, next, minutes = true), next))
  }

  @Test fun theAlarmIsAlwaysLater() {
    for (at in 0L..200_000L step 7) {
      val rest = workout(restEnd = start + 90_000)
      for (minutes in listOf(true, false)) assertTrue(nextWorkoutDraw(rest, start + at, minutes) > start + at)
    }
    // The clock was set back since the workout began.
    assertTrue(nextWorkoutDraw(workout(), start - 5 * min, minutes = true) > start - 5 * min)
  }

  @Test fun theAlertRingsOnceForTheRestThatIsOn() {
    assertEquals(9_000L, restAlarm(set = 0, end = 9_000, now = 5_000, rung = 0))
    // Longer, shorter, or over.
    assertEquals(12_000L, restAlarm(set = 9_000, end = 12_000, now = 5_000, rung = 0))
    assertEquals(0L, restAlarm(set = 9_000, end = 0, now = 5_000, rung = 0))
    // Its alarm is on its way: nothing that is heard now takes it back.
    assertEquals(9_000L, restAlarm(set = 9_000, end = 9_000, now = 9_100, rung = 0))
    // It has rung, or ended before it was heard of.
    assertEquals(0L, restAlarm(set = 0, end = 9_000, now = 9_100, rung = 0))
    assertEquals(0L, restAlarm(set = 9_000, end = 8_000, now = 8_500, rung = 0))
    // Stopped by force and opened again long after: it is not made up for.
    assertEquals(9_000L, restAlarm(set = 9_000, end = 9_000, now = 68_999, rung = 0))
    assertEquals(0L, restAlarm(set = 9_000, end = 9_000, now = 69_000, rung = 0))
    // The clock set back makes nothing of that rest ring again. One made longer since is another.
    assertEquals(0L, restAlarm(set = 0, end = 9_000, now = 5_000, rung = 9_000))
    assertEquals(14_000L, restAlarm(set = 0, end = 14_000, now = 9_100, rung = 9_000))
  }

  @Test fun whatCouldNotBeWrittenIsTriedAgainEverLessOftenAndNotForEver() {
    assertEquals(listOf(1_000L, 2_000L, 4_000L), (0..2).map(::retryWait))
    assertNull(retryWait(7))
  }
}
