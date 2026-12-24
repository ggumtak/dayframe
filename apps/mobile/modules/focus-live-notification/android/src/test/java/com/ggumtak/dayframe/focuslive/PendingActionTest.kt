package com.ggumtak.dayframe.focuslive

import org.junit.Assert.*
import org.junit.Test

class PendingActionTest {
  private var disk: String? = null
  private var full = false
  private fun open() = PendingAction({ disk }) { check(!full); disk = it }

  @Test fun aTapIsAnsweredOnceByItsOwnSession() {
    open().save("pause", "s1", 1_000)
    // The app was stopped in between and has just started again.
    assertEquals(Tap("pause", 1_000), open().take("s1", 5_000))
    assertNull(open().take("s1", 5_001))
  }

  @Test fun anotherSessionNeverGetsIt() {
    open().save("stop", "s1", 1_000)
    assertNull(open().take("s2", 2_000))
    assertNull(open().take("", 2_000))
    assertEquals(Tap("stop", 1_000), open().take("s1", 3_000))
  }

  @Test fun anOldTapIsDropped() {
    open().save("pause", "s1", 1_000)
    assertNull(open().take("s1", 1_000 + PendingAction.FRESH_MS))
    assertNull(disk)
    // The clock was set back.
    open().save("pause", "s1", 9_000)
    assertNull(open().take("s1", 8_000))
    assertNull(disk)
  }

  @Test fun theLastTapWinsAndOneWithoutASessionIsNotKept() {
    open().save("extend5", "s1", 1_000)
    open().save("extend5", "s1", 1_100)
    open().save("stop", "rest:1|2", 1_200)
    assertNull(open().take("s1", 2_000))
    open().save("pause", "", 2_000)
    assertNull(disk)
  }

  @Test fun oneThatCannotBeTakenOffTheDiskIsNotApplied() {
    open().save("extend5", "s1", 1_000)
    full = true
    assertThrows(IllegalStateException::class.java) { open().take("s1", 2_000) }
  }
}
