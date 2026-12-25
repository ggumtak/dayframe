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
  private fun HiddenStore.keep(key: String, text: String = "text of $key", title: String = "Room", always: Boolean = false) =
    keep(key, 1, JSONObject().put("t", title).put("w", 100L), listOf(HiddenMessage(0, "", text)), always)
  private fun HiddenStore.chat(key: String, vararg messages: HiddenMessage, title: String = "Room") =
    keep(key, 1, JSONObject().put("t", title), messages.toList())
  private fun said(at: Long, text: String, sender: String = "A") = HiddenMessage(at, sender, text)
  private fun idsOf(entries: List<JSONObject>) = entries.map { it.getString("id") }
  private fun keysOf(entries: List<JSONObject>) = idsOf(entries).map { it.substringBeforeLast('|') }
  private fun keys(store: HiddenStore) = keysOf(store.pending())
  private fun texts(entry: JSONObject) = HiddenText.of(entry).map { it.text }
  private fun texts(store: HiddenStore) = store.pending().map { texts(it) }
  private val everything = { entries: List<JSONObject> -> idsOf(entries).toSet() }

  @Test fun aFullDiskIsReportedAndKeepsWhatWasSaved() {
    val store = open()
    store.keep("a")
    full = true
    // The caller leaves the original in the list when this throws.
    assertThrows(IOException::class.java) { store.keep("b") }
    assertEquals(listOf("a"), keys(open()))
  }

  @Test fun aKillWhilePuttingBackLosesNothing() {
    val store = open()
    store.keep("a")
    store.keep("b")
    var onDisk = emptyList<String>()
    val posted = store.giveBack { onDisk = keys(open()); everything(it) }
    assertEquals(2, posted)
    assertEquals(listOf("a", "b"), onDisk)
    assertNull(disk)
  }

  @Test fun aKillAfterOneArrivedWhilePuttingBackLosesNothing() {
    val store = open()
    store.keep("a")
    store.giveBack {
      store.keep("b")
      assertEquals(listOf("a", "b"), keys(open()))
      assertEquals(listOf("b"), keys(store))
      everything(it)
    }
    assertEquals(listOf("b"), keys(store))
    assertEquals(listOf("b"), keys(open()))
  }

  @Test fun onesThatCouldNotBePutBackWaitForTheNextTime() {
    val store = open()
    store.keep("a")
    assertThrows(IllegalStateException::class.java) { store.giveBack { error("refused") } }
    store.keep("b")
    assertEquals(2, store.giveBack { assertEquals(listOf("a", "b"), keysOf(it)); everything(it) })
    assertNull(disk)
  }

  @Test fun aFileThatCannotBeClearedIsNotPutBackAgainAndAgain() {
    val store = open()
    store.keep("a")
    full = true
    assertEquals(1, store.giveBack { assertEquals(0, store.pending().size); everything(it) })
    assertEquals(0, store.pending().size)
    assertEquals(0, store.giveBack { error("put back twice") })
    full = false
    store.keep("b")
    assertEquals(listOf("b"), keys(open()))
  }

  @Test fun anUnreadableFileIsNotOverwrittenButABrokenOneIsReplaced() {
    val unreadable = HiddenStore(100, { throw IOException("read") }) { disk = it }
    assertThrows(IOException::class.java) { unreadable.keep("a") }
    assertNull(disk)
    disk = """[{"id":"cut""".toByteArray()
    open().keep("a")
    assertEquals(listOf("a"), keys(open()))
  }

  @Test fun anEntryOfTheVersionBeforeIsStillReadAndAddedTo() {
    disk = """[{"id":"0|app|1|null|9|1700000000000","t":"Room","x":"one"}]""".toByteArray()
    val store = open()
    store.keep("0|app|1|null|9", "two")
    assertEquals(listOf(listOf("one", "two")), texts(store))
  }

  @Test fun aFullStoreTakesNoMoreAndDropsNothing() {
    val store = open(max = 2)
    assertNotNull(store.keep("a"))
    assertNotNull(store.keep("b"))
    // The caller leaves the original in the list.
    assertNull(store.keep("c"))
    assertEquals(listOf("a", "b"), keys(open()))
    // It is not in the list any more.
    assertNotNull(store.keep("d", always = true))
    assertEquals(listOf("a", "b", "d"), keys(open()))
  }

  @Test fun anUpdatedNotificationIsOneEntryWithEveryText() {
    val store = open(max = 2)
    store.keep("feed", "one")
    store.keep("other", "hello")
    // Also while the store is full.
    listOf("two", "two", "two\nthree").forEach { assertNotNull(store.keep("feed", it)) }
    assertEquals(listOf("other", "feed"), keys(open()))
    assertEquals(listOf("one", "two\nthree"), texts(store).last())
  }

  @Test fun anotherTitleIsAnEntryOfItsOwn() {
    val store = open()
    store.keep("sms", "hi", "A")
    store.keep("sms", "hi", "B")
    store.keep("sms", "again", "A")
    assertEquals(listOf(listOf("hi"), listOf("hi", "again")), texts(store))
    assertEquals(3, (idsOf(store.pending()) + "x").toSet().size)
  }

  @Test fun noEntryIsLongerThanAndroidShows() {
    val store = open()
    val long = (1..9).map { "$it".repeat(390) } + (10..40).map { "line $it" } + "x".repeat(2_500)
    long.forEachIndexed { index, text -> store.chat("chat", said(index + 1L, text, "Somebody")) }
    val shown = store.pending().map { entry -> HiddenText.of(entry).map { HiddenText.line(it, "Room") } }
    assertTrue(shown.all { it.joinToString("\n").length <= 1_024 && (it.size == 1 || it.size <= 10) })
    // Nothing cut and in order.
    assertEquals(long.joinToString(""), texts(store).flatten().joinToString(""))
    val times = store.pending().map { it.getLong("w") }
    assertEquals(times.sorted(), times)
  }

  @Test fun aLongTextIsSplitAtAWord() {
    val text = (1..400).joinToString(" ") { "word$it" }
    val parts = HiddenText.split(listOf(HiddenMessage(0, "", text)))
    assertTrue(parts.all { it.text.length <= 900 })
    assertEquals(text, parts.joinToString(" ") { it.text })
  }

  @Test fun everyMessageOfAChatIsKeptOnce() {
    val store = open()
    // Unread since before the stretch: the first post hidden brings all of them.
    store.chat("chat", said(1, "one"), said(2, "two", "B"))
    // The history again with each new one, also with its beginning gone.
    store.chat("chat", said(1, "one"), said(2, "two", "B"), said(3, "three"))
    store.chat("chat", said(2, "two", "B"), said(3, "three"), said(4, "three"))
    // Only the new one, with the same words as before.
    store.chat("chat", said(5, "three"))
    assertEquals(listOf(listOf("one", "two", "three", "three", "three")), texts(store))
    assertEquals("B: two", HiddenText.line(HiddenText.of(store.pending().single())[1], "Room"))
    assertEquals("two", HiddenText.line(said(2, "two", "B"), "B"))
  }

  @Test fun historyIsRecognisedByItsWordsOnlyWithoutTimes() {
    val old = listOf(said(0, "a"), said(0, "b"), said(0, "c"))
    assertEquals(listOf("d"), HiddenText.fresh(old, listOf(said(0, "b"), said(0, "c"), said(0, "d"))).map { it.text })
    assertEquals(listOf("x", "c"), HiddenText.fresh(old, listOf(said(0, "x"), said(0, "c"))).map { it.text })
    // At another time, or with none to compare, they are other messages.
    val timed = listOf(said(1, "a"), said(2, "b"))
    for (new in listOf(listOf(said(500, "a"), said(501, "b")), listOf(said(0, "b"), said(501, "c")), listOf(said(0, "b")))) {
      assertEquals(new, HiddenText.fresh(timed, new))
    }
  }

  @Test fun theSameWordsLaterAreAnotherMessage() {
    val store = open()
    store.chat("chat", said(1, "yes"))
    store.giveBack(everything)
    store.chat("chat", said(500, "yes"), said(501, "where"))
    assertEquals(listOf(listOf("yes", "where")), texts(store))
  }

  @Test fun theSameMessageTwiceIsTwoMessages() {
    val store = open()
    store.chat("chat", said(1, "yes"))
    store.chat("chat", said(1, "yes"), said(1, "yes"))
    assertEquals(listOf(listOf("yes", "yes")), texts(store))
    store.chat("chat", said(1, "yes"), said(1, "yes"))
    assertEquals(listOf(listOf("yes", "yes")), texts(store))
  }

  @Test fun aMessageHiddenAgainIsNotCountedAsTwo() {
    val store = open()
    store.chat("chat", said(1, "yes"))
    store.giveBack(everything)
    // Posted again as it was, then with a second one just like it: also when the first is put back in between.
    store.chat("chat", said(1, "yes"))
    store.chat("chat", said(1, "yes"), said(1, "yes"))
    assertEquals(listOf(listOf("yes", "yes")), texts(store))
    disk = null
    val other = open()
    other.chat("chat", said(1, "yes"))
    other.giveBack(everything)
    other.chat("chat", said(1, "yes"))
    other.giveBack(everything)
    other.chat("chat", said(1, "yes"), said(1, "yes"), said(2, "no"))
    assertEquals(listOf(listOf("yes", "no")), texts(other))
  }

  @Test fun messagesAlreadyPutBackAreNotHiddenAgain() {
    val store = open()
    store.chat("chat", said(1, "one"), said(2, "two"))
    store.giveBack(everything)
    store.chat("chat", said(1, "one"), said(2, "two"), said(3, "three"))
    store.chat("chat", said(1, "one"), said(2, "two"), said(3, "three"), said(4, "four"))
    assertEquals(listOf(listOf("three", "four")), texts(store))
    store.giveBack(everything)
    // Posted again as it was: what it says is still never lost.
    store.chat("chat", said(3, "three"), said(4, "four"))
    assertEquals(listOf(listOf("four")), texts(store))
  }

  @Test fun whatTheOwnerAnsweredWasRead() {
    fun chat(vararg items: ChatItem) = HiddenText.chat(items.toList(), "").map { it.text }
    val one = ChatItem(1, "A", true, "one")
    val three = ChatItem(3, "A", true, "three")
    assertEquals(listOf("three"), chat(one, ChatItem(2, "", false, "my answer"), three))
    // Somebody without a name, and a name without a person, are not the owner.
    assertEquals(listOf("one", "two", "three"), chat(one, ChatItem(2, "", true, "two"), three))
    assertEquals(listOf("one", "two", "three"), chat(one, ChatItem(2, "B", false, "two"), three))
    // An app that says nothing about anybody.
    assertEquals(listOf("one", "two"), chat(ChatItem(1, "", false, "one"), ChatItem(2, "", false, "two")))
  }

  @Test fun aPictureInAChatLeavesAWord() {
    val hi = ChatItem(1, "A", true, "hi")
    val picture = ChatItem(2, "B", true, "", "image/jpeg")
    fun lines(shown: String, vararg items: ChatItem) =
      HiddenText.chat(items.toList(), shown).map { HiddenText.line(it, "Room") }
    assertEquals(listOf("A: hi", "B: 사진"), lines("", hi, picture))
    assertEquals(listOf("A: hi", "B: 첨부파일"), lines("", hi, ChatItem(2, "B", true, "", "audio/ogg")))
    // The notification says it itself.
    assertEquals(listOf("A: hi", "B: sent a photo"), lines("B: sent a photo", hi, picture))
    // It speaks of another message.
    assertEquals(listOf("A: hi", "B: 사진"), lines("hi", hi, picture))
    assertEquals(listOf("B: 사진", "A: bye"), lines("2 messages", picture, ChatItem(3, "A", true, "bye")))
  }

  @Test fun undoingAnUpdateBringsTheEarlierEntryBack() {
    val store = open()
    store.keep("chat", "one")
    store.undo(store.keep("chat", "two ".repeat(600))!!)
    assertEquals(listOf(listOf("one")), texts(open()))
    store.undo(store.keep("b")!!)
    assertEquals(listOf("chat"), keys(open()))
  }

  @Test fun whatAndroidDidNotShowStaysOnDisk() {
    val store = open()
    listOf("a", "b", "c").forEach { store.keep(it) }
    assertEquals(1, store.giveBack { setOf(it[1].getString("id"), "not ours") })
    assertEquals(listOf("a", "c"), keys(open()))
    assertEquals(2, store.count)
    assertEquals(0, store.giveBack { emptySet() })
    assertEquals(listOf("a", "c"), keys(open()))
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
    fun inShade() = shade.map { it.substringBeforeLast('|') }
    val all = (1..90).map { "n$it" }
    val seen = HashSet<String>()
    all.chunked(18).forEach { session ->
      session.forEach { assertNotNull(store.keep(it)) }
      putBack()
      assertTrue(shade.size <= 30)
      assertEquals(all.take(all.indexOf(session.last()) + 1).toSet(), inShade().filter { it in all }.toSet() + keys(open()))
    }
    repeat(5) {
      seen += inShade()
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

  @Test fun onesAndroidRefusedAreTriedAgainButNotForever() {
    val tries = ReturnTries()
    // No room: only clearing some helps.
    tries.tried(waiting = 40, room = 29, shown = 29)
    assertTrue(tries.resting)
    tries.tried(waiting = 11, room = 0, shown = 0)
    assertTrue(tries.resting)
    // Room, but some did not appear.
    tries.tried(waiting = 40, room = 29, shown = 28)
    assertFalse(tries.resting)
    tries.tried(waiting = 12, room = 12, shown = 0)
    assertFalse(tries.resting)
    tries.tried(waiting = 12, room = 12, shown = 0)
    assertTrue(tries.resting)
    tries.tried(waiting = 12, room = 12, shown = 12)
    assertFalse(tries.resting)
  }
}
