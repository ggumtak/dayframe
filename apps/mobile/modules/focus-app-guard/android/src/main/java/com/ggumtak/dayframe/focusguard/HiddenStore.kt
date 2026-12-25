package com.ggumtak.dayframe.focusguard

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The notifications waiting to be put back, on disk. `write` replaces the whole file or throws and leaves it as it was
 * (null: no file). An entry leaves the file only after it was put back, so the app being stopped in between shows some
 * of them once more rather than losing them. Nothing is dropped to make room: past `max` entries nothing more is kept,
 * and what is not kept stays in the notification list.
 */
internal class HiddenStore(
  private val max: Int, private val read: () -> ByteArray?, private val write: (ByteArray?) -> Unit,
) {
  /** What `keep` did: the entries it made, and the older one the first of them took in. */
  class Kept(val ids: List<String>, val replaced: JSONObject?)

  /** Being put back right now. Still written to the file: the app may be stopped before they are all in the list. */
  private val posting = HashSet<String>()

  /** Put back by this process but possibly still in the file, which could not be written: never put back again. */
  private val returned = HashSet<String>()

  /** The last chat messages put back of each notification: an app sends them again as history, and they are not new. */
  private val shownBefore = object : LinkedHashMap<String, List<HiddenMessage>>(16, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<HiddenMessage>>) = size > MAX_CHATS
  }

  private var stamp = 0L

  /** How many wait, as last read or written. Never waits for the disk, so any thread may ask. */
  @Volatile var count = 0
    private set

  private fun id(entry: JSONObject) = entry.optString("id")

  /** The notification's own key: the id is the key and the moment it was kept. */
  private fun key(entry: JSONObject) = id(entry).substringBeforeLast('|')

  /** Oldest first, without those being put back. Throws when the file cannot be read. */
  @Synchronized
  fun pending(): List<JSONObject> = stored().filter { id(it) !in posting }

  private fun stored(): List<JSONObject> {
    val array = try {
      JSONArray((read() ?: ByteArray(0)).toString(Charsets.UTF_8).ifEmpty { "[]" })
    } catch (broken: JSONException) {
      // Cut short by an earlier version that wrote it in place: nothing in it can be read again.
      JSONArray()
    }
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }.filter { id(it) !in returned }.also { recount(it) }
  }

  private fun recount(entries: List<JSONObject>) {
    count = entries.count { id(it) !in posting }
  }

  private fun save(entries: List<JSONObject>) {
    write(if (entries.isEmpty()) null else JSONArray(entries).toString().toByteArray(Charsets.UTF_8))
    returned.clear()
    recount(entries)
  }

  /**
   * Keeps what `messages` add to what is already kept of the notification `key`: in its last entry of the same title
   * while the text fits, else in further ones. `entry` holds the rest (title `t`, time `w`). Null: full, unless
   * `always`. When it returns null or throws nothing was saved, so the original must stay in the list.
   */
  @Synchronized
  fun keep(key: String, now: Long, entry: JSONObject, messages: List<HiddenMessage>, always: Boolean = false): Kept? {
    val entries = stored()
    val title = entry.optString("t")
    val same = entries.filter { id(it) !in posting && key(it) == key }
    val kept = same.flatMap { old -> HiddenText.of(old).filter { it.at != 0L || old.optString("t") == title } }
    val new = HiddenText.split(messages)
    // One both put back and kept since counts once: it may be the same message.
    var fresh = HiddenText.fresh(HiddenText.fresh(kept, shownBefore[key].orEmpty()) + kept, new)
    val last = same.lastOrNull { it.optString("t") == title }
    if (fresh.isEmpty() && last == null) {
      // All kept already, under another title.
      if (new.last() in kept) return Kept(emptyList(), null)
      // Posted again after it was put back: at least what it says now.
      fresh = new.takeLast(1)
    }
    var before = last?.let { HiddenText.of(it) }.orEmpty()
    if (before.isNotEmpty() && fresh.isNotEmpty() && HiddenText.grew(before.last(), fresh.first())) before = before.dropLast(1)
    val packs = HiddenText.pack(before + fresh, title)
    val more = packs.size - if (last == null) 0 else 1
    if (!always && more > 0 && entries.size + more > max) return null
    // In the list they stand by time: in the order they came, also when an app never changes it.
    val time = maxOf(entry.optLong("w"), same.maxOfOrNull { it.optLong("w") + packs.size } ?: 0L)
    val made = packs.mapIndexed { index, pack ->
      // Never the same id twice, also within one millisecond.
      stamp = maxOf(now, stamp + 1)
      HiddenText.put(JSONObject(entry.toString()), pack).put("id", "$key|$stamp")
        .put("w", time - (packs.size - 1 - index))
    }
    save(entries.filter { it !== last } + made)
    return Kept(made.map { id(it) }, last)
  }

  /** Takes back a `keep` whose notification is still in the list. */
  @Synchronized
  fun undo(kept: Kept) {
    if (kept.ids.isEmpty()) return
    save(stored().mapNotNull { entry ->
      if (id(entry) == kept.ids.first()) kept.replaced else entry.takeIf { id(it) !in kept.ids }
    })
  }

  /**
   * Hands everything kept to `post`, which returns the ids that are in the notification list now; only those leave the
   * file. Returns how many. All stay when `post` throws.
   */
  fun giveBack(post: (List<JSONObject>) -> Set<String>): Int {
    val entries = synchronized(this) {
      pending().also { all ->
        all.mapTo(posting) { id(it) }
        count = 0
      }
    }
    if (entries.isEmpty()) return 0
    val ids = entries.mapTo(HashSet()) { id(it) }
    var back = emptySet<String>()
    try {
      back = post(entries).intersect(ids)
    } finally {
      synchronized(this) {
        posting.removeAll(ids)
        returned.addAll(back)
        entries.filter { id(it) in back }.forEach { remember(it) }
        // Not done on a full disk: tried again with the next entry that is saved.
        runCatching { stored().let { if (back.isNotEmpty()) save(it) } }
      }
    }
    return back.size
  }

  private fun remember(entry: JSONObject) {
    val chat = HiddenText.of(entry).filter { it.at != 0L }
    val before = shownBefore[key(entry)].orEmpty()
    if (chat.isNotEmpty()) shownBefore[key(entry)] = (before + HiddenText.fresh(before, chat)).takeLast(MAX_HISTORY)
  }

  private companion object {
    const val MAX_CHATS = 100
    /** Android keeps the last 25 messages of a chat. */
    const val MAX_HISTORY = 25
  }
}

