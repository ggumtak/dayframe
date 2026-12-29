package com.ggumtak.dayframe.resolution

import java.util.Calendar
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.sin

/** How the window's light lies on one day: shares of the picture's width and height, degrees, and 0..1 warmth. */
internal data class Light(val x: Float, val y: Float, val turn: Float, val warmth: Float)

/** Text broken into lines at `size`, a share of the picture's width. */
internal data class Setting(val lines: List<String>, val size: Float)

/** A part of a picture, in its own pixels. */
internal data class Area(val x: Int, val y: Int, val width: Int, val height: Int)

/** What the picture looks like and when the next one is due, apart from Android so it can be tested. */
internal object WallRules {
  /** The picture changes in the early morning, seldom in front of the owner's eyes. */
  const val NEW_LIGHT_HOUR = 5
  const val LINE_HEIGHT = 1.55f
  /** The most of a photo held in memory, about 64 MB. */
  const val MAX_PIXELS = 4096L * 4096L
  private val RETRY_MINUTES = intArrayOf(5, 30, 120)
  /** So often is the same picture offered to Android by itself: at once, after each of the gaps, and on a week of mornings. */
  const val MAX_TRIES = 11
  private const val LINE_WIDTH = 0.76f
  /** How much of the height the text may take, below the clock and above the notifications. */
  private const val TEXT_HEIGHT = 0.28f
  private val SIZES = floatArrayOf(0.062f, 0.057f, 0.052f, 0.047f, 0.043f, 0.039f, 0.036f)
  private const val SENTENCE_END = ".!?…。"
  private const val CLOSING = "\"'”’」』)"

  fun light(day: Long): Light {
    fun wave(step: Double, start: Double) = sin(day * step + start).toFloat()
    return Light(wave(0.9, 0.3) * 0.035f, wave(0.7, 1.9) * 0.022f, wave(0.53, 0.8) * 1.6f, 0.5f + wave(0.37, 2.4) * 0.5f)
  }

  /** The day a picture drawn at `now` belongs to, counted in days since 1970. */
  fun pictureDay(now: Long, zone: TimeZone): Long =
    Math.floorDiv(now + zone.getOffset(now) - NEW_LIGHT_HOUR * 3_600_000L, 86_400_000L)

  /** Whether the picture numbered `current` is the one put up here, numbered `stored`. Anything unknown is the owner's. */
  fun mine(stored: Int, current: Int?) = stored > 0 && stored == current

  /** When a picture Android refused `failed` times is tried again: three times with growing gaps, then with the next day's light. */
  fun retryAt(failed: Int, now: Long, zone: TimeZone): Long =
    RETRY_MINUTES.getOrNull(failed - 1)?.let { now + it * 60_000L } ?: next(now, NEW_LIGHT_HOUR, zone)

  /** `retryAt` while `wanted` still has to wait for it, else 0. Another picture need not wait, nor one after the clock was set back. */
  fun heldUntil(tried: String?, wanted: String, retryAt: Long, now: Long): Long =
    if (tried == wanted && retryAt > now && retryAt - now <= 25 * 3_600_000L) retryAt else 0L

  /** Android has refused this very picture for a week. It is left at that until another is wanted or the owner asks again. */
  fun gaveUp(wall: Wall, wanted: String) = wall.tried == wanted && wall.failed >= MAX_TRIES

  /**
   * The photo the picture stands on, by its number, or null for the wall. `kept`: the one in the app, if any. With the
   * changes switched off a photo picked since is only being looked at: what takes the sentence off then is drawn on what is
   * up already, and on the wall if that photo is gone.
   */
  fun background(wall: Wall, kept: Long?): Long? =
    if (wall.on || !wall.text.isNullOrBlank()) kept.takeIf { wall.photo }
    else kept?.takeIf { wall.drawn?.startsWith("photo $it ") == true }

