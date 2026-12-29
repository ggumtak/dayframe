package com.ggumtak.dayframe.voiceinput

/** Why a dictation ended. The names are what JS gets. */
internal enum class End(val code: String) {
  STOPPED("stopped"), QUIET("quiet"), BACKGROUND("background"), CALL("call"), NETWORK("network"), LANGUAGE("language"),
  BUSY("busy"), MICROPHONE("microphone"), PERMISSION("permission"), OTHER("other"),
}

internal sealed interface Next {
  /** Listen on after `delay` ms, with a new recogniser when the old one may be stuck. */
  data class Again(val delay: Long, val fresh: Boolean = false) : Next
  data class Done(val end: End) : Next
}

/**
 * What to do with what the recogniser says, without Android in it. A recogniser that ends at every pause is started
 * again until the owner stops, nothing was said for long, or it fails. Words that were only shown so far become final when
 * their part ends without a result, so none are lost.
 */
internal class Speech(private val now: () -> Long) {
  var shown = ""
    private set
  var stopping: End? = null
    private set
  private var heard = false
  /** A sound that may be a voice. Noise makes these too. */
  private var lastHeard = now()
  private var lastWords = now()
  private var empty = 0
  private var partStarted = 0L
  private var spoken = false
  private var short = 0
  private var failures = 0

  fun partBegins() {
    partStarted = now()
    spoken = false
  }

  fun voice() { lastHeard = now() }

  /** The words of the part so far, or null when nothing changed. */
  fun partial(text: String): String? {
    if (text.isBlank() || text == shown) return null
    heardSomething()
    shown = text
    return text
  }

  /** A part is over: its words, or the last ones shown when the recogniser gave none. */
  fun result(text: String?): String? {
    val words = text?.trim().orEmpty().ifEmpty { shown.trim() }
    shown = ""
    if (words.isEmpty()) return null
    heardSomething()
    return words
  }

  private fun heardSomething() {
    heard = true
    lastHeard = now()
    lastWords = lastHeard
    spoken = true
    empty = 0
    short = 0
    failures = 0
  }

  fun stop(end: End) { if (stopping == null) stopping = end }

  /** Sounds without a word put the end off only so far. */
  fun quiet(): Boolean {
    val limit = if (heard) QUIET_MS else NOTHING_MS
    return now() - lastHeard >= limit || now() - lastWords >= limit + NOISE_MS
  }

  /** After a part that ended in the usual way: with words, or because nobody spoke. */
  fun afterPart(): Next {
    stopping?.let { return Next.Done(it) }
    if (!spoken) empty++
    if (quiet() || empty > MAX_EMPTY) return Next.Done(End.QUIET)
    // A recogniser that gives up at once must not be started for ever.
    if (now() - partStarted < SHORT_MS) short++ else short = 0
    if (short > MAX_SHORT) return Next.Done(End.BUSY)
    return Next.Again(if (short > 0) 300L * short else 40L)
  }

  /** `code`: a SpeechRecognizer.ERROR_ value. */
  fun afterError(code: Int): Next {
    stopping?.let { return Next.Done(it) }
    return when (code) {
      6, 7 -> afterPart() // SPEECH_TIMEOUT, NO_MATCH
      // NETWORK_TIMEOUT, NETWORK, SERVER. A weak moment in the middle of speech gets one more try.
      1, 2, 4 -> if (heard && ++failures == 1) Next.Again(400, fresh = true) else Next.Done(End.NETWORK)
      3 -> Next.Done(End.MICROPHONE) // AUDIO
      9 -> Next.Done(End.PERMISSION) // INSUFFICIENT_PERMISSIONS
      12, 13 -> Next.Done(End.LANGUAGE) // LANGUAGE_NOT_SUPPORTED, LANGUAGE_UNAVAILABLE
      10 -> Next.Done(End.BUSY) // TOO_MANY_REQUESTS
      // CLIENT, RECOGNIZER_BUSY, SERVER_DISCONNECTED: often gone with a new recogniser a moment later.
      else -> if (++failures > MAX_FAILURES) Next.Done(if (code == 8) End.BUSY else End.OTHER) else Next.Again(400L * failures, fresh = true)
    }
  }

  companion object {
    /** A long silence ends it. Shorter while nothing was said at all: likely a tap by mistake. */
    const val QUIET_MS = 60_000L
    const val NOTHING_MS = 20_000L
    const val NOISE_MS = 20_000L
    /** Parts in a row without a word. */
    const val MAX_EMPTY = 25
    private const val SHORT_MS = 700L
    private const val MAX_SHORT = 4
    private const val MAX_FAILURES = 2
  }
}
