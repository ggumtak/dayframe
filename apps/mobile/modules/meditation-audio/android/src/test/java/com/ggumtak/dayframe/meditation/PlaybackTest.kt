package com.ggumtak.dayframe.meditation

import org.junit.Assert.*
import org.junit.Test

class PlaybackTest {
  @Test(timeout = 1000) fun focusLossBeforeFirstWrite() {
    val playback = Playback(123)
    assertThrows(IllegalStateException::class.java) {
      playback.prime(10) {
        focusChanged(-1) { reason -> assertEquals("focus",reason); playback.stop() }
        playback.submit(it) { _, _ -> throw AssertionError("wrote after cancellation") }
      }
    }
    assertThrows(IllegalStateException::class.java) { playback.prime(10) { fail("mixed after cancellation") } }
    assertEquals(123L,playback.cursor)
  }

  @Test(timeout = 1000) fun focusLossBetweenPartialWrites() {
    val playback = Playback(0)
    var writes = 0
    assertThrows(IllegalStateException::class.java) {
      playback.prime(10) { remaining ->
        playback.submit(remaining) { _, _ ->
          writes++
          focusChanged(-2) { playback.stop() }
          3
        }
      }
    }
    assertEquals(1,writes)
    assertEquals(3L,playback.cursor)
  }

  @Test fun messageSoundsKeepPlayingButCallsAndOtherPlayersStop() {
    val stops = mutableListOf<Int>()
    for (change in listOf(1,-3,-2,-1)) focusChanged(change) { stops.add(change) }
    assertEquals(listOf(-2,-1),stops)
  }

  @Test fun bluetoothLatencyDoesNotCostAFinishedSession() {
    assertEquals(Tick.WAIT,tail(-1,true,0))
    assertEquals(Tick.NATURAL,tail(0,true,60))
    assertEquals(Tick.WAIT,tail(0,true,350))
    assertEquals(Tick.NATURAL,tail(300,true,50))
    assertEquals(Tick.NATURAL,tail(1501,true,900))
    assertEquals(Tick.STALLED,tail(1501,false,900))
  }

  @Test fun stallCreditsOnlyTimeTheWriterWasAlive() {
    assertEquals(600000L,stalledAt(600000,0,50,600000))
    assertEquals(660000L,stalledAt(600000,1000,61000,7200000))
    assertEquals(600000L,stalledAt(600000,1000,900,600000))
    assertEquals(661000L,stalledAt(600000,1000,99000,661000))
  }

  @Test fun clockRoundingNeverEndsBeforeTheMinutesDo() {
    val started = 1766448000000L
    assertEquals(started+600000,finishedAt(started,600000,started+599999))
    assertEquals(started+600000,finishedAt(started,600000,started+590000))
    assertEquals(started+900000,finishedAt(started,600000,started+900000))
    // Every phase of the two clocks, computed as Transport does for a session without a pause.
    for (elapsedPhase in 0L..999L step 37) for (wallPhase in 0L..999L step 41) {
      val anchorMs = 5000L
      fun mono(us: Long) = (anchorMs*1000+elapsedPhase+us)/1000
      fun wall(us: Long) = (started*1000+wallPhase+us)/1000
      val start = wall(300)-(mono(300)-anchorMs)
      val late = 600007250L
      val finished = wall(late)-(mono(late)-finishElapsed(anchorMs,0,600000,mono(late)))
      assertTrue(finishedAt(start,600000,finished) >= start+600000)
    }
  }

  @Test fun minutesOnDiskSurviveTheProcess() {
    assertEquals(3000000L,recovered(0,3000000,3600000))
    assertEquals(1200000L,recovered(1200000,0,3600000))
    assertEquals(1260000L,recovered(1200000,1260000,3600000))
    assertEquals(3600000L,recovered(0,3600400,3600000))
  }

  @Test fun loopFollowsTheRealEndOfTheFile() {
    val rate = 44100
    assertEquals(4410000L,loopEnd(4410000,0,4410000,rate))
    assertEquals(4380000L,loopEnd(4380000,6615,4410000,rate)) // 0.68 s short of the estimate.
    assertNull(loopEnd(6615,6615,4410000,rate))
    assertNull(loopEnd(4395000,4390000,4410000,rate))
  }

