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
  /** Being put back right now. Still written to the file: the app may be stopped before they are all in the list. */
  private val posting = HashSet<String>()

  /** Put back by this process but possibly still in the file, which could not be written: never put back again. */
  private val returned = HashSet<String>()

  private fun id(entry: JSONObject) = entry.optString("id")

  /** Oldest first, without those being put back. Throws when the file cannot be read. */
  @Synchronized
  fun pending(): List<JSONObject> = stored().filter { id(it) !in posting }

  private fun stored(): List<JSONObject> {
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
  fun keep(entry: JSONObject): List<JSONObject> = (stored() + entry).takeLast(max).also { save(it) }

  @Synchronized
  fun forget(entryId: String) = save(stored().filter { id(it) != entryId })

  /** Hands everything kept to `post`, then takes it out of the file. Returns how many. All stay when `post` throws. */
  fun giveBack(post: (List<JSONObject>) -> Unit): Int {
    val entries = synchronized(this) { pending().also { all -> all.mapTo(posting) { id(it) } } }
    if (entries.isEmpty()) return 0
    val ids = entries.map { id(it) }.toSet()
    try {
      post(entries)
    } catch (error: Throwable) {
      synchronized(this) { posting.removeAll(ids) }
      throw error
    }
    synchronized(this) {
      posting.removeAll(ids)
      returned.addAll(ids)
      // Not done on a full disk: tried again with the next entry that is saved.
      runCatching { save(stored()) }
    }
    return entries.size
  }
}
