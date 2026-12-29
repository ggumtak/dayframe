package com.ggumtak.dayframe.voiceinput

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechTest {
  private var time = 0L
  private val speech = Speech { time }
  private fun part(length: Long, words: String?): Next {
    speech.partBegins()
    time += length
    speech.result(words)
    return speech.afterPart()
  }

  @Test fun `a pause starts it again until the owner stops`() {
    assertEquals(Next.Again(40), part(5000, "첫 마디"))
    assertEquals(Next.Again(40), part(5000, null))
    speech.stop(End.STOPPED)
    assertEquals(Next.Done(End.STOPPED), part(2000, "끝"))
  }

  @Test fun `words only shown so far become final when their part gives no result`() {
    assertEquals("오늘", speech.partial("오늘"))
    assertNull(speech.partial("오늘"))
    assertNull(speech.partial(" "))
    assertEquals("오늘 비가", speech.partial("오늘 비가"))
    assertEquals("오늘 비가", speech.result(null))
    assertNull(speech.result(null))
  }

  @Test fun `a result wins over what was shown`() {
    speech.partial("오늘 비")
    assertEquals("오늘 비가 왔다", speech.result(" 오늘 비가 왔다 "))
    assertNull(speech.result(""))
  }

  @Test fun `a minute without a word ends it, and twenty seconds when none came at all`() {
    speech.partBegins()
    time = 19_000
    assertEquals(Next.Again(40), speech.afterError(6))
    time = 20_000
    assertEquals(Next.Done(End.QUIET), speech.afterError(7))
    speech.partial("네")
    time = 79_000
    assertTrue(!speech.quiet())
    time = 80_000
    assertTrue(speech.quiet())
  }

  @Test fun `a recogniser that gives up at once is not started for ever`() {
    val steps = (1..5).map { part(10, null) }
    assertEquals(listOf(Next.Again(300), Next.Again(600), Next.Again(900), Next.Again(1200), Next.Done(End.BUSY)), steps)
  }

  @Test fun `errors`() {
    assertEquals(Next.Done(End.NETWORK), speech.afterError(2))
    assertEquals(Next.Done(End.LANGUAGE), speech.afterError(13))
    assertEquals(Next.Done(End.MICROPHONE), speech.afterError(3))
    assertEquals(Next.Done(End.PERMISSION), speech.afterError(9))
  }

  @Test fun `a busy recogniser gets two more tries, and words give it new ones`() {
    assertEquals(Next.Again(400, fresh = true), speech.afterError(8))
    assertEquals(Next.Again(800, fresh = true), speech.afterError(8))
    speech.partial("네")
    assertEquals(Next.Again(400, fresh = true), speech.afterError(11))
    speech.afterError(5)
    assertEquals(Next.Done(End.OTHER), speech.afterError(5))
  }

  @Test fun `a weak connection in the middle of speech gets one more try`() {
    speech.partial("네")
    assertEquals(Next.Again(400, fresh = true), speech.afterError(1))
    assertEquals(Next.Done(End.NETWORK), speech.afterError(1))
  }

  @Test fun `an error after the owner stopped is a plain stop`() {
    speech.stop(End.STOPPED)
    speech.stop(End.QUIET)
    assertEquals(Next.Done(End.STOPPED), speech.afterError(5))
  }

  /** A sound every two seconds that is no word. */
  private fun noise(): Next {
    speech.partBegins()
    time += 500
    speech.voice()
    time += 1500
    speech.result(null)
    return speech.afterError(7)
  }

  @Test fun `noise without a word does not keep it on for ever`() {
    while (noise() is Next.Again) assertTrue(time < 100_000)
    assertTrue(time in 38_000..42_000)
  }

  @Test fun `noise after words ends it too, and words start the count again`() {
    speech.partial("네")
    repeat(20) { assertTrue(noise() is Next.Again) }
    speech.partBegins()
    speech.partial("응")
    val from = time
    while (noise() is Next.Again) assertTrue(time < from + 100_000)
    assertTrue(time - from in 50_000..80_000)
  }

  @Test fun `long parts of noise end by the clock`() {
    speech.partial("네")
    time = 79_000
    speech.voice()
    assertTrue(!speech.quiet())
    time = 80_000
    assertTrue(speech.quiet())
  }
}
