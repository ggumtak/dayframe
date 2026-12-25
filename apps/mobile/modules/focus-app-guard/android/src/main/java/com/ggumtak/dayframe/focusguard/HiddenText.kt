package com.ggumtak.dayframe.focusguard

import org.json.JSONArray
import org.json.JSONObject

/** One message of a chat, or the whole text of any other notification (`at` 0, no sender). */
internal data class HiddenMessage(val at: Long, val sender: String, val text: String)

/** How the texts of a hidden notification are divided, added to and shown. */
internal object HiddenText {
  /** Android 12 and later cut the text of a notification at 1,024 characters. */
  private const val MAX_CHARS = 1_000
  /** One message, leaving room for its sender. */
  private const val MAX_MESSAGE = 900
  private const val MAX_SENDER = 50
  /** What an opened notification shows without cutting its end, and roughly how much fits on a line of it. */
  private const val MAX_LINES = 10
  private const val LINE = 35

  fun of(entry: JSONObject): List<HiddenMessage> {
    // Without `m`: saved by an earlier version.
    val saved = entry.optJSONArray("m") ?: return listOf(HiddenMessage(0, "", entry.optString("x")))
    return (0 until saved.length()).mapNotNull { saved.optJSONObject(it) }
      .map { HiddenMessage(it.optLong("a"), it.optString("s"), it.optString("x")) }
  }

  fun put(entry: JSONObject, messages: List<HiddenMessage>): JSONObject =
    entry.put("m", JSONArray(messages.map { JSONObject().put("a", it.at).put("s", it.sender).put("x", it.text) }))

  /** A message as shown under `title`: with its sender unless that is the title. */
  fun line(message: HiddenMessage, title: String): String =
    if (message.sender.isEmpty() || message.sender == title) message.text else "${message.sender}: ${message.text}"

  /**
   * The messages of a chat nobody has read yet. One without a sender is the owner's own reply, so what came before it
   * was read. Some apps never name a sender: then the last has none either, and all are kept.
   */
  fun unread(messages: List<HiddenMessage>): List<HiddenMessage> =
    if (messages.isEmpty() || messages.last().sender.isEmpty()) messages
    else messages.drop(messages.indexOfLast { it.sender.isEmpty() } + 1)

  /** Too long for one notification: in parts, at a line or word break where there is one. */
  fun split(messages: List<HiddenMessage>): List<HiddenMessage> = messages.flatMap { long ->
    val message = long.copy(sender = long.sender.take(MAX_SENDER))
    val parts = ArrayList<HiddenMessage>()
    var rest = message.text
    while (rest.length > MAX_MESSAGE) {
      val end = rest.lastIndexOfAny(charArrayOf('\n', ' '), MAX_MESSAGE).takeIf { it > MAX_MESSAGE / 2 }
        ?: if (rest[MAX_MESSAGE - 1].isHighSurrogate()) MAX_MESSAGE - 1 else MAX_MESSAGE
      parts += message.copy(text = rest.take(end))
      rest = rest.drop(end).trimStart()
    }
    if (rest.isNotEmpty() || parts.isEmpty()) parts += message.copy(text = rest)
    parts
  }

  /**
   * Those of `new` that `old` does not hold: apps send a chat's history again with each message. The same message has
   * the same time; when no time matches, the longest end of `old` that starts `new` is taken for the history.
   */
  fun fresh(old: List<HiddenMessage>, new: List<HiddenMessage>): List<HiddenMessage> {
    val known = old.filterTo(HashSet()) { it.at != 0L }
    val unknown = new.filter { it !in known }
    // The same words again, alone and at another time, are another message.
    if (unknown.size < new.size || (new.size == 1 && new[0].at != 0L)) return unknown
    val again = (minOf(old.size, new.size) downTo 1).firstOrNull { count ->
      old.takeLast(count).zip(new.take(count)).all { (a, b) -> a.sender == b.sender && a.text == b.text }
    }
    return new.drop(again ?: 0)
  }

  /** Whether `new` is `old` with lines added (a notification that is no chat and grows). */
  fun grew(old: HiddenMessage, new: HiddenMessage): Boolean =
    old.at == 0L && new.at == 0L && (old.text.isEmpty() || "\n${new.text}\n".contains("\n${old.text}\n"))

  /** Divides messages into notifications whose whole text can be read, oldest first. */
  fun pack(messages: List<HiddenMessage>, title: String): List<List<HiddenMessage>> {
    val packs = ArrayList<MutableList<HiddenMessage>>()
    var chars = 0
    var lines = 0
    for (message in messages) {
      val text = line(message, title)
      val height = text.lines().sumOf { maxOf(1, (it.length + LINE - 1) / LINE) }
      if (packs.isEmpty() || chars + text.length > MAX_CHARS || lines + height > MAX_LINES) {
        packs.add(ArrayList())
        chars = 0
        lines = 0
      }
      packs.last().add(message)
      chars += text.length + 1
      lines += height
    }
    return packs
  }
}