/**
 * How many notifications may be put back. Android silently drops an app's new notifications once it has 50 (25 on
 * Android 10 and 11), counting every one of its own, unless its notification listener is connected at that moment.
 * Some of that is left free, or Dayframe's own reminders would be the ones dropped.
 */
internal object ReturnRoom {
  /** Fewer than this are not worth a group of their own, unless they are all that is left. */
  private const val MIN_BATCH = 5

  fun limit(sdk: Int): Int = if (sdk == 29 || sdk == 30) 25 else 50

  /** How many of `waiting` to put back now (0: wait), with `active` notifications of Dayframe's in the list. */
  fun of(waiting: Int, active: Int, sdk: Int): Int {
    // One place goes to the group's summary.
    val room = limit(sdk) * 3 / 5 - active - 1
    return if (room >= waiting || room >= MIN_BATCH) minOf(waiting, room).coerceAtLeast(0) else 0
  }
}

/** Whether the next notification of any app is a reason to try putting back again. */
internal class ReturnTries {
  private var refused = 0

  /** What is left waits, for room or because Android keeps refusing it, until one is cleared or the app is opened. */
  @Volatile var resting = false
    private set

  /** `room` of the `waiting` were posted and `shown` of them are in the list. */
  fun tried(waiting: Int, room: Int, shown: Int) {
    val complete = shown >= minOf(room, waiting)
    refused = if (complete) 0 else refused + 1
    resting = if (complete) shown < waiting else refused >= MAX_REFUSED
  }

  private companion object {
    const val MAX_REFUSED = 3
  }
}
