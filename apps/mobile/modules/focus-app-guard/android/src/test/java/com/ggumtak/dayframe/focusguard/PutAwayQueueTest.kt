package com.ggumtak.dayframe.focusguard

import com.ggumtak.dayframe.focusguard.PutAwayQueue.Outcome
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.Executor

class PutAwayQueueTest {
  private val tasks = ArrayDeque<Runnable>()
  private val queue = PutAwayQueue(Executor { tasks.addLast(it) })
  private var quiet = true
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

  private fun post(
    key: String, text: String, group: String = key, heading: Boolean = false, saves: Boolean = true, removes: Boolean = true,
    whileSaving: () -> Unit = {},
  ) {
    list[key] = text
    queue.posted(key)
    queue.add(object : PutAwayQueue.Job {
      override val key = key
      override val group = group
      override val heading = heading
      override fun wanted() = quiet
      override fun holdsOthers() = list.keys.any { it != key && it.startsWith(group) && queue.isLeft(it) }
      override fun save(): Boolean {
        whileSaving()
        if (!saves) error("no space left")
        return disk.add(text)
      }
      override fun remove() {
        if (!removes) throw SecurityException("not connected")
        assertTrue("removed unsaved: $key", key !in list || list[key] in disk)
        list.remove(key)
        // Android takes a group's messages out with its heading.
        if (heading) list.keys.filter { it.startsWith(group) }.forEach {
          assertTrue("removed unsaved: $it", list[it] in disk)
          list.remove(it)
        }
      }
      override fun undo() { disk.remove(text) }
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
    runAll()
    assertEquals(listOf("one", "two"), disk)
    assertEquals(listOf("one UPDATED", "two REMOVED"), done)
    assertTrue(list.isEmpty())
  }

  @Test fun anUpdateThatMayStayIsNotRemoved() {
    post("a", "one")
    list["a"] = "a call"
    queue.posted("a")
    runAll()
    assertEquals(mapOf("a" to "a call"), list.toMap())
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
    assertEquals(listOf("one", "two", "2 messages", "2 messages"), disk.sortedBy { it.startsWith("2") })
    assertTrue(list.isEmpty())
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
}
