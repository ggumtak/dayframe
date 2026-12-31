package com.ggumtak.dayframe.widgetquickadd

import android.content.Context
import com.ggumtak.dayframe.resolution.Kept
import com.ggumtak.dayframe.resolution.text
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/**
 * Written in the 관찰일기 widget's window and not yet in the diary. `at` and `zone` say which day it belongs to.
 * `owner`: the account signed in when it was written. Null: nobody was, and the next one to sign in gets it.
 * `seen`: set once the app began to put it in the diary, so it may be there already. How often its day held the same words
 * before that.
 */
internal data class DiaryNote(
  val id: String, val text: String, val at: Long, val zone: String, val owner: String?, val seen: Int? = null,
)

/** What waits, what is half written (by account, [NOBODY] while nobody is signed in), and who is signed in. */
internal data class DiaryPad(
  val account: String? = null, val notes: List<DiaryNote> = emptyList(), val drafts: Map<String, String> = emptyMap(),
) {
  fun draft(owner: String?) = drafts[owner ?: NOBODY].orEmpty()

  fun withDraft(owner: String?, text: String): DiaryPad {
    val key = owner ?: NOBODY
    return copy(drafts = if (text.isBlank()) drafts - key else drafts + (key to text))
  }

  /**
   * What a window holds now. `owner`: whose window it is, `before`: what it filed last. An account that signed in while a
   * window of nobody was open got `before` at the end of its own draft ([signedIn]), and gets the rest in its place.
   */
  fun filed(owner: String?, before: String, text: String): DiaryPad {
    if (owner != null || account == null) return withDraft(owner, text)
    val mine = draft(account)
    val rest = if (before.isBlank()) mine else if (mine == before) "" else mine.removeSuffix("\n\n$before")
    return withDraft(account, joined(rest, text))
  }

  /** The draft became a note. Null when there is no room: what comes never pushes out what waits. */
  fun saved(note: DiaryNote, before: String = ""): DiaryPad? =
    if (notes.size >= MAX_WAITING || notes.sumOf { it.text.length } + note.text.length > MAX_CHARS) null
    else copy(notes = notes + note.copy(owner = note.owner ?: account)).filed(note.owner, before, "")

  private fun joined(first: String, last: String) = listOf(first, last).filter { it.isNotBlank() }.joinToString("\n\n")

  fun signedIn(id: String): DiaryPad {
    val draft = joined(draft(id), draft(null))
    return copy(account = id, notes = notes.map { if (it.owner == null) it.copy(owner = id) else it })
      .withDraft(null, "").withDraft(id, draft)
  }

  /** What the account that left wrote stays its own until it is back. */
  fun signedOut() = copy(account = null)
  fun of(id: String) = notes.filter { it.owner == id }
  fun tried(id: String, seen: Int) = copy(notes = notes.map { if (it.id == id) it.copy(seen = seen) else it })
  fun without(ids: Collection<String>) = copy(notes = notes.filter { it.id !in ids })

  companion object {
    const val NOBODY = ""
    const val MAX_WAITING = 500
    const val MAX_CHARS = 2_000_000
  }
}

/** The widget's writing, on disk before the window closes: the app may not run for days, and takes it when it does. */
internal object DiaryNotes {
  /** Its own thread, so typing never waits for the disk. In order: a draft is never written after the note it became. */
  val filing = Executors.newSingleThreadExecutor { Thread(it, "dayframe-diary-notes") }
  private val kept = Kept("diary-notes.json", DiaryPad(), ::parse, ::format)

  /** Told when something new waits, while the app runs. */
  @Volatile var listener: (() -> Unit)? = null

  fun pad(context: Context): DiaryPad = kept.read(context)

  @Synchronized
  fun signedIn(context: Context, account: String): List<DiaryNote> {
    kept.write(context, kept.read(context).signedIn(account))
    return kept.read(context).of(account)
  }

  @Synchronized
  fun signedOut(context: Context) = put(context, kept.read(context).signedOut())

  @Synchronized
  fun setDraft(context: Context, owner: String?, before: String, text: String) = put(context, kept.read(context).filed(owner, before, text))

  /** False when there is no room. Throws when the disk refuses it. Either way the draft stays. */
  @Synchronized
  fun save(context: Context, owner: String?, before: String, text: String, at: Long, zone: String): Boolean {
    val note = DiaryNote(UUID.randomUUID().toString(), text, at, zone, owner)
    kept.write(context, kept.read(context).saved(note, before) ?: return false)
    return true
  }

  @Synchronized
  fun tried(context: Context, id: String, seen: Int) = kept.write(context, kept.read(context).tried(id, seen))

  @Synchronized
  fun drop(context: Context, ids: List<String>) = kept.write(context, kept.read(context).without(ids))

  /** What a full disk refuses still counts while this process lives, and goes with the next write. */
  private fun put(context: Context, pad: DiaryPad) {
    try {
      kept.write(context, pad)
    } catch (error: Exception) {
      kept.hold(pad)
      throw error
    }
  }

  internal fun parse(json: JSONObject): DiaryPad {
    val notes = json.getJSONArray("notes")
    val drafts = json.getJSONObject("drafts")
    return DiaryPad(json.text("account"), List(notes.length()) { at ->
      notes.getJSONObject(at).let {
        DiaryNote(it.getString("id"), it.getString("text"), it.getLong("at"), it.getString("zone"), it.text("owner"), if (it.has("seen")) it.getInt("seen") else null)
      }
    }, drafts.keys().asSequence().associateWith { drafts.getString(it) })
  }

  internal fun format(pad: DiaryPad): JSONObject = JSONObject().put("account", pad.account)
    .put("notes", JSONArray(pad.notes.map {
      JSONObject().put("id", it.id).put("text", it.text).put("at", it.at).put("zone", it.zone).put("owner", it.owner).put("seen", it.seen)
    }))
    .put("drafts", JSONObject().apply { pad.drafts.forEach { (owner, text) -> put(owner, text) } })
}

/**
 * What the time button puts at the cursor: the time as a line of its own with an empty line before it. The same as
 * `insertDiaryTime` in src/features/diary/model.ts. Change them together.
 */
internal fun timeSnippet(before: String, hhmm: String): String =
  (if (before.isEmpty() || before.endsWith("\n\n")) "" else if (before.endsWith("\n")) "\n" else "\n\n") + hhmm + "\n"
