package com.ggumtak.dayframe.focuslive

import org.junit.Assert.*
import org.junit.Test

class WorkoutStepsTest {
  private val min = 60_000L
  private val start = 1_000_000_000_000L
  private val idle = 360 * min
  /** a1 and b1 are partners, then a2 alone, then c1 with a rest without an end. */
  private val text = "1\t0\t$idle\t\t\na1\t0.0\t10\tA 1\nb1\t0.0\t30\tB 1\na2\t0.1\t20\tA 2\nc1\t1.0\t0\tC 1"
  private fun workout(steps: String = text) = Workout("w1", "Legs", start, 0L, 0L, start + idle, parseSteps(steps)!!)
  private fun press(n: Long, kind: PressKind, key: String, at: Long = start + n * min, session: String = "w1") = Press(n, kind, session, key, at)
  private fun done(n: Long, key: String, at: Long = start + n * min) = press(n, PressKind.DONE, key, at)
  private fun buttons(workout: Workout, now: Long) = workoutButtons(workout, now).map { it.kind.word + " " + it.key }

  @Test fun itFollowsTheAppInEveryWorkoutTheAppTried() {
    val lines = javaClass.getResource("/workout-presses.txt")!!.readText().replace("\r", "").trim().split('\n')
    val steps = mutableListOf<String>()
    var workout: Workout? = null
    var checked = 0
    for ((i, line) in lines.withIndex()) {
      val rest = line.drop(1)
      when (line[0]) {
        'W' -> { workout = null; steps.clear() }
        'S' -> steps += rest
        'P' -> workout = workout!!.with(readPresses(rest).single())
        'E' -> {
          val want = rest.split('|')
          val now = workout ?: Workout("s", "", 0L, want[1].toLong(), want[2].toLong(), want[3].toLong(), parseSteps(steps.joinToString("\n"))!!)
          workout = now
          val s = now.steps!!
          // The app tells of a warm-up only while it is the set to do.
          val open = s.open.filter { !it.isWarmup || it.id == s.at }.joinToString(",") { it.id }
          val head = listOf(s.applied, s.idle, s.at.orEmpty(), s.skipped.joinToString(",")).joinToString("/")
          assertEquals("line ${i + 1}", rest, listOf(s.current?.id.orEmpty(), now.restStart, now.restEnd, now.until, head, open).joinToString("|"))
          checked++
        }
        else -> fail(line)
      }
    }
    assertTrue(checked > 800)
  }

  @Test fun aSetOffersBothARestOnlyItsEnd() {
    val now = start + min
    assertEquals(listOf("done a1", "skip a1"), buttons(workout(), now))
    assertEquals("A 1", workoutLine(workout(), now))
    // Partners follow without a rest.
    val half = workout().with(done(1, "a1", now))
    assertEquals(listOf("done b1", "skip b1"), buttons(half, now))
    val resting = half.with(done(2, "b1", now))
    assertEquals(now + 30_000, resting.restEnd)
    assertEquals(listOf("rest $now"), buttons(resting, now))
    assertEquals("휴식 · A 2", workoutLine(resting, now))
    // Its end alone goes on to the next set, and so does the button.
    assertEquals(listOf("done a2", "skip a2"), buttons(resting, resting.restEnd))
    assertEquals("A 2", workoutLine(resting, resting.restEnd))
    assertEquals(listOf("done a2", "skip a2"), buttons(resting.with(press(3, PressKind.REST, "$now")), now))
    // The one of an earlier rest ends nothing.
    assertEquals(resting.restEnd, resting.with(press(3, PressKind.REST, "${now - 1}")).restEnd)
  }

  @Test fun aRestWithoutAnEndCanBeEndedOrWorkedThrough() {
    val now = start + min
    val open = workout().with(listOf(press(1, PressKind.SKIP, "a1"), press(2, PressKind.SKIP, "b1"), press(3, PressKind.SKIP, "a2"), done(4, "c1", now)))
    assertTrue(open.openRest)
    assertEquals(listOf("done a1", "rest $now"), buttons(open, now + min))
    assertEquals("휴식 · A 1", workoutLine(open, now + min))
  }

