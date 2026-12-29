package com.ggumtak.dayframe.resolution

import java.util.Calendar
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WallRulesTest {
  /** About what the 명조 measures: a syllable is one wide, a space or a full stop a third. */
  private val measure = { line: String -> line.sumOf { if (it.code >= 0x3000) 0.97 else if (it == ' ' || it == '.' || it == ',') 0.32 else 0.55 }.toFloat() }
  private val phone = 19.5f / 9
  private val seoul = TimeZone.getTimeZone("Asia/Seoul")

  private fun at(zone: TimeZone, day: Int, hour: Int, minute: Int = 0) = Calendar.getInstance(zone).apply {
    clear(); set(2026, Calendar.DECEMBER, day, hour, minute)
  }.timeInMillis

  @Test fun shortTextStaysOnOneLine() = assertEquals(listOf("천천히, 끝까지."), WallRules.fit("천천히, 끝까지.", phone, measure).lines)

  @Test fun breaksAfterASentence() =
    assertEquals(listOf("오늘 할 일은 오늘.", "나머지는 내일로 둔다."), WallRules.fit("오늘 할 일은 오늘. 나머지는 내일로 둔다.", phone, measure).lines)

  @Test fun neverLeavesOneShortWordAlone() {
    val lines = WallRules.lines("작은 일이라도 시작한 것은 끝을 보고 자리에서 일어난다", 12f, measure)
    assertTrue(lines.toString(), lines.last().length > 5)
    assertEquals("작은 일이라도 시작한 것은 끝을 보고 자리에서 일어난다", lines.joinToString(" "))
  }

  @Test fun keepsTheOwnersLineBreaks() = assertEquals(listOf("하나", "둘 셋"), WallRules.lines("하나\n\n 둘  셋 ", 12f, measure))

  @Test fun longerTextGetsSmallerAndStaysInItsPlace() {
    val short = WallRules.fit("천천히, 끝까지.", phone, measure)
    val long = WallRules.fit("말이 길어질 때는 한 번 멈추고 무엇을 지키려는지 떠올린다. ".repeat(4), phone, measure)
    assertTrue(long.size < short.size)
    assertTrue(long.lines.size * long.size * WallRules.LINE_HEIGHT <= 0.28f * phone)
    assertTrue(long.lines.none { it.endsWith("…") })
  }

  @Test fun aVeryLongTextEndsInAnEllipsis() {
    val setting = WallRules.fit("가나다라 마바사 ".repeat(250), phone, measure)
    assertTrue(setting.lines.last().endsWith("…"))
    assertTrue(setting.lines.all { measure(it) <= 0.76f / setting.size + 0.01f })
    assertTrue(setting.lines.size * setting.size * WallRules.LINE_HEIGHT <= 0.28f * phone)
  }

  @Test fun cutsAWordNoLineCanHoldBetweenWholeCharacters() {
    val lines = WallRules.lines("🙂".repeat(40), 5f) { it.codePointCount(0, it.length).toFloat() }
    assertEquals(8, lines.size)
    assertTrue(lines.all { it.length == 10 })
  }

  @Test fun theLightMovesALittleEveryDay() {
    for (day in 20_000L..20_400L) {
      val today = WallRules.light(day)
      assertNotEquals(today, WallRules.light(day + 1))
      assertTrue(Math.abs(today.x) <= 0.035f && Math.abs(today.y) <= 0.022f && today.warmth in 0f..1f)
    }
  }

  @Test fun aPictureLastsFromFiveToFive() {
    val day = WallRules.pictureDay(at(seoul, 29, 5), seoul)
    assertEquals(day, WallRules.pictureDay(at(seoul, 30, 4, 59), seoul))
    assertEquals(day + 1, WallRules.pictureDay(at(seoul, 30, 5), seoul))
  }

  @Test fun theNextHourIsAlwaysAhead() {
    assertEquals(at(seoul, 29, 21), WallRules.next(at(seoul, 29, 20, 59), 21, seoul))
    assertEquals(at(seoul, 30, 21), WallRules.next(at(seoul, 29, 21), 21, seoul))
    assertEquals(at(seoul, 30, 0), WallRules.next(at(seoul, 29, 21), 0, seoul))
  }

  @Test fun sharedLinksKeepTheirName() {
    assertEquals("영상 제목\nhttps://youtu.be/x", Shared.textOf("영상 제목", " https://youtu.be/x "))
    assertEquals("문장 하나", Shared.textOf("앱 이름", "문장 하나"))
    assertEquals("제목만", Shared.textOf("제목만", null))
    assertNull(Shared.textOf(" ", ""))
    // Never cut here: the capture screen does, and says so.
    assertEquals(300_000, Shared.textOf(null, "가".repeat(300_000))!!.length)
  }

  @Test fun onlyAKnownAndEqualNumberIsOurs() {
    assertTrue(WallRules.mine(7, 7))
    assertFalse(WallRules.mine(7, 8))
    assertFalse(WallRules.mine(7, null))
    assertFalse(WallRules.mine(7, -1))
    for (unknown in intArrayOf(0, -1)) assertFalse(WallRules.mine(unknown, unknown))
  }

  @Test fun aRefusedPictureIsTriedThreeTimesMoreAndThenTheNextMorning() {
    val now = at(seoul, 29, 9)
    val gaps = (1..3).map { WallRules.retryAt(it, now, seoul) - now }
    assertEquals(listOf(5L, 30L, 120L).map { it * 60_000 }, gaps)
    for (failed in 4..6) assertEquals(at(seoul, 30, 5), WallRules.retryAt(failed, now, seoul))
  }

  @Test fun onlyTheRefusedPictureWaits() {
    val now = at(seoul, 29, 9)
    val later = at(seoul, 30, 5)
    assertEquals(later, WallRules.heldUntil("wall 1 가", "wall 1 가", later, now))
    assertEquals(0L, WallRules.heldUntil("wall 1 가", "wall 2 가", later, now))
    assertEquals(0L, WallRules.heldUntil(null, "wall 1 가", 0, now))
    assertEquals(0L, WallRules.heldUntil("wall 1 가", "wall 1 가", now, now))
    // The clock was set back by days.
    assertEquals(0L, WallRules.heldUntil("wall 1 가", "wall 1 가", later, at(seoul, 20, 9)))
  }

  private fun due(wall: Wall, wanted: String, now: Long) = WallRules.nextDrawing(wall, wanted, now, seoul)?.minus(now)?.div(60_000)

  @Test fun aSentenceTakenBackLeavesThePicture() {
    val day = WallRules.pictureDay(at(seoul, 29, 9), seoul)
    for (photo in listOf(null, 1234L)) for (on in listOf(true, false)) {
      val drawn = WallRules.name("하나\n둘 셋", photo, day)
      assertEquals("하나\n둘 셋", WallRules.sentence(drawn))
      val none = WallRules.name(null, photo, day)
      assertNull(WallRules.sentence(none))
      val left = Wall(on = on, photo = photo != null, drawn = drawn, id = 7)
      assertTrue(WallRules.outdated(left, none))
      // Nothing is written there any more: neither the light nor the photo is drawn again for its own sake.
      val bare = left.copy(drawn = none)
      assertFalse(WallRules.outdated(bare, WallRules.name(null, photo, day + 1)))
      assertNull(WallRules.nextDrawing(bare, none, at(seoul, 29, 9), seoul))
    }
    // No picture, or one of which nothing is known.
    assertFalse(WallRules.outdated(Wall(on = true), WallRules.name(null, null, day)))
  }

  @Test fun switchedOffOnlyASentenceTakenBackIsStillDrawn() {
    val stopped = Wall(text = "둘", drawn = "wall 1 하나", id = 7)
    assertFalse(WallRules.outdated(stopped, "wall 1 둘"))
    assertNull(WallRules.nextDrawing(stopped, "wall 1 둘", at(seoul, 29, 9), seoul))
    assertTrue(WallRules.outdated(stopped.copy(on = true), "wall 1 둘"))
  }

  @Test fun aRefusedPhotoIsTriedAgainAndOtherwiseStaysAsItIs() {
    val now = at(seoul, 29, 9)
    val up = Wall(on = true, text = "가", photo = true, drawn = "photo 5 가", id = 7)
    assertNull(WallRules.nextDrawing(up, "photo 5 가", now, seoul))
    var refused = up.copy(text = "나")
    assertEquals(1L, due(refused, "photo 5 나", now))
    val waits = (1..6).map { failed ->
      refused = refused.copy(tried = "photo 5 나", failed = failed, retryAt = WallRules.retryAt(failed, now, seoul))
      assertTrue(WallRules.refused(refused, "photo 5 나"))
      due(refused, "photo 5 나", now)
    }
    assertEquals(listOf<Long?>(5, 30, 120, 20 * 60, 20 * 60, 20 * 60), waits)
    assertFalse(WallRules.refused(up, "photo 5 가"))
    // The wall is due the next morning, for its light.
    assertEquals(20L * 60, due(Wall(on = true, text = "가", drawn = "wall 1 가", id = 7), "wall 1 가", now))
  }

  @Test fun aPhotoOnlyLookedAtIsNeverPutUp() {
    // The wall is up, switched off, and a photo was picked since but not applied. The last 다짐 is taken back.
    val wall = Wall(photo = true, drawn = "wall 1 가", id = 7)
    assertNull(WallRules.background(wall, 5L))
    // The same with a photo up: only that very one, not another picked over it.
    val photo = wall.copy(photo = false, drawn = "photo 5 가")
    assertEquals(5L, WallRules.background(photo, 5L))
    for (other in listOf(6L, 55L, null)) assertNull(WallRules.background(photo, other))
    // While a 다짐 stands, or the changes are on, what was chosen counts.
    for (chosen in listOf(wall.copy(text = "가"), wall.copy(on = true))) {
      assertEquals(5L, WallRules.background(chosen, 5L))
      assertNull(WallRules.background(chosen.copy(photo = false), 5L))
      assertNull(WallRules.background(chosen, null))
    }
  }

  @Test fun thePictureAndroidKeepsRefusingIsLeftAfterAWeek() {
    var now = at(seoul, 20, 9)
    var wall = Wall(on = true, text = "나", photo = true, drawn = "photo 5 가", id = 7)
    var tries = 0
    while (true) {
      val next = WallRules.nextDrawing(wall, "photo 5 나", now, seoul) ?: break
      assertFalse(WallRules.gaveUp(wall, "photo 5 나"))
      tries++
      assertTrue("$tries tries", tries < 20)
      now = next
      wall = wall.copy(tried = "photo 5 나", failed = tries, retryAt = WallRules.retryAt(tries, now, seoul))
    }
    assertEquals(at(seoul, 27, 5), now)
    // The app goes on saying that it did not work, and another picture is tried at once.
    assertTrue(WallRules.gaveUp(wall, "photo 5 나") && WallRules.refused(wall, "photo 5 나"))
    assertFalse(WallRules.gaveUp(wall, "photo 6 나"))
    assertEquals(1L, due(wall, "photo 5 다", now))
    // The wall has new light every morning, which is another picture.
    assertEquals(24L * 60, due(wall.copy(tried = "wall 1 나"), "wall 1 나", now))
  }

  @Test fun aTurnWhoseAlarmIsLateCountsAsCome() {
    val turn = at(seoul, 29, 21)
    assertTrue(WallRules.passed(turn, at(seoul, 29, 21, 1)))
    assertTrue(WallRules.passed(turn, turn))
    assertFalse(WallRules.passed(turn, turn - 1))
    assertFalse(WallRules.passed(0, turn))
  }

  @Test fun aPhotoIsNeverReadLargerThanTheBudget() {
    fun pixels(w: Int, h: Int, screenW: Int = 1080, screenH: Int = 2400): Long {
      val step = WallRules.sample(w, h, screenW, screenH)
      assertEquals(step, Integer.highestOneBit(step))
      return ((w + step - 1L) / step) * ((h + step - 1L) / step)
    }
    for ((w, h) in listOf(24_000 to 2_000, 2_000 to 60_000, 16_320 to 12_240, 4_096 to 4_097, 65_535 to 65_535, 1 to 1))
      assertTrue("$w x $h", pixels(w, h) <= WallRules.MAX_PIXELS)
    // A usual photo keeps all the screen can show, and a small preview takes little.
    assertEquals(1, WallRules.sample(4_000, 3_000, 1080, 2400))
    assertEquals(2, WallRules.sample(8_160, 6_120, 1080, 2400))
    assertTrue(pixels(1080, 2400, 540, 1200) <= 540L * 1200)
  }

  @Test fun thePartKeptHasTheScreensShape() {
    assertEquals(Area(11_550, 0, 900, 2_000), WallRules.middle(24_000, 2_000, 1080, 2400))
    assertEquals(Area(0, 28_889, 1_000, 2_222), WallRules.middle(1_000, 60_000, 1080, 2400))
    assertEquals(Area(0, 0, 1080, 2400), WallRules.middle(1080, 2400, 1080, 2400))
  }

  @Test fun aShareBelongsToWhoWasSignedInWhenItCame() {
    val mixed = Shares().plus("1", "아무도")!!.signedIn("A").plus("2", "가")!!.signedOut().plus("3", "그 뒤")!!
    // B gets what came while nobody was signed in, and never A's.
    val b = mixed.signedIn("B")
    assertEquals(listOf("3"), b.of("B").map { it.id })
    assertEquals(listOf("1", "2"), b.signedOut().signedIn("A").of("A").map { it.id })
  }

  @Test fun aShareLeavesByItsNumberOnly() {
    val two = Shares("A").plus("1", "같은 글")!!.plus("2", "같은 글")!!
    assertEquals(listOf("2"), two.without(listOf("1", "9")).of("A").map { it.id })
    assertEquals("A", two.without(listOf("1", "2")).account)
  }

  @Test fun aFullListRefusesTheNewShareAndKeepsTheOld() {
    var shares = Shares("A")
    repeat(Shares.MAX_WAITING) { shares = shares.plus("$it", "글")!! }
    assertNull(shares.plus("more", "글"))
    assertEquals(Shares.MAX_WAITING, shares.of("A").size)
    val long = Shares("A").plus("1", "가".repeat(Shares.MAX_CHARS - 1))!!
    assertNull(long.plus("2", "가나"))
    assertEquals(2, long.plus("2", "가")!!.texts.size)
  }
}
