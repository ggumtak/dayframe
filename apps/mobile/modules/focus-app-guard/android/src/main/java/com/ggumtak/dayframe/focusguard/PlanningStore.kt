package com.ggumtak.dayframe.focusguard

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File

/**
 * Credential-protected, never in Auto Backup. Open only under PlanningController's lock.
 * A corrupt/newer file must never be interpreted as consent or overwritten with defaults.
 */
internal class PlanningStore(source: ByteArray?, private val persist: (ByteArray) -> Unit) {
  private constructor(file: AtomicFile) : this(read(file), { bytes -> write(file, bytes) })
  constructor(context: Context) : this(AtomicFile(path(context)))

  companion object {
    private fun path(context: Context) = File(context.noBackupFilesDir, "dayframe-planning-v1.json")
    // Older AtomicFile implementations recover the last committed state from .bak.
    fun exists(context: Context) = path(context).let { it.exists() || File(it.path + ".bak").exists() }

    private fun read(file: AtomicFile) = try {
      file.readFully()
    } catch (missing: java.io.FileNotFoundException) {
      if (file.baseFile.exists() || File(file.baseFile.path + ".bak").exists()) throw missing
      null
    }

    private fun write(file: AtomicFile, bytes: ByteArray) {
      val out = file.startWrite()
      try {
        out.write(bytes)
        file.finishWrite(out)
      } catch (error: Throwable) {
        file.failWrite(out)
        throw error
      }
    }
  }

  private val root = source?.let {
    JSONObject(it.toString(Charsets.UTF_8)).also { data -> require(data.get("version") == 1) }
  } ?: JSONObject().put("version", 1)

  var config: JSONObject?
    get() = root.optJSONObject("config")
    set(value) {
      val old = config
      if (value != null && old != null && value.getString("owner") == old.getString("owner") &&
        value.optBoolean("quietEnrolled") && value.optBoolean("quiet") && old.has("authorizedDate")) {
        value.put("authorizedDate", old.getString("authorizedDate"))
      }
      root.put("config", value)
    }

  var lastBoot: Int?
    get() = root.optInt("lastBoot", -1).takeIf { it >= 0 }
    set(value) { root.put("lastBoot", value) }

  var quiet: PlanningQuiet = PlanningQuiet(
    ruleId = root.optString("ruleId").ifEmpty { null },
    releasedThrough = root.optString("releasedThrough"),
    active = root.optJSONObject("active")?.let {
      PlanningLease(it.getString("date"), it.getLong("deadline"), it.getLong("elapsed"),
        it.optInt("boot", -1).takeIf { n -> n >= 0 }, it.getString("token"), it.optBoolean("needsResume"))
    },
    releasePending = root.optBoolean("releasePending"),
  )

  // A completion and the suppression of today's rule share a durable write. If the process
  // dies before the JS account store commits, the same owner can replay the outcome later.
  fun pending(owner: String) = root.optJSONObject("pending")?.optJSONObject(owner) ?: JSONObject()

  fun record(owner: String, entry: JSONObject) {
    val all = root.optJSONObject("pending") ?: JSONObject()
    val entries = pending(owner)
    val date = entry.getString("date")
    if (entries.optJSONObject(date)?.optString("status") != "done") entries.put(date, entry)
    root.put("pending", all.put(owner, entries))
  }

  fun acknowledge(owner: String, entries: JSONObject) {
    val current = pending(owner)
    for (date in entries.keys()) {
      val before = current.optJSONObject(date) ?: continue
      val saved = entries.getJSONObject(date)
      if (saved.getString("status") == before.getString("status") && saved.getString("at") == before.getString("at")) {
        current.remove(date)
      }
    }
    if (current.length() == 0) forget(owner)
  }

  fun forget(owner: String) { root.optJSONObject("pending")?.remove(owner) }

  fun commit() {
    root.put("ruleId", quiet.ruleId)
      .put("releasedThrough", quiet.releasedThrough)
      .put("releasePending", quiet.releasePending)
      .put("active", quiet.active?.let {
        JSONObject().put("date", it.date).put("deadline", it.deadline).put("elapsed", it.elapsed)
          .put("boot", it.boot).put("token", it.token).put("needsResume", it.needsResume)
      })
    persist(root.toString().toByteArray(Charsets.UTF_8))
  }
}
