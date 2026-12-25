package com.ggumtak.dayframe.focusguard

import com.ggumtak.dayframe.focusguard.PutAwayQueue.Outcome
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executor
import java.util.concurrent.RejectedExecutionException

class PutAwayQueueTest {
  private val tasks = ArrayDeque<Runnable>()
  private var threads = true
  private var now = 100_000L
  private val queue = PutAwayQueue(Executor { if (threads) tasks.addLast(it) else throw RejectedExecutionException() }) { now }
  private var quiet = true
  private var full = false
  /** What the phone shows, what is on disk, and what happened, in order. */
  private val list = LinkedHashMap<String, String>()
  private val disk = ArrayList<String>()
  private val done = ArrayList<String>()

  private fun runAll() {
    var turns = 0
    while (tasks.isNotEmpty()) {
      assertTrue("goes round forever", ++turns < 100)
      tasks.removeFirst().run()
    }
  }

  /** Android has the notification; `told` is this app hearing of it. */
  private fun post(
    key: String, text: String, group: String = key, heading: Boolean = false, saves: Boolean = true, removes: Boolean = true,
    stays: Boolean = false, whileSaving: () -> Unit = {},
  ) {
    list[key] = text
    told(key, text, group, heading, saves, removes, stays, now, whileSaving)
  }

  private fun told(
    key: String, text: String, group: String = key, heading: Boolean = false, saves: Boolean = true, removes: Boolean = true,
    stays: Boolean = false, at: Long = now, whileSaving: () -> Unit = {},
  ) {
    queue.posted(key)
    if (stays && !queue.mayBeGone(key, group, at)) return
    queue.add(object : PutAwayQueue.Job {
      private var before = emptyList<String>()
      override val key = key
      override val group = group
      override val heading = heading
      override val postedAt = at
      override fun wanted() = quiet && !stays
      override fun holdsOthers() = list.keys.any { it != key && it.startsWith(group) && queue.isLeft(it) }
      override fun save(always: Boolean): Boolean {
        whileSaving()
        if (!saves) error("no space left")
        if (full && !always) return false
        before = disk.toList()
        return disk.add(text)
      }
      override fun remove() {
        if (!removes) throw SecurityException("not connected")
        list.remove(key)
        // Android takes a group's messages out with its heading.
        if (heading) list.keys.removeAll { it.startsWith(group) }
      }
      override fun undo() {
        disk.clear()
        disk.addAll(before)
      }
      override fun inList() = key in list
      override fun done(outcome: Outcome) { this@PutAwayQueueTest.done += "$text $outcome" }
    })
  }

  @Test fun nothingIsWrittenOrRemovedOnTheCallersThread() {
    post("a", "one")
    assertEquals(emptyList<String>(), disk)
    assertEquals(setOf("a"), list.keys)
    runAll()
    assertEquals(listOf("one"), disk)
    assertTrue(list.isEmpty())
  }

  @Test fun anUpdateIsSavedBeforeItIsRemoved() {
    post("a", "one", whileSaving = { post("a", "two") })
    tasks.removeFirst().run()
    assertEquals("two", list["a"])
    runAll()
    assertEquals(listOf("one", "two"), disk)
    assertEquals(listOf("one UPDATED", "two REMOVED"), done)
    assertTrue(list.isEmpty())
  }

  @Test fun anUpdateThatMayStayIsNotRemoved() {
    post("a", "one")
    post("a", "a call", stays = true)
    runAll()
    assertEquals(mapOf("a" to "a call"), list.toMap())
  }

  @Test fun anUpdateRemovedBeforeItWasHeardOfIsSaved() {
    // The stretch ended before its turn, before it was heard of, or the store is full by then.
    for (case in 1..3) {
      quiet = true
      full = false
      disk.clear()
      now += 100_000
      post("a", "one")
      list["a"] = "two"
      val at = now
      now += 5
      runAll()
      assertTrue(list.isEmpty())
      if (case == 1) quiet = false
      if (case == 3) full = true
      told("a", "two", stays = case == 2, at = at)
      quiet = case == 3
      runAll()
      assertEquals("case $case", listOf("one", "two"), disk)
    }
  }

  @Test fun aMessageRemovedWithItsHeadingBeforeItWasHeardOfIsSaved() {
    post("g:h", "2 messages", group = "g", heading = true)
    list["g:1"] = "one"
    runAll()
    assertTrue(list.isEmpty())
    quiet = false
    told("g:1", "one", group = "g", stays = true)
    runAll()
    assertEquals(listOf("2 messages", "one"), disk)
    assertEquals("one RESCUED", done.last())
  }

