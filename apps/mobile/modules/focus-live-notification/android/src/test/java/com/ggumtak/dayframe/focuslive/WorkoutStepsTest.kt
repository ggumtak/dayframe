package com.ggumtak.dayframe.focuslive

import org.junit.Assert.*
import org.junit.Test

class WorkoutStepsTest {
  private val min = 60_000L
  private val start = 1_000_000_000_000L
  private val idle = 360 * min
  /** a1 and b1 are partners, then a2 alone, then c1 with a rest without an end. */
  private val text = "1\t0\t$idle\t\t\na1\t0.0\t10\tpa1\tA 1\nb1\t0.0\t30\tpb1\tB 1\na2\t0.1\t20\tpa2\tA 2\nc1\t1.0\t0\tpc1\tC 1"
  private fun workout(steps: String = text) = Workout("w1", "Legs", start, 0L, 0L, start + idle, parseSteps(steps)!!)
  private fun press(n: Long, kind: PressKind, key: String, at: Long = start + n * min, session: String = "w1", print: String = "p$key") =
    Press(n, kind, session, key, print, at)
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
        'P' -> workout = workout!!.with(readPresses(rest + "\t0").single())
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

  @Test fun pressesGoByTheirNumbersWhateverTheClockSaid() {
    val late = start + 120 * min
    val first = workout().with(listOf(press(1, PressKind.SKIP, "a1"), press(2, PressKind.SKIP, "b1"), done(3, "a2", late)))
    assertEquals(late + 20_000, first.restEnd)
    // An hour back: the rest is one from now, and the workout is not forgotten earlier for it.
    val now = late - 60 * min
    val next = first.with(done(4, "c1", now))
    assertEquals(listOf(now, 0L, late + idle), listOf(next.restStart, next.restEnd, next.until))
    assertEquals(listOf("a1", "b1"), next.steps!!.open.map { it.id })
    // A set that is not the one to do any more is skipped all the same: it was when the button was pressed.
    val picked = workout(text.replaceFirst("1\t0\t$idle\t\t", "1\t0\t$idle\tc1\t")).with(press(1, PressKind.SKIP, "a1"))
    assertEquals(listOf("c1", listOf("a1")), listOf(picked.steps!!.current?.id, picked.steps.skipped))
  }

  @Test fun anAppThatCannotReadItsSetsLeavesTheRestThatWasPressed() {
    val now = start + min
    val sent = workout().copy(restStart = now, restEnd = now + 90_000, until = now + idle)
    val skip = press(1, PressKind.REST, "$now")
    val shown = sent.with(skip)
    val bare = sent.copy(steps = null)
    // The rest that was ended does not come back, one that was begun stays, and that also the next time it is sent.
    assertEquals(0L, bare.over(shown, listOf(skip)).restEnd)
    val check = listOf(done(1, "a1", now), done(2, "b1", now))
    val rests = workout().with(check)
    val kept = workout().copy(steps = null).over(rests, check)
    assertEquals(listOf(now, now + 30_000, now + idle), listOf(kept.restStart, kept.restEnd, kept.until))
    assertEquals(emptyList<WorkoutButton>(), workoutButtons(kept, now))
    assertEquals(kept, workout().copy(steps = null).over(kept, check))
    // With its sets, or once it has the presses, the app knows best. So it does of another workout.
    assertEquals(sent, sent.over(shown, listOf(skip)))
    assertEquals(bare, bare.over(shown, listOf(skip.copy(answered = true))))
    assertEquals(bare, bare.over(shown, emptyList()))
    assertEquals(bare, bare.over(shown.copy(session = "w0"), listOf(skip)))
    assertEquals(bare, bare.over(null, listOf(skip)))
  }

  @Test fun aWorkoutWhoseLastExerciseWasDeletedIsNoOneThatCouldNotBeRead() {
    val now = start + min
    val check = listOf(done(1, "a1", now), done(2, "b1", now))
    val rests = workout().with(check)
    // Neither the rest nor its alert stays, though the app has not answered the presses yet.
    val empty = workout("0\t0\t$idle\t\t")
    val next = empty.over(rests, check).with(check)
    assertEquals(listOf(0L, 0L), listOf(next.restStart, next.restEnd))
    assertEquals(listOf("", emptyList<WorkoutButton>()), listOf(workoutLine(next, now), workoutButtons(next, now)))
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
    assertEquals(workout(), workout().with(press(1, PressKind.DONE, "a1", session = "w0")))
  }

