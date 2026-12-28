package com.ggumtak.dayframe.focuslive

import org.junit.Assert.*
import org.junit.Test

class PillRulesTest {
  @Test fun aProcessStartedByAWidgetHasNoScreenInFront() {
    val screens = ScreenCount()
    assertFalse(screens.visible)
    screens.started()
    assertTrue(screens.visible)
    screens.stopped()
    assertFalse(screens.visible)
  }

  @Test fun movingBetweenTwoScreensStaysInFront() {
    val screens = ScreenCount()
    screens.started()
    // Android starts the next screen before it stops the last one.
    screens.started()
    screens.stopped()
    assertTrue(screens.visible)
    screens.stopped()
    screens.stopped()
    assertFalse(screens.visible)
    screens.started()
    assertTrue(screens.visible)
  }

  private fun state(
    phase: String = "focus", countdown: Boolean = true, target: Long = 100_000L, title: String = "Read",
    progress: Int = 0, routine: Boolean = false, session: String = "s1", savedAt: Long = 1_000L,
  ) = LiveState(
    phase = phase, isCountdown = countdown, targetEpochMs = target, pausedText = "", title = title, badgeText = "",
    subtitle = "", progress = progress, progressMax = 1000, canExtend = false, accentColor = "", routine = routine,
    session = session, savedAt = savedAt,
  )

  @Test fun aPillDraggedAwayBelongsToOneSession() {
    val key = pillKey(state())
    assertEquals(key, pillKey(state(phase = "paused")))
    assertEquals(key, pillKey(state(title = "Renamed")))
    assertNotEquals(key, pillKey(state(session = "s2")))
    assertNotEquals(key, pillKey(state(phase = "break", session = "rest:100000")))
  }

  @Test fun aRoutineRunHasNoSessionAndIsToldApartByItsStep() {
    val key = pillKey(state(routine = true, session = ""))
    assertEquals(key, pillKey(state(phase = "paused", routine = true, session = "")))
    assertNotEquals(key, pillKey(state(title = "Next", routine = true, session = "")))
    assertEquals(key, pillKey(state(phase = "break", routine = true, session = "")))
    assertNotEquals(key, pillKey(state(session = "")))
  }

  @Test fun eachTimerRemembersThatItsPillWasDraggedAway() {
    val disk = mutableMapOf<String, String?>()
    fun dismissals() = PillDismissals({ disk[it] }) { slot, key -> disk[slot] = key }
    val focus = state()
    val routine = state(routine = true, session = "")
    dismissals().dismiss(focus)
    assertFalse(dismissals().hides(routine))
    assertTrue(dismissals().hides(focus))
    dismissals().dismiss(routine)
    assertTrue(dismissals().hides(focus))
    assertTrue(dismissals().hides(routine))
    // The run ended; the next one starts with the same step.
    dismissals().forget(routine = true)
    assertFalse(dismissals().hides(routine))
    assertTrue(dismissals().hides(focus))
  }

  @Test fun aPillDraggedAwayInARoutineBreakStaysAwayWhenPaused() {
    var disk: String? = null
    val dismissals = PillDismissals({ disk }) { _, key -> disk = key }
    dismissals.dismiss(state(phase = "break", routine = true, session = ""))
    assertTrue(dismissals.hides(state(phase = "paused", routine = true, session = "")))
    assertTrue(dismissals.hides(state(phase = "break", routine = true, session = "")))
    assertFalse(dismissals.hides(state(title = "Next", routine = true, session = "")))
  }

  @Test fun theNextSessionEndsWhatWasDraggedAwayBeforeIt() {
    val disk = mutableMapOf<String, String?>()
    val dismissals = PillDismissals({ disk[it] }) { slot, key -> disk[slot] = key }
    dismissals.dismiss(state())
    assertFalse(dismissals.hides(state(session = "s2")))
    assertFalse(dismissals.hides(state()))
  }

  @Test fun aRoutineIsPausedInItsBreakAndOnlyAFocusBreakIsEnded() {
    assertEquals(PillButton.END_REST, pillButton(state(phase = "break")))
    assertEquals(PillButton.PAUSE, pillButton(state(phase = "break", routine = true, session = "")))
    for (routine in listOf(false, true)) {
      assertEquals(PillButton.PAUSE, pillButton(state(routine = routine)))
      assertEquals(PillButton.RESUME, pillButton(state(phase = "paused", routine = routine)))
    }
  }

  @Test fun aCountdownPastItsEndIsNotShown() {
    assertFalse(pillEnded(state(), 99_999L))
    assertTrue(pillEnded(state(), 100_000L))
    assertTrue(pillEnded(state(phase = "break"), 100_000L))
    assertFalse(pillEnded(state(phase = "paused"), 200_000L))
    assertFalse(pillEnded(state(countdown = false), 200_000L))
  }

  @Test fun theTimerDrawnLastComesBack() {
    val focus = state(savedAt = 1_000L)
    val routine = state(routine = true, session = "", savedAt = 2_000L)
    assertEquals(routine, pillToReturn(listOf(focus, routine), 5_000L) { true })
    assertEquals(focus, pillToReturn(listOf(focus.copy(savedAt = 3_000L), routine), 5_000L) { true }?.copy(savedAt = 1_000L))
    assertNull(pillToReturn(emptyList(), 5_000L) { true })
  }

