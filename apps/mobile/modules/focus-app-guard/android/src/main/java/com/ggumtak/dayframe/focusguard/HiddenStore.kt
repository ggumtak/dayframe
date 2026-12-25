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
  /** What `keep` did; `replaced` is the older entry the new one took in. */
  class Kept(val id: String, val replaced: JSONObject?)

  /** Being put back right now. Still written to the file: the app may be stopped before they are all in the list. */
  private val posting = HashSet<String>()

  /** Put back by this process but possibly still in the file, which could not be written: never put back again. */
  private val returned = HashSet<String>()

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
   * Adds an entry, or takes the last one of the same notification and title into it (an app that updates one
   * notification per conversation). Null: full. When it returns null or throws nothing was saved, so the original must
   * stay in the list.
   */
  @Synchronized
  fun keep(entry: JSONObject): Kept? {
    val entries = stored()
    val before = entries.lastOrNull {
      id(it) !in posting && key(it) == key(entry) && it.optString("t") == entry.optString("t")
    }
    val earlier = before?.let { earlierText(it, entry.optString("x")) }?.takeIf { it.length <= MAX_EARLIER }
    if (earlier == null && entries.size >= max) return null
    if (!earlier.isNullOrEmpty()) entry.put("e", earlier)
    val replaced = before.takeIf { earlier != null }
    save(entries.filter { it !== replaced } + entry)
    return Kept(id(entry), replaced)
  }

  /** The texts before `text`, one per line, without those it already holds. */
  private fun earlierText(before: JSONObject, text: String): String {
    val last = before.optString("x")
    val repeated = last.isEmpty() || "\n$text\n".contains("\n$last\n")
    return listOf(before.optString("e"), if (repeated) "" else last).filter { it.isNotEmpty() }.joinToString("\n")
  }

  /** Takes back a `keep` whose notification is still in the list. */
  @Synchronized
  fun undo(kept: Kept) = save(stored().mapNotNull { if (id(it) == kept.id) kept.replaced else it })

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
        // Not done on a full disk: tried again with the next entry that is saved.
        runCatching { stored().let { if (back.isNotEmpty()) save(it) } }
      }
    }
    return back.size
  }

  private companion object {
    /** Characters of earlier texts one entry holds; the next one starts a new entry. */
    const val MAX_EARLIER = 1_000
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
