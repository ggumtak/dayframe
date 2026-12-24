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
  private fun ids(store: HiddenStore) = store.pending().map { it.getString("id") }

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
    val posted = store.giveBack { onDisk = ids(open()) }
    assertEquals(2, posted)
    assertEquals(listOf("a", "b"), onDisk)
    assertNull(disk)
  }

  @Test fun oneThatArrivesWhilePuttingBackStays() {
    val store = open()
    store.keep(entry("a"))
    store.giveBack { store.keep(entry("b")) }
    assertEquals(listOf("b"), ids(store))
    assertEquals(listOf("b"), ids(open()))
  }

  @Test fun aKillAfterOneArrivedWhilePuttingBackLosesNothing() {
    val store = open()
    store.keep(entry("a"))
    store.giveBack {
      // What is kept now also tells which tap actions to hold on to.
      assertEquals(listOf("a", "b"), store.keep(entry("b")).map { it.getString("id") })
      assertEquals(listOf("a", "b"), ids(open()))
      assertEquals(listOf("b"), ids(store))
    }
    assertEquals(listOf("b"), ids(open()))
  }

  @Test fun onesThatCouldNotBePutBackWaitForTheNextTime() {
    val store = open()
    store.keep(entry("a"))
    assertThrows(IllegalStateException::class.java) { store.giveBack { error("refused") } }
    store.keep(entry("b"))
    assertEquals(2, store.giveBack { assertEquals(listOf("a", "b"), it.map { e -> e.getString("id") }) })
    assertNull(disk)
  }

  @Test fun aFileThatCannotBeClearedIsNotPutBackAgainAndAgain() {
    val store = open()
    store.keep(entry("a"))
    full = true
    assertEquals(1, store.giveBack { assertEquals(0, store.pending().size) })
    assertEquals(0, store.pending().size)
    assertEquals(0, store.giveBack { fail("put back twice") })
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

  @Test fun theOldestGoFirstAndAnEntryCanBeForgotten() {
    val store = open(max = 2)
    listOf("a", "b", "c").forEach { store.keep(entry(it)) }
    assertEquals(listOf("b", "c"), ids(store))
    store.forget("b")
    store.forget("c")
    assertNull(disk)
  }
}
