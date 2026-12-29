package com.ggumtak.dayframe.resolution

import java.util.Calendar
import java.util.TimeZone
import org.junit.Assert.assertEquals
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
    assertEquals(19_999, Shared.textOf(null, "가".repeat(19_999) + "🙂")!!.length)
  }
}
