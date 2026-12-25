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

  @Test fun thePillComesBackUnlessItWasDraggedAwayInThisSession() {
    assertTrue(pillReturns("s1", dismissed = ""))
    assertTrue(pillReturns("s2", dismissed = "s1"))
    assertFalse(pillReturns("s1", dismissed = "s1"))
    // Shown by app code that did not name its session yet.
    assertFalse(pillReturns("", dismissed = ""))
  }
}