  @Test fun theLastSetHasNothingToGoOnToAndAfterItThereIsNothingToCheck() {
    val now = start + 9 * min
    val last = workout().with(listOf(done(1, "a1"), done(2, "b1"), done(3, "c1"), press(4, PressKind.REST, "${start + 3 * min}")))
    assertEquals(listOf("done a2"), buttons(last, now))
    val over = last.with(done(5, "a2", now))
    // Its rest runs as in the app.
    assertEquals(listOf("rest $now"), buttons(over, now))
    assertEquals("휴식 · 모든 세트 완료", workoutLine(over, now))
    assertEquals(emptyList<String>(), buttons(over, now + min))
    assertEquals("모든 세트 완료", workoutLine(over, now + min))
  }

  @Test fun whatTheWorkoutHoldsAlreadyIsNotDoneTwice() {
    val presses = listOf(press(1, PressKind.SKIP, "a1"), press(2, PressKind.SKIP, "b1"))
    val here = workout().with(presses)
    assertEquals("a2", here.steps!!.current?.id)
    assertEquals(here, here.with(presses))
    // Sent back by the app with both in it. Another skip of the same set would be a new press.
    val sent = workout(text.replaceFirst("1\t0\t$idle\t\t", "1\t2\t$idle\t\ta1,b1"))
    assertEquals(here, sent.with(presses))
    // Those of another workout are not for this one.
    assertEquals(workout(), workout().with(Press(1, PressKind.DONE, "w0", "a1", start)))
  }

  @Test fun aPressIsKeptUntilTheAppHasItAndHasSentItBack() {
    val presses = listOf(done(1, "a1"), done(2, "b1"), press(3, PressKind.DONE, "x", session = "w0"))
    assertEquals(presses, readPresses(writePresses(presses)))
    assertEquals(presses, unsettled(presses, 0, null))
    // Saved in the app, but what is shown here still comes from before.
    assertEquals(presses.take(2), unsettled(presses, 3, workout()))
    val sent = workout(text.replaceFirst("1\t0\t", "1\t1\t"))
    assertEquals(presses.subList(1, 2), unsettled(presses, 3, sent))
    assertEquals(emptyList<Press>(), unsettled(presses, 3, null))
    // An app without sets sent it: nothing to put them on.
    assertEquals(emptyList<Press>(), unsettled(presses, 3, workout().copy(steps = null)))
  }

  @Test fun damagedOrMissingTextGivesNoButtonsAndNoCrash() {
    for (bad in listOf(null, "", "1", "2\t0\t1\t\t", "1\tx\t1\t\t", "1\t0\t1\t\t\na1", "1\t0\t1\t\t\na1\t0.0\t-5\tA", "1\t0\t1\t\t\n\t0.0\t5\tA"))
      assertNull(bad, parseSteps(bad))
    val old = Workout("w1", "Legs", start, 0L, 0L, start + idle)
    assertEquals(emptyList<WorkoutButton>(), workoutButtons(old, start))
    assertEquals("", workoutFace(old, start)!!.subtitle)
    assertEquals(old, old.with(done(1, "a1")))
    assertEquals(emptyList<Press>(), readPresses(null))
    assertEquals(listOf(done(2, "a1")), readPresses("junk\n1\tfly\tw1\ta1\t5\n" + writePresses(listOf(done(2, "a1"))) + "\n3\tdone\tw1"))
  }

  @Test fun aButtonAnswersOnlyOnceItHasStoodForAMoment() {
    assertFalse(stands(since = 5_000, now = 5_000 + STANDS_MS - 1))
    assertTrue(stands(since = 5_000, now = 5_000 + STANDS_MS))
    // Drawn by an earlier process.
    assertTrue(stands(since = 0, now = 100))
  }
}
