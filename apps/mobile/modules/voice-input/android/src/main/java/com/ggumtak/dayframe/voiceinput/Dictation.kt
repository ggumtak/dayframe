package com.ggumtak.dayframe.voiceinput

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/** What the recogniser is asked. Nothing is recorded, kept or logged here: the words go to JS and are forgotten. */
internal fun request(language: String): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
  .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
  .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
  .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
  .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
  .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, Speech.QUIET_MS.toInt())
  .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, Speech.QUIET_MS.toInt())
  .apply {
    // One session over all pauses, where the recogniser can do it. The others ignore this and are started again.
    if (Build.VERSION.SDK_INT >= 33) {
      putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS)
    }
  }

/** One dictation, from the tap to its end. Whatever ends it, the recogniser and with it the microphone are let go. Main thread only. */
internal class Dictation(
  private val context: Context,
  private val onDevice: Boolean,
  language: String,
  private val inFront: () -> Boolean,
  private val tell: (type: String, text: String) -> Unit,
) {
  private val intent = request(language)
  private val main = Handler(Looper.getMainLooper())
  private val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
  private val speech = Speech(SystemClock::elapsedRealtime)
  private val startMode = audio?.mode ?: AudioManager.MODE_NORMAL
  private var recognizer: SpeechRecognizer? = null
  private var listening = false
  private var ready = false
  private var over = false
  private var startedAt = 0L
  private var stoppedAt = 0L

  fun start() {
    startedAt = SystemClock.elapsedRealtime()
    if (startMode == AudioManager.MODE_IN_CALL) return finish(End.CALL)
    listen(fresh = true)
    if (!over) main.postDelayed(watch, WATCH_MS)
  }

  /** The owner's tap: the words still on their way come first. */
  fun stop(end: End = End.STOPPED) {
    if (over || speech.stopping != null) return
    speech.stop(end)
    if (!listening) return finish(end)
    stoppedAt = SystemClock.elapsedRealtime()
    runCatching { recognizer?.stopListening() }.onFailure { finish(end) }
  }

  /** For an end that cannot wait: the words shown so far are final. */
  fun finish(end: End) {
    if (over) return
    speech.result(null)?.let { tell("final", it) }
    over = true
    main.removeCallbacksAndMessages(null)
    release()
    tell("end", end.code)
  }

  private fun release() {
    val old = recognizer ?: return
    recognizer = null
    listening = false
    runCatching { old.setRecognitionListener(null) }
    runCatching { old.cancel() }
    runCatching { old.destroy() }
  }

  @SuppressLint("NewApi") // onDevice comes from a check that runs only on 31 and later.
  private fun listen(fresh: Boolean) {
    if (over) return
    // Never behind another app: the watch below looks only once a second.
    if (!inFront()) return finish(End.BACKGROUND)
    if (fresh) release()
    try {
      val current = recognizer ?: (if (onDevice) SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        else SpeechRecognizer.createSpeechRecognizer(context)).also {
          recognizer = it
          it.setRecognitionListener(Listener(it))
        }
      speech.partBegins()
      listening = true
      current.startListening(intent)
    } catch (_: SecurityException) {
      finish(End.PERMISSION)
    } catch (_: RuntimeException) {
      finish(End.OTHER)
    }
  }

  private fun go(next: Next) {
    listening = false
    when (next) {
      is Next.Done -> finish(next.end)
      // Not from inside the callback: some recognisers still count as busy there.
      is Next.Again -> main.postDelayed({ if (speech.stopping != null) finish(speech.stopping!!) else listen(next.fresh) }, next.delay)
    }
  }

  private val watch = object : Runnable {
    override fun run() {
      if (over) return
      val time = SystemClock.elapsedRealtime()
      val mode = audio?.mode ?: startMode
      when {
        !inFront() -> finish(End.BACKGROUND)
        mode != startMode && mode in CALL_MODES -> finish(End.CALL)
        speech.stopping != null -> if (time - stoppedAt > LAST_WORDS_MS) finish(speech.stopping!!)
        !ready && time - startedAt > READY_MS -> finish(End.BUSY)
        speech.quiet() -> stop(End.QUIET)
      }
      if (!over) main.postDelayed(this, WATCH_MS)
    }
  }

  /** Tied to its recogniser, so that a late word of one already let go is not taken for the next. */
  private inner class Listener(private val mine: SpeechRecognizer) : RecognitionListener {
    private fun current() = !over && recognizer === mine
    private fun words(results: Bundle?) = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
    private fun part(results: Bundle?) { speech.result(words(results))?.let { tell("final", it) } }

    override fun onReadyForSpeech(params: Bundle?) {
      if (!current() || ready) return
      ready = true
      tell("ready", "")
    }
    override fun onBeginningOfSpeech() { if (current()) speech.voice() }
    override fun onPartialResults(partialResults: Bundle?) {
      if (current()) speech.partial(words(partialResults).orEmpty())?.let { tell("partial", it) }
    }
    override fun onSegmentResults(segmentResults: Bundle) { if (current()) part(segmentResults) }
    override fun onEndOfSegmentedSession() {
      if (!current()) return
      part(null)
      go(speech.afterPart())
    }
    override fun onResults(results: Bundle?) {
      if (!current()) return
      part(results)
      go(speech.afterPart())
    }
    override fun onError(error: Int) {
      if (!current()) return
      part(null)
      go(speech.afterError(error))
    }
    override fun onRmsChanged(rmsdB: Float) {}
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onEvent(eventType: Int, params: Bundle?) {}
  }

  private companion object {
    const val WATCH_MS = 1000L
    const val READY_MS = 8000L
    const val LAST_WORDS_MS = 3000L
    val CALL_MODES = setOf(AudioManager.MODE_RINGTONE, AudioManager.MODE_IN_CALL, AudioManager.MODE_IN_COMMUNICATION)
  }
}