  @Test fun importChecksTheRealEndOnlyWhenTheStatedOneIsTooLate() {
    val rate = 44100
    assertEquals(7L*rate,lateStart(80L*rate,8L*rate,rate))
    assertNull(lateStart(80L*rate,4L*rate,rate))
    assertNull(lateStart(80L*rate,80L*rate,rate))
  }

  @Test(timeout = 1000) fun noProgressAbortsAndPartialWritesAdvance() {
    val p = Playback(0)
    assertThrows(IllegalStateException::class.java) { p.prime(5) {} }
    assertThrows(IllegalStateException::class.java) { p.submit(5) { _, _ -> 0 } }
    p.prime(15) { p.submit(minOf(8,it)) { _, left -> minOf(left,3) } }
    assertEquals(15L,p.cursor)
  }

  @Test fun pauseOnPrivateOutputRequiresSameDeviceEvenAfterRestart() {
    assertEquals(42,pausedRoute(42,0))
    assertEquals(42,pausedRoute(42,-1))
    assertEquals(42,pausedRoute(0,42))
    assertEquals(-1,pausedRoute(-1,0))
    for (reason in listOf("user","focus")) {
      assertTrue(needsWarning(reason,42) { it == 99 })
      assertTrue(needsWarning(reason,-1) { true })
      assertFalse(needsWarning(reason,42) { it == 42 })
      assertFalse(needsWarning(reason,0) { false })
    }
    assertTrue(needsWarning("route",42) { true })
  }

  @Test fun finishWhilePausedAndResumedIncludesPauseButNotCallbackDelay() {
    val first = 5000L
    val wall = 1000000000L
    val paused = finishElapsed(null,600000,600000,first+660000)
    val resumed = finishElapsed(first+360000,300000,600000,first+665000)
    for (end in listOf(paused,resumed)) {
      assertEquals(first+660000,end)
      assertFalse(clockChanged(wall,first,wall+660000,end))
      assertTrue(clockChanged(wall,first,wall+660000+3*86400000L,end))
      assertTrue(clockChanged(wall,first,wall-3600000,end))
      assertTrue(clockChanged(wall,-1,wall+660000,end))
    }
  }

  // How far the output is behind the phone's clock, every 50 ms. Returns when it was called stalled, or -1.
  private fun stalls(minutes: Int, writtenAt: Long = Long.MAX_VALUE, lag: (Long) -> Long): Long {
    val stall = Stall()
    for (t in 0L..minutes*60000L step 50) if (stall.check(lag(t),t >= writtenAt)) return t
    return -1
  }
  @Test fun anHourWithSmallTimingErrorsPlaysOn() {
    for (lag in listOf<(Long) -> Long>({ it/5000 }, { -it/5000 }, { it/200 }, { -it/200 }, { it/60000*100 }, { it/20000*100 }, { it/1000%2*200 })) {
      assertEquals(-1L,stalls(60,lag = lag))
    }
    // Every one of the steady ones ends beyond the 0.45 s that used to pause the session.
    assertTrue(3600000/5000 > 450)
  }
  @Test fun anOutputThatStopsIsCaughtEvenAfterAnHourOfErrors() {
    for (before in listOf<(Long) -> Long>({ 0 }, { it/5000 }, { -it/5000 }, { it/60000*100 })) {
      val died = 3000000L
      val caught = stalls(60) { if (it < died) before(it) else before(died)+it-died }
      assertTrue("$caught",caught in died+500..died+1600)
      // Hardly moving is no better.
      assertTrue(stalls(60) { if (it < died) before(it) else before(died)+(it-died)*8/10 } in died+500..died+2500)
    }
  }
  @Test fun aFastOutputThatRunsEmptyAtTheEndIsNotStalled() {
    // 0.5 % fast: everything is written and played 0.9 s early, and then the position stands still.
    val total = 180000L
    val lag = { t: Long -> t-minOf(total,t*1005/1000) }
    assertEquals(-1L,stalls(3,total*1000/1005-300,lag))
    // A jump at the very end, as an empty output reports it, is what the mark is for.
    val jump = { t: Long -> if (t < total-2000) 0L else 900L }
    assertTrue(stalls(3,Long.MAX_VALUE,jump) > 0)
    assertEquals(-1L,stalls(3,total-2100,jump))
  }
}
