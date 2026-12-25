package com.ggumtak.dayframe.focusguard

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

class HiddenStoreTest {
  private var disk: ByteArray? = null
  private var full = false
  private fun open(max: Int = 100) = HiddenStore(max, { disk }) {
    if (full) throw IOException("no space left")
    disk = it
  }
  private fun entry(id: String) = JSONObject().put("id", id).put("x", "text of $id")
  private fun message(key: String, at: Int, text: String, title: String = "Room") =
    JSONObject().put("id", "$key|$at").put("t", title).put("x", text)
  private fun idsOf(entries: List<JSONObject>) = entries.map { it.getString("id") }
  private fun ids(store: HiddenStore) = idsOf(store.pending())

  @Test fun aFullDiskIsReportedAndKeepsWhatWasSaved() {
    val store = open()
    store.keep(entry("a"))
    full = true
    // The caller leaves the original in the list when this throws.
    assertThrows(IOException::class.java) { store.keep(entry("b")) }
    assertEquals(listOf("a"), ids(open()))
  }

  @Test fun aKillWhilePuttingBackLosesNothing() {
    val store = open()
    store.keep(entry("a"))
    store.keep(entry("b"))
    var onDisk = emptyList<String>()
    val posted = store.giveBack { onDisk = ids(open()); idsOf(it).toSet() }
    assertEquals(2, posted)
    assertEquals(listOf("a", "b"), onDisk)
    assertNull(disk)
  }

  @Test fun oneThatArrivesWhilePuttingBackStays() {
    val store = open()
    store.keep(entry("a"))
    store.giveBack { store.keep(entry("b")); idsOf(it).toSet() }
    assertEquals(listOf("b"), ids(store))
    assertEquals(listOf("b"), ids(open()))
  }

  @Test fun aKillAfterOneArrivedWhilePuttingBackLosesNothing() {
    val store = open()
    store.keep(entry("a"))
    store.giveBack {
      store.keep(entry("b"))
      assertEquals(listOf("a", "b"), ids(open()))
      assertEquals(listOf("b"), ids(store))
      setOf("a")
    }
    assertEquals(listOf("b"), ids(open()))
  }

  @Test fun onesThatCouldNotBePutBackWaitForTheNextTime() {
    val store = open()
    store.keep(entry("a"))
    assertThrows(IllegalStateException::class.java) { store.giveBack { error("refused") } }
    store.keep(entry("b"))
    assertEquals(2, store.giveBack { assertEquals(listOf("a", "b"), idsOf(it)); idsOf(it).toSet() })
    assertNull(disk)
  }

  @Test fun aFileThatCannotBeClearedIsNotPutBackAgainAndAgain() {
    val store = open()
    store.keep(entry("a"))
    full = true
    assertEquals(1, store.giveBack { assertEquals(0, store.pending().size); setOf("a") })
    assertEquals(0, store.pending().size)
    assertEquals(0, store.giveBack { error("put back twice") })
    full = false
    store.keep(entry("b"))
    assertEquals(listOf("b"), ids(open()))
  }

  @Test fun anUnreadableFileIsNotOverwrittenButABrokenOneIsReplaced() {
    val unreadable = HiddenStore(100, { throw IOException("read") }) { disk = it }
    assertThrows(IOException::class.java) { unreadable.keep(entry("a")) }
    assertNull(disk)
    disk = """[{"id":"cut""".toByteArray()
    open().keep(entry("a"))
    assertEquals(listOf("a"), ids(open()))
  }

  @Test fun aFullStoreTakesNoMoreAndDropsNothing() {
    val store = open(max = 2)
    assertNotNull(store.keep(entry("a")))
    assertNotNull(store.keep(entry("b")))
    // The caller leaves the original in the list.
    assertNull(store.keep(entry("c")))
    assertEquals(listOf("a", "b"), ids(open()))
  }

