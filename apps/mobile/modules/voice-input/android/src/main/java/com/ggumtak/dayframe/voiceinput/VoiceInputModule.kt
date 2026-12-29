package com.ggumtak.dayframe.voiceinput

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.SpeechRecognizer
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.annotation.RequiresApi
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class VoiceInputModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  // Main thread only.
  private var dictation: Dictation? = null

  private val context: Context? get() = appContext.reactContext

  override fun definition() = ModuleDefinition {
    Name("DayframeVoiceInput")
    Events("voice")

    /** What this phone can do for `language`: `device` is ready, downloadable or none; `phone` its usual recogniser. */
    AsyncFunction("check") { language: String, promise: Promise ->
      val context = context
      if (context == null) promise.resolve(mapOf("device" to "none", "phone" to false))
      else onDevice(context, language) { device ->
        promise.resolve(mapOf("device" to device, "phone" to SpeechRecognizer.isRecognitionAvailable(context)))
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("start") { id: Int, onDevice: Boolean, language: String ->
      dictation?.finish(End.STOPPED)
      val context = context ?: return@AsyncFunction false
      // The owner may have left while the phone was asked what it can do.
      if (!inFront()) return@AsyncFunction false
      val next = Dictation(context, onDevice, language, ::inFront) { type, text ->
        if (type == "end") dictation = null
        sendEvent("voice", mapOf("id" to id, "type" to type, "text" to text))
      }
      dictation = next
      next.start()
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") { dictation?.stop() }.runOnQueue(Queues.MAIN)

    /** At once, with the words shown so far. */
    AsyncFunction("finish") { dictation?.finish(End.STOPPED) }.runOnQueue(Queues.MAIN)

    /** Only ever after the owner's tap on the button that says so. */
    AsyncFunction("download") { language: String ->
      val context = context
      if (Build.VERSION.SDK_INT < 33 || context == null) return@AsyncFunction false
      val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      recognizer.triggerModelDownload(request(language))
      main.postDelayed({ recognizer.destroy() }, 10_000)
      true
    }.runOnQueue(Queues.MAIN)

    /**
     * The field now. `settle` ends the syllable being composed: only for a tap that shows the owner is not typing.
     */
    AsyncFunction("readField") { field: EditText, settle: Boolean ->
      if (settle && composing(field)) {
        BaseInputConnection.removeComposingSpans(field.text)
        restartInput(field)
      }
      mapOf(
        "text" to field.text.toString(), "start" to minOf(field.selectionStart, field.selectionEnd),
        "end" to maxOf(field.selectionStart, field.selectionEnd), "focused" to field.isFocused,
        "composing" to composing(field),
      )
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("replaceInField") { field: EditText, change: Replacement -> replace(field, change) }.runOnQueue(Queues.MAIN)

    // Leaving the app, the lock screen, a call that covers it: the microphone is let go at once.
    OnActivityEntersBackground { main.post { dictation?.finish(End.BACKGROUND) } }
    OnActivityDestroys { main.post { dictation?.finish(End.BACKGROUND) } }
    OnDestroy { main.post { dictation?.finish(End.BACKGROUND) } }
  }

  private fun inFront(): Boolean {
    val activity = appContext.currentActivity
    return activity is LifecycleOwner && !activity.isFinishing && activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
  }

  private fun onDevice(context: Context, language: String, done: (String) -> Unit) {
    if (Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) return done("none")
    // Android 12 cannot be asked for its languages. Without Korean it says so when it starts, and nothing left the phone.
    if (Build.VERSION.SDK_INT < 33) return done("ready")
    askSupport(context, language, done)
  }

  @RequiresApi(33)
  private fun askSupport(context: Context, language: String, done: (String) -> Unit) {
    val recognizer = runCatching { SpeechRecognizer.createOnDeviceSpeechRecognizer(context) }.getOrNull() ?: return done("none")
    var open = true
    val answer = { found: String ->
      if (open) {
        open = false
        main.post { recognizer.destroy() }
        done(found)
      }
    }
    val code = language.substringBefore('-')
    fun List<String>.has() = any { it.substringBefore('-').substringBefore('_').equals(code, ignoreCase = true) }
    try {
      recognizer.checkRecognitionSupport(request(language), context.mainExecutor, object : RecognitionSupportCallback {
        override fun onSupportResult(support: RecognitionSupport) = answer(when {
          support.installedOnDeviceLanguages.has() -> "ready"
          support.supportedOnDeviceLanguages.has() -> "downloadable"
          else -> "none"
        })
        override fun onError(error: Int) { answer("none") }
      })
      main.postDelayed({ answer("none") }, 2500)
    } catch (_: RuntimeException) {
      answer("none")
    }
  }

  private fun composing(field: EditText) = field.text != null && BaseInputConnection.getComposingSpanStart(field.text) >= 0

  private fun restartInput(field: EditText) {
    (field.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.restartInput(field)
  }

  /** All of it is checked in the same moment: the owner may have typed or moved the cursor since the field was read. */
  private fun replace(field: EditText, change: Replacement): Boolean {
    val text = field.text ?: return false
    val (start, end) = change.start to change.end
    if (text.toString() != change.expected || start < 0 || end < start || end > text.length) return false
    val from = minOf(field.selectionStart, field.selectionEnd)
    val to = maxOf(field.selectionStart, field.selectionEnd)
    if (change.from != null && change.from != from || change.to != null && change.to != to) return false
    if (change.focused != null && change.focused != field.isFocused) return false
    val composing = composing(field)
    if (composing && !change.force) return false
    field.beginBatchEdit()
    try {
      // A syllable being composed counts as typed: without the restart the keyboard would write it a second time.
      if (composing) BaseInputConnection.removeComposingSpans(text)
      text.replace(start, end, change.insert)
      if (change.follow) field.setSelection(minOf(start + change.insert.length, text.length))
    } finally {
      field.endBatchEdit()
    }
    if (composing) restartInput(field)
    return true
  }
}

internal class Replacement : Record {
  @Field val expected: String = ""
  @Field val start: Int = 0
  @Field val end: Int = 0
  @Field val insert: String = ""
  /** The cursor goes behind the new words, and otherwise stays at the letters it was at. */
  @Field val follow: Boolean = false
  /** Only while it has the focus or not, and while `from`..`to` is what is selected. */
  @Field val focused: Boolean? = null
  @Field val from: Int? = null
  @Field val to: Int? = null
  /** Also in the middle of a syllable. */
  @Field val force: Boolean = false
}
