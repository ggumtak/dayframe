package com.ggumtak.dayframe.meditation

import android.content.Context
import android.util.AtomicFile
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal class Journal(context: Context, val owner: String) {
  val dir = File(context.noBackupFilesDir, "meditation/" + UUID.fromString(owner))
  val tracks = File(dir, "tracks")
  private val file = AtomicFile(File(dir, "journal"))
  var data = load()
    private set

  private fun load(): JSONObject {
    val empty = JSONObject().put("queue", org.json.JSONArray()).put("tracks", JSONObject()).put("generation", 0)
    if (!file.baseFile.exists() && !File(dir,"journal.bak").exists()) return empty
    val raw = String(file.readFully(), Charsets.UTF_8)
    return try {
      JSONObject(raw).also { it.getJSONArray("queue"); it.getJSONObject("tracks"); it.getLong("generation") }
    } catch (_: JSONException) {
      // An unreadable journal would block every focus start. Set it aside and keep the imported files.
      check(file.baseFile.renameTo(File(dir,"journal.unreadable")))
      tracks.listFiles()?.filter { runCatching { UUID.fromString(it.name) }.isSuccess }
        ?.forEach { empty.getJSONObject("tracks").put(it.name,"\u266A") }
      empty
    }
  }

  // Set aside when a session starts, and given up only so that its end can still be written on a full phone.
  private val spare = File(dir,"spare")
  fun reserveSpace() { runCatching { if (!spare.exists()) spare.writeBytes(ByteArray(262144 + file.baseFile.length().toInt())) } }
  fun freeSpace() = spare.delete()

  // Only the coordinator mutates the journal. Publish only after a committed batch.
  fun edit(change: (JSONObject) -> Unit) {
    val next = JSONObject(data.toString())
    change(next)
    val bytes = next.toString().toByteArray()
    check(bytes.size <= 2_000_000)
    val stream = file.startWrite()
    try {
      stream.write(bytes)
      stream.fd.sync()
      file.finishWrite(stream)
    } catch (e: Throwable) {
      file.failWrite(stream)
      throw e
    }
    check(file.readFully().contentEquals(bytes))
    data = next
  }

  fun clean() {
    tracks.mkdirs()
    tracks.listFiles()?.forEach {
      if (!data.getJSONObject("tracks").has(it.name)) it.delete()
    }
  }

  fun source(id: String): File {
    check(data.getJSONObject("tracks").has(id))
    return File(tracks, UUID.fromString(id).toString()).also { check(it.isFile) }
  }
}