  @Test fun nothingComesBackAfterItsEndOrWithoutItsNotification() {
    val focus = state()
    val routine = state(routine = true, session = "", target = 300_000L, savedAt = 500L)
    assertNull(pillToReturn(listOf(focus), 5_000L) { false })
    assertNull(pillToReturn(listOf(focus), 100_000L) { true })
    // The other one still runs.
    assertEquals(routine, pillToReturn(listOf(focus, routine), 100_000L) { true })
    assertEquals(routine, pillToReturn(listOf(focus, routine), 5_000L) { it.routine })
  }

  @Test fun theRingCountsFromWhenItsProgressWasSaved() {
    // A 100 s countdown saved 20 s in and drawn again 70 s in: the ring must read 70 %, not 20 %.
    val saved = state(target = 101_000L, progress = 200, savedAt = 21_000L)
    assertEquals(100_000L, countdownTotal(saved, 21_000L))
    assertEquals(100_000L, countdownTotal(saved, 71_000L))
  }

  @Test fun theRingStaysInRangeWhateverTheClockSays() {
    // Clock set back since, saved by an older build, and already at its end.
    assertEquals(100_000L, countdownTotal(state(target = 101_000L, savedAt = 50_000L), 1_000L))
    assertEquals(100_000L, countdownTotal(state(target = 101_000L, savedAt = 0L), 1_000L))
    assertEquals(0L, countdownTotal(state(target = 1_000L, savedAt = 0L), 5_000L))
    assertEquals(80_000L, countdownTotal(state(target = 101_000L, progress = 1000, savedAt = 21_000L), 51_000L))
  }

  @Test fun onlyOneOfPillAndStatusBarShowsTheTimer() {
    // Over another app, dragged away or in Dayframe, behind the lock screen.
    assertTrue(pillStandsIn(drawn = true, covered = false, ended = false, before = false))
    assertFalse(pillStandsIn(drawn = false, covered = false, ended = false, before = true))
    assertFalse(pillStandsIn(drawn = true, covered = true, ended = false, before = true))
    // Looked at again with nothing changed, nothing changes.
    assertTrue(pillStandsIn(drawn = true, covered = false, ended = false, before = true))
    assertFalse(pillStandsIn(drawn = true, covered = true, ended = false, before = false))
    assertFalse(pillStandsIn(drawn = false, covered = false, ended = false, before = false))
  }

  @Test fun onlyWhatIsStillThereIsDrawnAgain() {
    // The pill went: its timer has its chip again whatever the list says.
    assertTrue(drawAgain(chip = true, shownHere = true) { false })
    assertTrue(drawAgain(chip = true, shownHere = true) { null })
    // The pill came: one swiped away stays away.
    assertTrue(drawAgain(chip = false, shownHere = true) { true })
    assertFalse(drawAgain(chip = false, shownHere = true) { false })
    // Left by an earlier process, or by one before the phone restarted.
    assertTrue(drawAgain(chip = true, shownHere = false) { true })
    assertFalse(drawAgain(chip = true, shownHere = false) { false })
    assertFalse(drawAgain(chip = true, shownHere = false) { null })
  }

  @Test fun betweenTwoRoundsTheOneThatShowedTheTimerGoesOn() {
    assertTrue(pillStandsIn(drawn = false, covered = false, ended = true, before = true))
    assertFalse(pillStandsIn(drawn = false, covered = false, ended = true, before = false))
  }

  @Test fun thePillInPlaceOfTheChipIsLookedAfter() {
    val running = state(target = 150_000L)
    val paused = state(phase = "paused", target = 0L)
    assertEquals(30_200L, nextLook(listOf(running), 1_000L, standsIn = true, byText = false))
    assertEquals(61_000L, nextLook(listOf(paused), 1_000L, standsIn = true, byText = false))
    assertEquals(61_000L, nextLook(listOf(paused), 1_000L, standsIn = true, byText = true))
    val stopwatch = state(countdown = false, target = 0L)
    assertEquals(60_200L, nextLook(listOf(stopwatch), 1_000L, standsIn = true, byText = false))
    // The first of two, in either order.
    val sooner = state(target = 130_000L, routine = true)
    assertEquals(10_200L, nextLook(listOf(running, sooner), 1_000L, standsIn = true, byText = false))
    assertEquals(10_200L, nextLook(listOf(sooner, running), 1_000L, standsIn = true, byText = false))
    assertEquals(30_200L, nextLook(listOf(paused, running), 1_000L, standsIn = true, byText = true))
  }

  @Test fun theAlarmIsOnlyForWhatNeedsIt() {
    val running = state(target = 150_000L)
    assertNull(nextLook(listOf(running), 1_000L, standsIn = false, byText = false))
    assertEquals(30_200L, nextLook(listOf(running), 1_000L, standsIn = false, byText = true))
    assertNull(nextLook(listOf(state(phase = "paused")), 1_000L, standsIn = false, byText = true))
    assertNull(nextLook(listOf(state(target = 500L)), 1_000L, standsIn = true, byText = true))
    assertNull(nextLook(emptyList(), 1_000L, standsIn = true, byText = true))
  }

  @Test fun theNextMinuteOfEachClock() {
    assertEquals(60_200L, nextMinuteChange(state(target = 120_000L), 0L))
    assertEquals(120_200L, nextMinuteChange(state(countdown = false, target = 0L), 61_000L))
  }
}
