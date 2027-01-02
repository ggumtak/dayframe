package com.ggumtak.dayframe.focuslive

/**
 * What follows the focus timer by itself (the break, the next round), as JavaScript wrote it (`nextText` in chain.ts): a
 * line for each, every one beginning where the one before ends. Empty for what cannot be read whole: then nothing
 * follows, as before there were any.
 */
internal fun parseNext(text: String): List<LiveState> = if (text.isEmpty()) emptyList() else runCatching {
  text.split('\n').map { line ->
    val part = line.split(',').map(::unpacked)
    LiveState(
      phase = part[0].also { check(it == "focus" || it == "break") }, isCountdown = true, targetEpochMs = part[1].toLong(),
      pausedText = "", title = part[2], badgeText = part[3], subtitle = part[4], progress = 0, progressMax = 1000,
      canExtend = part[5] == "1", accentColor = part[6], session = part[7],
    )
  }
}.getOrDefault(emptyList())

internal fun nextText(next: List<LiveState>): String = next.joinToString("\n") {
  listOf(it.phase, it.targetEpochMs.toString(), it.title, it.badgeText, it.subtitle, if (it.canExtend) "1" else "0", it.accentColor, it.session)
    .joinToString(",", transform = ::packed)
}

/** What is to be seen at `now`: this, or what has followed it since. With all of them over it is the last one. */
internal fun LiveState.at(now: Long): LiveState = begunBy(now).lastOrNull() ?: this

/** What has followed this by `now`, in order, `savedAt` being the moment each began. */
internal fun LiveState.begunBy(now: Long): List<LiveState> = generateSequence(this) { state ->
  if (pillEnded(state, now) && state.next.isNotEmpty()) state.next.first().copy(next = state.next.drop(1), savedAt = state.targetEpochMs) else null
}.drop(1).toList()

private const val BEGUN_KEPT = 20

/** The rounds and breaks that began without the app, a line for each: its moment and its name. */
internal fun keepBegun(kept: String, begun: List<LiveState>): String {
  val names = begun.map { it.session }
  return (kept.split('\n').filter { it.isNotEmpty() && it.substringAfter(' ') !in names } + begun.map { "${it.savedAt} ${it.session}" })
    .takeLast(BEGUN_KEPT).joinToString("\n")
}

/** When `session` began without the app, or 0. */
internal fun begunAt(kept: String, session: String): Long = if (session.isEmpty()) 0
  else kept.split('\n').firstOrNull { it.substringAfter(' ', "") == session }?.substringBefore(' ')?.toLongOrNull() ?: 0

/** A moment late: an alarm that came early would find the old one still running. */
private const val PHASE_MARGIN_MS = 50L

/** When something takes the place of this one by itself, or null. A pause holds everything up. */
internal fun nextPhaseAt(state: LiveState): Long? =
  if (state.isPaused || !state.isCountdown || state.next.isEmpty()) null else state.targetEpochMs + PHASE_MARGIN_MS

/** The dark mode's accents, 민트 and 노랑 (src/features/settings/palettes.ts; chain.test.ts holds the two together). */
private val DARK_ACCENTS = setOf("#638CFF", "#8780FF", "#4CD3C6", "#F4B844", "#D7DCE6")
private val MINT = setOf("#107E77", "#4CD3C6")

/** A break's colour beside this accent: 민트, or 노랑 where the accent is 민트 itself. */
internal fun breakAccent(accent: String): String {
  val hex = accent.uppercase()
  val dark = hex in DARK_ACCENTS
  return if (hex in MINT) { if (dark) "#F4B844" else "#AE6100" } else if (dark) "#4CD3C6" else "#107E77"
}