  @Test fun aPressIsKeptUntilTheAppHasItAndHasSentItBack() {
    val presses = listOf(done(1, "a1"), done(2, "b1"), press(3, PressKind.DONE, "x", session = "w0"))
    assertEquals(presses, readPresses(writePresses(presses)))
    assertEquals(presses, unsettled(presses, null))
    // Saved in the app, but what is shown here still comes from before.
    val answered = presses.map { it.copy(answered = true) }
    assertEquals(answered, readPresses(writePresses(answered)))
    assertEquals(answered.take(2), unsettled(answered, workout()))
    val sent = workout(text.replaceFirst("1\t0\t", "1\t1\t"))
    assertEquals(answered.subList(1, 2), unsettled(answered, sent))
    assertEquals(emptyList<Press>(), unsettled(answered, null))
    // An app without sets sent it: nothing to put them on.
    assertEquals(emptyList<Press>(), unsettled(answered, workout().copy(steps = null)))
    // One of another account waits for it, whatever came later and was answered.
    assertEquals(presses.take(1), unsettled(presses.take(1) + answered.drop(1), null))
  }

  @Test fun aButtonIsForItsExerciseWhateverItsNumbers() {
    val now = start + min
    val before = workoutButtons(workout(), now)
    val swapped = workout(text.replace("pa1\tA 1", "px\tX 1"))
    assertEquals(2, before.size)
    for (button in before) {
      assertEquals(button, namedButton(button.kind, button.name))
      assertFalse(button in workoutButtons(swapped, now))
      // Pressed before the change, it is used up and does nothing.
      val after = swapped.with(press(1, button.kind, button.key, now, print = button.print))
      assertEquals(swapped.copy(steps = swapped.steps!!.copy(applied = 1)), after)
    }
    // Its numbers typed anew in the app, it is still for that set, and the rest runs on.
    val typed = workout(text.replace("A 1", "A 25").replace("b1\t0.0", "b1\t0.1"))
    assertEquals(before, workoutButtons(typed, now))
    val done = typed.with(press(1, PressKind.DONE, "a1", now, print = before[0].print))
    assertEquals(listOf(false, now + 10_000), listOf(done.steps!!.open.any { it.id == "a1" }, done.restEnd))
    // One skipped since comes round again by a button of its own.
    val again = workout().with(press(1, PressKind.SKIP, "a1"))
    assertEquals(again.copy(steps = again.steps!!.copy(applied = 2)), again.with(done(2, "a1", now)))
    assertFalse(again.with(press(2, PressKind.DONE, "a1", now, print = "pa1*")).steps!!.open.any { it.id == "a1" })
    assertEquals(WorkoutButton(PressKind.REST, "5"), namedButton(PressKind.REST, WorkoutButton(PressKind.REST, "5").name))
  }

  @Test fun noTwoPressesHaveTheSameNumberWhateverWasLost() {
    val first = workout().with(done(start + 5, "a1"))
    assertEquals(start + 6, nextPress(start + 5, emptyList(), workout(), start))
    // The count is gone: the presses still there and the workout know.
    assertEquals(start + 6, nextPress(0, listOf(done(start + 5, "a1"), done(start + 2, "b1")), workout(), start))
    assertEquals(start + 6, nextPress(0, emptyList(), first, start))
    // All of it is gone.
    assertEquals(start + 9, nextPress(0, emptyList(), workout(), start + 9))
  }

  @Test fun anIdMayHoldAnyCharacter() {
    val odd = "a\tb\nc,d%2ce#p3:x"
    val steps = workout("1\t0\t$idle\t${packed(odd)}\tb1,${packed(odd)}\n${packed(odd)}\t0.0\t10\tp\tA 1\nb1\t0.0\t30\tpb1\tB 1")
    assertEquals(odd, steps.steps!!.current?.id)
    assertEquals(listOf("b1", odd), steps.steps.skipped)
    val button = workoutButtons(steps, start).first()
    assertEquals(button, namedButton(PressKind.DONE, button.name))
    val press = press(1, PressKind.DONE, odd, session = "me $odd", print = "p*")
    assertEquals(listOf(press), readPresses(writePresses(listOf(press))))
    assertEquals(listOf("b1"), steps.with(press.copy(session = "w1")).steps!!.open.map { it.id })
  }

  @Test fun damagedOrMissingTextGivesNoButtonsAndNoCrash() {
    for (bad in listOf(null, "", "1", "2\t0\t1\t\t", "1\tx\t1\t\t", "1\t0\t1\t\t\na1", "1\t0\t1\t\t\na1\t0.0\t-5\tp\tA", "1\t0\t1\t\t\n\t0.0\t5\tp\tA", "1\t0\t1\t\t\na1\t0.0\t5\tA"))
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
