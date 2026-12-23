package com.ggumtak.dayframe.focusguard

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The notifications waiting to be put back, on disk. `write` replaces the whole file or throws and leaves it as it was
 * (null: no file). An entry leaves the file only after it was put back, so the app being stopped in between shows some
 * of them once more rather than losing them.
 */
internal class HiddenStore(
  private val max: Int, private val read: () -> ByteArray?, private val write: (ByteArray?) -> Unit,
) {
  /** Put back by this process but possibly still in the file, which could not be written: never put back again. */
  private val returned = HashSet<String>()

  private fun id(entry: JSONObject) = entry.optString("id")

  /** Oldest first. Throws when the file cannot be read. */
  @Synchronized
  fun pending(): List<JSONObject> {
    val array = try {
      JSONArray((read() ?: return emptyList()).toString(Charsets.UTF_8))
    } catch (broken: JSONException) {
      // Cut short by an earlier version that wrote it in place: nothing in it can be read again.
      return emptyList()
    }
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }.filter { id(it) !in returned }
  }

  private fun save(entries: List<JSONObject>) {
    write(if (entries.isEmpty()) null else JSONArray(entries).toString().toByteArray(Charsets.UTF_8))
    returned.clear()
  }

  /** Adds an entry and returns what is kept. When this throws nothing was saved, so its original must stay. */
  @Synchronized
  fun keep(entry: JSONObject): List<JSONObject> = (pending() + entry).takeLast(max).also { save(it) }

  @Synchronized
  fun forget(entryId: String) = save(pending().filter { id(it) != entryId })

  /** Hands everything kept to `post`, then takes it out of the file. Returns how many. */
  fun giveBack(post: (List<JSONObject>) -> Unit): Int {
    val entries = synchronized(this) { pending().also { all -> all.mapTo(returned) { id(it) } } }
    if (entries.isEmpty()) return 0
    post(entries)
    // Not done on a full disk: tried again with the next entry that is saved.
    synchronized(this) { runCatching { save(pending()) } }
    return entries.size
  }
}
