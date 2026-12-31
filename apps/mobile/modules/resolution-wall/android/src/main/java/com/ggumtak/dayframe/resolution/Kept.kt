package com.ggumtak.dayframe.resolution

import android.content.Context
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import org.json.JSONException
import org.json.JSONObject

/**
 * One private record in noBackupFilesDir, which Android copies neither to the cloud nor to a new phone: the sentence, the
 * switch, the waiting shares and what the 관찰일기 widget keeps (modules/widget-quick-add) must not come back without the
 * account they belong to.
 */
class Kept<T : Any>(
  private val name: String, private val empty: T, private val parse: (JSONObject) -> T, private val format: (T) -> JSONObject,
) {
  @Volatile private var known: T? = null
  /** False while [known] is newer than the disk (see [hold]). */
  private var saved = true

  /** Throws when something is kept but cannot be read, which is not the same as nothing. */
  fun read(context: Context): T = known ?: load(context)

  @Synchronized
  private fun load(context: Context): T {
    known?.let { return it }
    val file = File(context.noBackupFilesDir, name)
    val value = try {
      parse(JSONObject(file.readText()))
    } catch (_: FileNotFoundException) {
      empty
    } catch (_: JSONException) {
      file.renameTo(File(context.noBackupFilesDir, "$name.unreadable"))
      empty
    }
    known = value
    return value
  }

  /** Returns once it is on disk. When it throws, what was kept before stays. */
  @Synchronized
  fun write(context: Context, value: T) {
    if (value == read(context) && saved) return
    val copy = File(context.noBackupFilesDir, "$name.tmp")
    try {
      FileOutputStream(copy).use { it.write(format(value).toString().toByteArray()); it.fd.sync() }
      if (!copy.renameTo(File(context.noBackupFilesDir, name))) throw IOException("$name was not kept")
    } finally {
      copy.delete()
    }
    known = value
    saved = true
  }

  /** For what the disk refused but must not be forgotten: this run goes by it, and the next [write] tries the disk again. */
  @Synchronized
  fun hold(value: T) {
    known = value
    saved = false
  }
}

fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)