  @Test fun oneStillInTheListOrPostedLaterIsNotSaved() {
    post("a", "one")
    runAll()
    quiet = false
    post("a", "two", stays = true)
    now += 30_000
    post("a", "three", stays = true)
    runAll()
    assertEquals(listOf("one"), disk)
    assertEquals("three", list["a"])
  }

  @Test fun whatStillWaitsWhenTheStretchEndsStaysInTheList() {
    post("a", "one", whileSaving = { quiet = false })
    post("b", "two")
    var putBack = emptyList<String>()
    tasks.addLast { putBack = disk.toList() }
    runAll()
    assertEquals(listOf("one"), putBack)
    assertEquals(setOf("b"), list.keys)
    assertEquals(listOf("one REMOVED", "two NOT_WANTED"), done)
  }

  @Test fun oneThatCannotBeSavedOrRemovedStays() {
    post("a", "one", saves = false)
    post("b", "two", removes = false)
    runAll()
    assertEquals(setOf("a", "b"), list.keys)
    assertEquals(emptyList<String>(), disk)
    assertEquals(listOf("one NOT_SAVED", "two NOT_REMOVED"), done)
  }

  @Test fun oneThatGoesAwayMeanwhileIsStillSaved() {
    post("a", "one")
    list.remove("a")
    runAll()
    assertEquals(listOf("one"), disk)
  }

  @Test fun aHeadingWaitsForItsMessages() {
    post("g:h", "2 messages", group = "g", heading = true)
    post("g:1", "one", group = "g")
    post("g:2", "two", group = "g")
    // Two headings of one group do not wait for each other.
    post("g:h2", "2 messages", group = "g", heading = true)
    runAll()
    assertEquals(listOf("one", "two", "2 messages", "2 messages"), disk)
    assertTrue(list.isEmpty())
  }

  @Test fun aHeadingWaitsForAMessageThatComesWhileItIsSaved() {
    var first = true
    post("g:h", "2 messages", group = "g", heading = true, whileSaving = {
      if (first) post("g:1", "one", group = "g", saves = false)
      first = false
    })
    runAll()
    // It could not be saved, so it and its heading are still there.
    assertEquals(setOf("g:h", "g:1"), list.keys)
    assertEquals(emptyList<String>(), disk)
    assertEquals(listOf("one NOT_SAVED", "2 messages HEADING"), done)
  }

  @Test fun aHeadingOfAMessageThatWasNotSavedStays() {
    post("g:1", "one", group = "g", saves = false)
    post("g:h", "1 message", group = "g", heading = true)
    runAll()
    assertEquals(setOf("g:1", "g:h"), list.keys)
    post("g:1", "one", group = "g")
    post("g:h", "1 message", group = "g", heading = true)
    runAll()
    assertTrue(list.isEmpty())
  }

  @Test fun oneThatGotNoThreadStaysAndHoldsNothingUp() {
    threads = false
    post("g:1", "one", group = "g")
    assertEquals(listOf("one NOT_SAVED"), done)
    threads = true
    post("g:h", "1 message", group = "g", heading = true)
    runAll()
    assertEquals(setOf("g:1", "g:h"), list.keys)
    // Neither does a heading that got none when it was to wait.
    post("g:h", "2 messages", group = "g", heading = true)
    post("g:1", "one", group = "g")
    threads = false
    tasks.removeFirst().run()
    threads = true
    runAll()
    assertEquals(setOf("g:h"), list.keys)
  }

  @Test fun aBroadcastIsFinishedOnceInEveryCase() {
    var finished = 0
    var late: Runnable? = null
    val worker = Executor { if (threads) tasks.addLast(it) else throw RejectedExecutionException() }
    // After what waits already.
    tasks.addLast { assertEquals(0, finished) }
    PutAwayQueue.finishAfter(worker, { late = it }) { finished++ }
    assertEquals(0, finished)
    runAll()
    late!!.run()
    assertEquals(1, finished)
    // Too slow.
    PutAwayQueue.finishAfter(worker, { late = it }) { finished++ }
    late!!.run()
    assertEquals(2, finished)
    runAll()
    assertEquals(2, finished)
    threads = false
    PutAwayQueue.finishAfter(worker, { late = it }) { finished++ }
    late!!.run()
    assertEquals(3, finished)
  }
}
