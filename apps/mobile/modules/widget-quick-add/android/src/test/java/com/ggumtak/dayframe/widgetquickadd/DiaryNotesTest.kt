package com.ggumtak.dayframe.widgetquickadd

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DiaryNotesTest {
  private fun note(id: String, owner: String?, text: String = "글") = DiaryNote(id, text, 0, "Asia/Seoul", owner)
  /** As src/features/diary/diary.test.ts has it for the app's own button. */
  private fun timed(text: String, at: Int = text.length) = text.substring(0, at) + timeSnippet(text.substring(0, at), "10:00") + text.substring(at)

  @Test fun theTimeIsALineOfItsOwnAsInTheApp() {
    assertEquals("10:00\n", timed(""))
    assertEquals("첫 줄\n\n10:00\n", timed("첫 줄"))
    assertEquals("첫 줄\n\n10:00\n", timed("첫 줄\n"))
    assertEquals("첫 줄\n\n10:00\n", timed("첫 줄\n\n"))
    assertEquals("abc\n\n10:00\nghi", timed("abcghi", 3))
  }

  @Test fun aHalfWrittenTextStaysUntilItIsSavedOrEmptied() {
    val pad = DiaryPad("A").withDraft("A", "쓰다 만 글")
    assertEquals("쓰다 만 글", pad.draft("A"))
    assertEquals("", pad.saved(note("1", "A", "쓰다 만 글"))!!.draft("A"))
    assertEquals(DiaryPad("A"), pad.withDraft("A", " \n"))
  }

  @Test fun everyAccountKeepsItsOwn() {
    val pad = DiaryPad("A").withDraft("A", "가").saved(note("1", "A"))!!.withDraft("A", "가의 새 글").signedOut()
      .withDraft(null, "아무도").saved(note("2", null))!!.withDraft(null, "그 뒤")
    val other = pad.signedIn("B")
    assertEquals(listOf("2"), other.of("B").map { it.id })
    assertEquals("그 뒤", other.draft("B"))
    assertEquals("", other.draft(null))
    val back = other.signedOut().signedIn("A")
    assertEquals(listOf("1"), back.of("A").map { it.id })
    assertEquals("가의 새 글", back.draft("A"))
    assertEquals(back, back.signedIn("A"))
    assertEquals("가의 새 글\n\n나중", back.signedOut().withDraft(null, "나중").signedIn("A").draft("A"))
  }

  @Test fun aWindowOfNobodyGoesOnInTheAccountThatSignedInMeanwhile() {
    val pad = DiaryPad().withDraft("A", "가의 글").filed(null, "", "abc").signedIn("A")
    assertEquals("가의 글\n\nabc", pad.draft("A"))
    val more = pad.filed(null, "abc", "abcdef")
    assertEquals("가의 글\n\nabcdef", more.draft("A"))
    assertEquals("", more.draft(null))
    val saved = more.saved(note("1", null, "abcdefg"), "abcdef")!!
    assertEquals("가의 글", saved.draft("A"))
    assertEquals(listOf("1"), saved.of("A").map { it.id })
    assertEquals("", DiaryPad().filed(null, "", "abc").signedIn("A").saved(note("1", null, "abc"), "abc")!!.draft("A"))
    assertEquals("abc", DiaryPad().signedIn("A").filed(null, "", "abc").draft("A"))
  }

  @Test fun whatComesNeverPushesOutWhatWaits() {
    var pad = DiaryPad("A")
    repeat(DiaryPad.MAX_WAITING) { pad = pad.saved(note("$it", "A"))!! }
    assertNull(pad.withDraft("A", "더").saved(note("more", "A", "더")))
    assertNull(DiaryPad("A").saved(note("1", "A", "가".repeat(DiaryPad.MAX_CHARS)))!!.saved(note("2", "A")))
  }

  @Test fun aNoteIsMarkedAndDroppedByItsId() {
    val pad = DiaryPad("A").saved(note("1", "A"))!!.saved(note("2", "A"))!!.tried("1", 2)
    assertEquals(listOf(2, null), pad.of("A").map { it.seen })
    assertEquals(listOf("2"), pad.without(listOf("1", "gone")).of("A").map { it.id })
  }
}