  /** Names a picture by all it is drawn from. The wall has new light every day; the owner's photo stays as they took it. */
  fun name(text: String?, photo: Long?, day: Long) = (if (photo != null) "photo $photo " else "wall $day ") + (text?.takeIf { it.isNotBlank() } ?: "")

  /** What is written on the picture of that name. */
  fun sentence(name: String?): String? = name?.split(' ', limit = 3)?.getOrNull(2)?.takeIf { it.isNotEmpty() }

  /**
   * Whether the picture put up here is to give way to `wanted`. With no 다짐 chosen only to take the last one off, but then
   * also when switched off: the owner took the sentence back, not just the changes.
   */
  fun outdated(wall: Wall, wanted: String) =
    if (sentence(wanted) == null) sentence(wall.drawn) != null else wall.on && wall.drawn != wanted

  /** Android did not take `wanted`, and the picture before it is still up. */
  fun refused(wall: Wall, wanted: String) = wall.tried == wanted && outdated(wall, wanted)

  /** When a picture of ours is drawn next with the app closed: again soon if it is outdated, else for the wall's new light. */
  fun nextDrawing(wall: Wall, wanted: String, now: Long, zone: TimeZone): Long? = when {
    outdated(wall, wanted) && !gaveUp(wall, wanted) -> maxOf(now + 60_000L, heldUntil(wall.tried, wanted, wall.retryAt, now))
    wall.on && sentence(wanted) != null && wanted.startsWith("wall ") -> next(now, NEW_LIGHT_HOUR, zone)
    else -> null
  }

  /** Whether the widget's turn planned for `planned` has come, though its alarm may still be on its way. */
  fun passed(planned: Long, now: Long) = planned in 1..now

  /**
   * How many times smaller a picture is read: still covering the screen where it can, and never more than [MAX_PIXELS].
   * Powers of two, the only steps every decoder takes as they are.
   */
  fun sample(width: Int, height: Int, screenWidth: Int, screenHeight: Int): Int {
    var step = 1
    while (width / (step * 2) >= screenWidth && height / (step * 2) >= screenHeight) step *= 2
    fun part(size: Int) = (size.toLong() + step - 1) / step
    while (part(width) * part(height) > MAX_PIXELS) step *= 2
    return step
  }

  /** The largest part in the middle of a picture that has the screen's shape. */
  fun middle(width: Int, height: Int, screenWidth: Int, screenHeight: Int): Area {
    val wide = width.toLong() * screenHeight > height.toLong() * screenWidth
    val w = if (wide) maxOf(1, (height.toLong() * screenWidth / screenHeight).toInt()) else width
    val h = if (wide) height else maxOf(1, (width.toLong() * screenHeight / screenWidth).toInt())
    return Area((width - w) / 2, (height - h) / 2, w, h)
  }

  /** The next time the clock in `zone` shows `hour`:00, strictly after `now`. */
  fun next(now: Long, hour: Int, zone: TimeZone): Long {
    val at = Calendar.getInstance(zone).apply {
      timeInMillis = now
      set(Calendar.HOUR_OF_DAY, hour); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }
    if (at.timeInMillis <= now) at.add(Calendar.DAY_OF_YEAR, 1)
    return at.timeInMillis
  }

  /**
   * The largest type that holds the text in a calm block; a very long one ends in "…". `measure` gives a line's width at
   * size 1. `ratio` is the picture's height over its width.
   */
  fun fit(text: String, ratio: Float, measure: (String) -> Float): Setting {
    for (size in SIZES) {
      val room = (TEXT_HEIGHT * ratio / (size * LINE_HEIGHT)).toInt()
      val lines = lines(text, LINE_WIDTH / size, measure)
      if (lines.size <= if (size >= 0.047f) minOf(4, room) else room) return Setting(lines, size)
    }
    val size = SIZES.last()
    val width = LINE_WIDTH / size
    val room = maxOf(1, (TEXT_HEIGHT * ratio / (size * LINE_HEIGHT)).toInt())
    val kept = lines(text, width, measure).take(room).toMutableList()
    var last = kept.last().trimEnd(',', '.', ' ')
    while (last.length > 1 && measure("$last…") > width) last = last.dropLast(if (last.last().isLowSurrogate()) 2 else 1).trimEnd()
    kept[kept.lastIndex] = "$last…"
    return Setting(kept, size)
  }

