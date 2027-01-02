package com.ggumtak.dayframe.focuslive

import org.junit.Assert.*
import org.junit.Test

class FocusStepsTest {
  private fun state(phase: String, target: Long, session: String, next: List<LiveState> = emptyList()) = LiveState(
    phase = phase, isCountdown = true, targetEpochMs = target, pausedText = "", title = "a, b\n%c", badgeText = "휴식 중",
    subtitle = "5분", progress = 0, progressMax = 1000, canExtend = phase == "focus", accentColor = "#107E77", session = session, next = next,
  )
  private val rest = state("break", 400, "rest:400")
  private val round = state("focus", 900, "s2")
  private val last = state("break", 1000, "rest:1000")
  private val first = state("focus", 100, "s1", listOf(rest, round, last)).copy(savedAt = 10)

  @Test fun whatIsWrittenIsReadBack() {
    assertEquals(listOf(rest, round), parseNext(nextText(listOf(rest, round))))
    assertEquals(emptyList<LiveState>(), parseNext(""))
    assertEquals(emptyList<LiveState>(), parseNext("break,soon"))
    assertEquals(emptyList<LiveState>(), parseNext(nextText(listOf(rest)) + "\npaused,1,a,b,c,0,d,e"))
  }

  /** The very text `nextText` in chain.ts gives (chain.test.ts holds it to the same one). */
  @Test fun readsWhatTheAppWrites() {
    val step = parseNext("break,400,a%2c b%0a%25c,휴식 중,5분,0,%23107E77,rest:400").single()
    assertEquals(rest, step)
  }

  @Test fun eachOneTakesThePlaceOfTheOneBefore() {
    assertEquals(first, first.at(99))
    assertEquals("rest:400", first.at(100).session)
    assertEquals(listOf(round, last), first.at(100).next)
    assertEquals(100L, first.at(399).savedAt)
    assertEquals("s2", first.at(400).session)
    assertEquals("rest:1000", first.at(999).session)
  }

  @Test fun eachOneIsKeptWithTheMomentItBegan() {
    assertEquals(emptyList<LiveState>(), first.begunBy(99))
    // Woken late, past a whole break: the round after it is still found, and the break was not lost.
    val kept = keepBegun("", first.begunBy(500))
    assertEquals(100L, begunAt(kept, "rest:400"))
    assertEquals(400L, begunAt(kept, "s2"))
    assertEquals(0L, begunAt(kept, "rest:1000"))
    assertEquals(0L, begunAt(kept, ""))
    assertEquals(0L, begunAt("", "s2"))
    assertEquals(kept, keepBegun(kept, first.begunBy(500)))
    val many = (1L..40L).fold(kept) { text, n -> keepBegun(text, listOf(round.copy(session = "r$n", savedAt = n))) }
    assertEquals(20, many.split('\n').size)
    assertEquals(40L, begunAt(many, "r40"))
  }

  @Test fun nothingRunsOnceAllAreOver() {
    assertTrue(pillEnded(first.at(1000), 1000))
    assertNull(nextPhaseAt(first.at(5000)))
  }

  @Test fun aPauseAndAStopwatchHoldEverythingUp() {
    val paused = first.copy(phase = "paused")
    assertEquals(paused, paused.at(5000))
    assertNull(nextPhaseAt(paused))
    assertNull(nextPhaseAt(first.copy(isCountdown = false)))
    assertEquals(150L, nextPhaseAt(first))
  }

  @Test fun aBreakNeverHasTheColourOfItsFocus() {
    for (accent in listOf("#3B66F0", "#638CFF", "#5850EC", "#8780FF", "#107E77", "#4CD3C6", "#AE6100", "#F4B844", "#2C313C", "#D7DCE6", "")) {
      assertNotEquals(accent, breakAccent(accent))
    }
    assertEquals("#107E77", breakAccent("#5850ec"))
    assertEquals("#F4B844", breakAccent("#4CD3C6"))
  }

  @Test fun theRingOfABreakIsAsLongAsTheBreak() {
    assertEquals(300L, countdownTotal(first.at(250), 250))
  }
}