  @Test fun anUpdatedConversationIsOneEntryWithEveryMessage() {
    val store = open(max = 2)
    store.keep(message("chat", 1, "one"))
    store.keep(message("other", 2, "hello"))
    // Also while the store is full.
    listOf("two", "two", "two\nthree").forEachIndexed { index, text -> assertNotNull(store.keep(message("chat", 3 + index, text))) }
    assertEquals(listOf("other|2", "chat|5"), ids(open()))
    assertEquals("one", store.pending().last().getString("e"))
    assertEquals("two\nthree", store.pending().last().getString("x"))
  }

  @Test fun anotherTitleOrTooMuchTextIsAnEntryOfItsOwn() {
    val store = open()
    store.keep(message("sms", 1, "hi", "A"))
    store.keep(message("sms", 2, "hello", "B"))
    store.keep(message("sms", 3, "again", "A"))
    assertEquals(listOf("sms|2", "sms|3"), ids(store))
    val texts = (1..9).map { "$it".repeat(400) }
    texts.forEachIndexed { index, text -> store.keep(message("long", index, text)) }
    val kept = store.pending().filter { it.getString("id").startsWith("long|") }
    assertEquals(texts, kept.flatMap { (it.optString("e") + "\n" + it.getString("x")).split("\n") }.filter { it.isNotEmpty() })
  }

  @Test fun undoingAnUpdateBringsTheEarlierEntryBack() {
    val store = open()
    store.keep(message("chat", 1, "one"))
    store.undo(store.keep(message("chat", 2, "two"))!!)
    assertEquals(listOf("chat|1"), ids(open()))
    assertEquals("one", store.pending().single().getString("x"))
    store.undo(store.keep(entry("b"))!!)
    assertEquals(listOf("chat|1"), ids(open()))
  }

  @Test fun whatAndroidDidNotShowStaysOnDisk() {
    val store = open()
    listOf("a", "b", "c").forEach { store.keep(entry(it)) }
    assertEquals(1, store.giveBack { setOf("b", "not ours") })
    assertEquals(listOf("a", "c"), ids(open()))
    assertEquals(2, store.count)
    assertEquals(0, store.giveBack { emptySet() })
    assertEquals(listOf("a", "c"), ids(open()))
  }

  /** Sessions one after another whose notifications are never cleared, on a phone that drops past its limit. */
  @Test fun nothingIsLostWhenPutBackNotificationsPileUp() {
    val store = open(max = 200)
    val shade = LinkedHashSet<String>()
    val sdk = 34
    fun putBack() = store.giveBack { entries ->
      val shown = idsOf(entries).takeLast(ReturnRoom.of(entries.size, shade.size, sdk))
      (shown + if (shown.isEmpty()) emptyList() else listOf("summary of ${shown.first()}"))
        .forEach { if (shade.size < ReturnRoom.limit(sdk)) shade += it }
      shown.filter { it in shade }.toSet()
    }
    val all = (1..90).map { "n$it" }
    val seen = HashSet<String>()
    all.chunked(18).forEach { session ->
      session.forEach { assertNotNull(store.keep(entry(it))) }
      putBack()
      assertTrue(shade.size <= 30)
      assertEquals(all.take(all.indexOf(session.last()) + 1).toSet(), shade.filter { it in all }.toSet() + ids(open()))
    }
    repeat(5) {
      seen += shade
      shade.clear()
      putBack()
    }
    assertTrue(seen.containsAll(all))
    assertNull(disk)
  }

  @Test fun roomIsLeftForDayframesOwnAndSmallLeftoversDoNotTrickle() {
    assertEquals(20, ReturnRoom.of(20, active = 0, sdk = 35))
    assertEquals(29, ReturnRoom.of(80, active = 0, sdk = 35))
    assertEquals(14, ReturnRoom.of(80, active = 0, sdk = 30))
    assertEquals(0, ReturnRoom.of(80, active = 25, sdk = 35))
    assertEquals(4, ReturnRoom.of(4, active = 25, sdk = 35))
    assertEquals(0, ReturnRoom.of(1, active = 50, sdk = 35))
  }
}