  /** Korean breaks between words, best after a sentence, in lines of about the same length. The owner's own line breaks stay. */
  fun lines(text: String, width: Float, measure: (String) -> Float): List<String> =
    text.split('\n').flatMap { part ->
      val words = part.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.flatMap { pieces(it, width, measure) }
      if (words.isEmpty()) emptyList() else paragraph(words, width, measure)
    }

  /** A word wider than a line, such as a link, is cut where it must be. */
  private fun pieces(word: String, width: Float, measure: (String) -> Float): List<String> {
    if (measure(word) <= width) return listOf(word)
    val out = mutableListOf<String>()
    var line = StringBuilder()
    var at = 0
    while (at < word.length) {
      val next = at + Character.charCount(word.codePointAt(at))
      val char = word.substring(at, next)
      if (line.isNotEmpty() && measure(line.toString() + char) > width) { out += line.toString(); line = StringBuilder() }
      line.append(char)
      at = next
    }
    out += line.toString()
    return out
  }

  private fun paragraph(words: List<String>, width: Float, measure: (String) -> Float): List<String> {
    // Beyond this many words it is a long text, where filling the lines matters more than balancing them.
    val fewest = filled(words, width, measure)
    if (words.size > 60 || fewest.size == 1) return fewest
    val best = listOf(fewest.size, fewest.size + 1).mapNotNull { count -> balanced(words, count, width, measure) }
      .minByOrNull { (lines, cost) -> cost + if (lines.size > fewest.size) 0.25f else 0f }
    return best?.first ?: fewest
  }

  private fun filled(words: List<String>, width: Float, measure: (String) -> Float): List<String> {
    val lines = mutableListOf(words[0])
    for (word in words.drop(1)) {
      val longer = lines.last() + " " + word
      if (measure(longer) <= width) lines[lines.lastIndex] = longer else lines += word
    }
    return lines
  }

  private fun balanced(words: List<String>, count: Int, width: Float, measure: (String) -> Float): Pair<List<String>, Float>? {
    if (count > words.size) return null
    val even = minOf(width, measure(words.joinToString(" ")) / count)
    // cost[k][i]: the first i words in k lines.
    val cost = Array(count + 1) { FloatArray(words.size + 1) { Float.MAX_VALUE } }
    val from = Array(count + 1) { IntArray(words.size + 1) }
    cost[0][0] = 0f
    for (k in 1..count) for (end in k..words.size) for (start in end - 1 downTo k - 1) {
      val wide = measure(words.subList(start, end).joinToString(" "))
      if (wide > width) break
      if (cost[k - 1][start] == Float.MAX_VALUE) continue
      val off = abs(wide - even) / width
      val total = cost[k - 1][start] + off * off - if (end < words.size) rest(words[end - 1]) else 0f
      if (total < cost[k][end]) { cost[k][end] = total; from[k][end] = start }
    }
    if (cost[count][words.size] == Float.MAX_VALUE) return null
    val lines = ArrayDeque<String>()
    var end = words.size
    for (k in count downTo 1) { lines.addFirst(words.subList(from[k][end], end).joinToString(" ")); end = from[k][end] }
    return lines.toList() to cost[count][words.size]
  }

  /** How good a place to break the word is. */
  private fun rest(word: String): Float {
    val end = word.trimEnd { it in CLOSING }.lastOrNull() ?: return 0f
    return if (end in SENTENCE_END) 0.2f else if (end == ',') 0.05f else 0f
  }
}
