package com.ggumtak.dayframe.resolution

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/** `owner`: the account signed in when it came. Null: nobody was, and the next one to sign in gets it. */
internal data class SharedText(val id: String, val text: String, val owner: String?)

/** What waits, and who is signed in. */
internal data class Shares(val account: String? = null, val texts: List<SharedText> = emptyList()) {
  /** Null when there is no room: what comes never pushes out what waits. */
  fun plus(id: String, text: String): Shares? =
    if (texts.size >= MAX_WAITING || texts.sumOf { it.text.length } + text.length > MAX_CHARS) null
    else copy(texts = texts + SharedText(id, text, account))

  fun signedIn(id: String) = Shares(id, texts.map { if (it.owner == null) it.copy(owner = id) else it })
  fun signedOut() = copy(account = null)
  fun of(id: String) = texts.filter { it.owner == id }
  fun without(ids: Collection<String>) = copy(texts = texts.filter { it.id !in ids })

  companion object {
    const val MAX_WAITING = 100
    const val MAX_CHARS = 2_000_000
  }
}

/** Text shared to Dayframe, kept until the app has it on screen: it may still have to start, or wait for a sign-in. */
internal object Shared {
  /** Its own thread, so neither the screen nor a picture being drawn waits for the disk. */
  val filing = Executors.newSingleThreadExecutor { Thread(it, "dayframe-resolution-shared") }
  private val kept = Kept("resolution-shared.json", Shares(), { json ->
    val texts = json.getJSONArray("texts")
    Shares(json.text("account"), List(texts.length()) { at -> texts.getJSONObject(at).let { SharedText(it.getString("id"), it.getString("text"), it.text("owner")) } })
  }, { shares ->
    JSONObject().put("account", shares.account)
      .put("texts", JSONArray(shares.texts.map { JSONObject().put("id", it.id).put("text", it.text).put("owner", it.owner) }))
  })

  /** Told when something new waits, while the app runs. */
  @Volatile var listener: (() -> Unit)? = null

  /** The texts waiting for the account that is signed in now. */
  @Synchronized
  fun signedIn(context: Context, account: String): List<SharedText> {
    kept.write(context, kept.read(context).signedIn(account))
    return kept.read(context).of(account)
  }

  /** What waits for the account that left stays its own until it is back. */
  @Synchronized
  fun signedOut(context: Context) = kept.write(context, kept.read(context).signedOut())

  /** False when there is no room. */
  @Synchronized
  fun add(context: Context, text: String): Boolean {
    kept.write(context, kept.read(context).plus(UUID.randomUUID().toString(), text) ?: return false)
    return true
  }

  @Synchronized
  fun drop(context: Context, ids: List<String>) = kept.write(context, kept.read(context).without(ids))

  /** A browser or YouTube sends the address as the text and the page's name as the subject: together they still mean something later. */
  fun textOf(subject: String?, text: String?): String? {
    val body = text?.trim().orEmpty()
    val name = subject?.trim().orEmpty()
    val link = Regex("https?://\\S+").matches(body)
    return (if (body.isEmpty()) name else if (link && name.isNotEmpty()) "$name\n$body" else body).ifEmpty { null }
  }
}

/**
 * 공유 > Dayframe. It only keeps the text and brings the app to the front as its icon would, so the text needs no room
 * in a link and MainActivity gets no new kind of intent. Nothing is seen of it, and it leaves once the text is on disk.
 */
class ShareActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState != null || intent.action != Intent.ACTION_SEND) return finish()
    val app = applicationContext
    val text = runCatching {
      Shared.textOf(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
    }.getOrNull() ?: return leave()
    Shared.filing.execute {
      val kept = runCatching { Shared.add(app, text) }.getOrDefault(false)
      runOnUiThread {
        if (!kept) Toast.makeText(app, R.string.dayframe_resolution_share_failed, Toast.LENGTH_LONG).show()
        leave()
        if (kept) Shared.listener?.invoke()
      }
    }
  }

  private fun leave() {
    runCatching { packageManager.getLaunchIntentForPackage(packageName)?.let(::startActivity) }
    finish()
  }
}
