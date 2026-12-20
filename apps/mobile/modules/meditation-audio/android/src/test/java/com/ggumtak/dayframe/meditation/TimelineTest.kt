package com.ggumtak.dayframe.meditation

import org.junit.Assert.*
import org.junit.Test

class TimelineTest {
  private val r = RATE
  private val minute = 60L*r
  private fun timeline(interval: Int = 5, end: Boolean = true, gain: Double = 1.0) =
    Timeline(r, interval, end, ShortArray(5*r/2) { 12000 }, ShortArray(9*r/2) { 16000 }, 1.0, gain)
  @Test fun assetLengthsAtEveryPlaybackRate() {
    for (rate in listOf(RATE,32000,44100,48000)) {
      assertEquals(rate * 48, outputFrames(1152000, rate))
      assertEquals(rate * 9 / 2, outputFrames(108000, rate))
      assertEquals(rate * 5 / 2, outputFrames(60000, rate))
    }
  }
  @Test fun acceleratedThreeMinuteStream() {
    val t = timeline(1)
    val attacks = mutableListOf<Long>()
    var previous = 0
    for (f in 0L..(3*minute+r)) {
      val sample = t.mix(f,3*minute,0).toInt()
      if (previous == 0 && sample > 0) attacks.add(f)
      if (f >= 3*minute-1) assertEquals(0,sample)
      previous = sample
    }
    assertEquals(listOf(minute,2*minute,3*minute-108000), attacks)
  }
  @Test fun exactStrikesAndSilence() {
    val t = timeline()
    for (duration in listOf(1, 10, 15, 180)) {
      val end = minute*duration
      for (i in 1 until duration) {
        assertEquals(0, t.mix(i*minute-1,end,0).toInt())
        assertEquals(if (i%5 == 0) 12000 else 0, t.mix(i*minute,end,0).toInt())
      }
      assertEquals(0,t.mix(end-108001,end,0).toInt())
      assertEquals(16000,t.mix(end-108000,end,0).toInt())
      for (f in listOf(0L,end-1,end,end+1)) assertEquals(0,t.mix(f,end,30000).toInt())
    }
  }
  @Test fun noBellsGainAndPauseInsideStrike() {
    assertEquals(12000,timeline().mix(5*minute+r,10*minute,0).toInt())
    assertEquals(0,timeline().mix(5*minute+3*r,10*minute,0).toInt())
    assertEquals(3500,timeline().mix(5*minute,10*minute,10000).toInt()-12000)
    assertEquals(10000,timeline(gain=0.0).mix(5*minute,10*minute,10000).toInt())
    assertEquals(0,timeline(0,false).mix(10*minute-r,10*minute,0).toInt())
    assertEquals(0,timeline(10,false).mix(5*minute,10*minute,0).toInt())
    assertEquals(32767,timeline().mix(10*minute-108000,10*minute,32767).toInt())
  }
  @Test fun extensionRebootAndStaleCommands() {
    assertTrue(canExtend(600000,480000,300))
    assertFalse(canExtend(600000,593700,300))
    assertFalse(canExtend(MAX_MS,0,300))
    assertEquals(12000,timeline().mix(10*minute,15*minute,0).toInt())
    assertFalse(canResume(3,4,100,0))
    assertFalse(canResume(-1,-1,100,0))
    assertFalse(canResume(3,3,100,100))
    assertFalse(accepts("a",2,"a",1))
    assertFalse(accepts("a",2,"b",2))
  }
}
