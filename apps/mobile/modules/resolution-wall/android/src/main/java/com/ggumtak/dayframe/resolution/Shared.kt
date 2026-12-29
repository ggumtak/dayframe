package com.ggumtak.dayframe.resolution

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import org.json.JSONArray

/** Text shared to Dayframe, kept until the app has it on screen: it may still have to start, or wait for a sign-in. */
internal object Shared {
  private const val KEY = "texts"
  private const val MAX_CHARS = 20_000
  private const val MAX_WAITING = 20

  /** Told when something new waits, while the app runs. */
  @Volatile var listener: (() -> Unit)? = null

  private fun prefs(context: Context) = context.getSharedPreferences("resolution-shared", Context.MODE_PRIVATE)
  @Synchronized
  fun waiting(context: Context) = read(context)

  private fun read(context: Context): List<String> = runCatching {
    val stored = JSONArray(prefs(context).getString(KEY, "[]"))
    List(stored.length()) { stored.getString(it) }
  }.getOrDefault(emptyList())
  private fun write(context: Context, texts: List<String>) { prefs(context).edit().putString(KEY, JSONArray(texts).toString()).commit() }

  @Synchronized
  fun add(context: Context, text: String) = write(context, (read(context) + text).takeLast(MAX_WAITING))

  /** The first `count` are on screen now. */
  @Synchronized
  fun drop(context: Context, count: Int) = write(context, read(context).drop(count))

  /** A browser or YouTube sends the address as the text and the page's name as the subject: together they still mean something later. */
  fun textOf(subject: String?, text: String?): String? {
    val body = text?.trim().orEmpty()
    val name = subject?.trim().orEmpty()
    val link = Regex("https?://\\S+").matches(body)
    val whole = if (body.isEmpty()) name else if (link && name.isNotEmpty()) "$name\n$body" else body
    if (whole.isEmpty()) return null
    if (whole.length <= MAX_CHARS) return whole
    return whole.take(if (whole[MAX_CHARS - 1].isHighSurrogate()) MAX_CHARS - 1 else MAX_CHARS)
  }
}

/**
 * 공유 > Dayframe. It only keeps the text and brings the app to the front as its icon would, so the text needs no room
 * in a link and MainActivity gets no new kind of intent.
 */
class ShareActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    runCatching {
      if (savedInstanceState != null || intent.action != Intent.ACTION_SEND) return@runCatching
      val text = Shared.textOf(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
      if (text != null) Shared.add(this, text)
      packageManager.getLaunchIntentForPackage(packageName)?.let(::startActivity)
      if (text != null) Shared.listener?.invoke()
    }
    finish()
  }
}
