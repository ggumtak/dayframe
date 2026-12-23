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
  private fun fading(interval: Int = 5, fade: Int = 4, from: Long = 0) =
    Timeline(r,interval,true,ShortArray(5*r/2) { 12000 },ShortArray(9*r/2) { 16000 },1.0,1.0,fade,from)

  @Test fun theBackgroundPlaysFourMinutesFadesEvenlyAndStaysSilent() {
    val t = fading(0)
    for (second in 1 until 595) {
      val gain = t.mix(second*r.toLong(),10*minute,10000)/10000.0
      val left = (360-second)/120.0
      assertEquals("second $second",if (second <= 240) 1.0 else if (second >= 360) 0.0 else left*left,gain,.0001)
    }
    // No step anywhere: two neighbouring frames never differ by more than the sound itself does.
    var before = 10000
    for (f in 4*minute-r..6*minute+r) {
      val value = t.mix(f,10*minute,10000).toInt()
      assertTrue(value in before-1..before)
      before = value
    }
    for (f in 6*minute..10*minute-9*r/2-1) assertEquals(0,t.mix(f,10*minute,32767).toInt())
    assertEquals(Long.MAX_VALUE,silentAfter(0))
    assertEquals(10000,fading(0,0).mix(100*minute,180*minute,10000).toInt())
  }
  @Test fun bellsKeepTheTimeInSilenceWithoutAStart() {
    val t = fading(3)
    for (at in 1 until 30) {
      val heard = (0 until r).maxOf { t.mix(at*minute+it,30*minute,0).toInt() }
      assertEquals("minute $at",when { at%3 != 0 -> 0; at < 5 -> 12000; else -> 7200 },heard)
    }
    // The first 10 ms, where the files are already at full level, stay soft. So does the closing bell.
    assertTrue((0 until r/100).maxOf { t.mix(9*minute+it,30*minute,0).toInt() } < 400)
    assertTrue(t.mix(30*minute-9*r/2,30*minute,0) == 0.toShort())
    assertEquals(9600,t.mix(30*minute-2*r,30*minute,0).toInt())
  }
  @Test fun shortExtendedAndPausedSessionsKeepTheirPlace() {
    // Too short to fade, and too short to finish the fade: only the closing six seconds of every session.
    for (total in listOf(1,3,4)) assertEquals(10000,fading(0).mix(total*minute-7*r,total*minute,10000).toInt())
    assertEquals(3117,fading(0).mix(5*minute-7*r,5*minute,10000).toInt(),1) // 67 of 120 seconds left, squared.
    // +5 before, in and after the fade gives the same frames as a session that was that long from the start.
    for (f in listOf(2*minute,5*minute,7*minute+r)) assertEquals(fading().mix(f,15*minute,10000),fading().mix(f,10*minute,10000))
    // Continues with the level of that place, entering over 0.1 s.
    for (at in listOf(2*minute,5*minute,7*minute)) {
      val t = fading(0,4,at)
      assertEquals(0,t.mix(at,10*minute,10000).toInt())
      assertEquals(fading(0).mix(at+r,10*minute,10000),t.mix(at+r,10*minute,10000))
    }
  }
  @Test fun aNewIntervalCountsFromTheStartAndNeverCutsOrRepeatsABell() {
    fun strikes(change: Long, to: Int): List<Long> {
      val t = fading(5,0)
      val found = mutableListOf<Long>()
      var before = 0
      for (f in 0L until 20*minute) {
        if (f == change) t.interval = to
        val value = t.mix(f,30*minute,0).toInt()
        if (before == 0 && value > 0) found.add(f)
        if (before == 12000 && value == 0) assertEquals(5L*r/2,f-found.last())
        before = value
      }
      return found
    }
    assertEquals(listOf(5L,7,14).map { it*minute },strikes(5*minute+r,7))
    // The place of a new bell is already ringing time: it is left out instead of starting in the middle.
    assertEquals(listOf(5L,9,12,15,18).map { it*minute },strikes(6*minute+r,3))
    assertEquals(listOf(5L).map { it*minute },strikes(5*minute+10,0))
  }
  private fun assertEquals(expected: Int, actual: Int, within: Int) = assertTrue("$actual",kotlin.math.abs(expected-actual) <= within)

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

  @Test fun soundsKeepTheirPitchAndLengthAtEveryRateOfImportedMusic() {
    val tone = java.nio.ShortBuffer.wrap(ShortArray(10*RATE) { (10000*kotlin.math.sin(2*Math.PI*300*it/RATE)).toInt().toShort() })
    assertTrue(RATES.containsAll(listOf(22050,24000)))
    for (rate in RATES) {
      val out = converted(tone,rate)
      assertEquals(10*rate,out.size)
      assertEquals(3000.0,(1 until out.size).count { out[it-1] < 0 && out[it] >= 0 }.toDouble(),2.0)
      assertEquals(10000.0,out.maxOf { it.toInt() }.toDouble(),20.0)
    }
    assertArrayEquals(tone.array(),converted(tone,RATE))
  }
}
