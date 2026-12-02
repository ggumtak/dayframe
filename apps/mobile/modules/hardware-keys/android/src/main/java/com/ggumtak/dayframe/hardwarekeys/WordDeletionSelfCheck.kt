package com.ggumtak.dayframe.hardwarekeys

import android.app.Instrumentation
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.text.method.QwertyKeyListener
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Smoke-test builds only (src/lib/selfCheck.ts). Puts an invisible field inside the app's own [KeyScopeView], injects
 * real key events into the app's window (an app may inject into its own windows) and reads the field back. The events
 * go through Android's whole input pipeline, IME stage included, so this proves on a real Android that Ctrl+Backspace
 * is taken before the IME, and that plain Backspace and Ctrl+Z still reach the field. Runs on a background thread.
 */
internal object WordDeletionSelfCheck {
  private val main = Handler(Looper.getMainLooper())
  private val CTRL = KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON

  fun run(): String {
    var field: EditText? = null
    val waitUntil = SystemClock.uptimeMillis() + 10_000
    while (field == null) {
      field = onMain { attach() }
      if (field == null) {
        if (SystemClock.uptimeMillis() > waitUntil) return "skipped: no focused window with a key scope"
        Thread.sleep(250)
      }
    }
    try {
      val focusUntil = SystemClock.uptimeMillis() + 3_000
      while (!onMain { field.isFocused && field.hasWindowFocus() }) {
        if (SystemClock.uptimeMillis() > focusUntil) return "skipped: the test field did not take focus"
        Thread.sleep(100)
      }
      return try {
        steps(field)
      } catch (error: SecurityException) {
        "skipped: key injection refused (${error.message})"
      }
    } catch (error: Throwable) {
      return "fail: ${error.javaClass.simpleName} ${error.message}"
    } finally {
      onMain {
        field.clearFocus()
        (field.parent as? ViewGroup)?.removeView(field)
      }
    }
  }

  private fun steps(field: EditText): String {
    val instrumentation = Instrumentation()
    val failures = ArrayList<String>()
    var before = 0

    fun set(text: String, start: Int, end: Int = start, composeFrom: Int = -1) = onMain {
      field.setText(text)
      field.setSelection(start, end)
      // As an IME does: through the field's own InputConnection (public API), which marks the region as composing.
      if (composeFrom >= 0) field.onCreateInputConnection(EditorInfo())?.setComposingRegion(composeFrom, text.length)
    }
    fun state(): String = onMain {
      val text = field.text.toString()
      val a = minOf(field.selectionStart, field.selectionEnd)
      val b = maxOf(field.selectionStart, field.selectionEnd)
      if (a == b) text.substring(0, a) + "|" + text.substring(a)
      else text.substring(0, a) + "[" + text.substring(a, b) + "]" + text.substring(b)
    }
    fun send(code: Int, meta: Int, action: Int, repeat: Int = 0) {
      val now = SystemClock.uptimeMillis()
      instrumentation.sendKeySync(
        KeyEvent(now, now, action, code, repeat, meta, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD)
      )
    }
    fun press(code: Int, meta: Int) {
      send(code, meta, KeyEvent.ACTION_DOWN)
      send(code, meta, KeyEvent.ACTION_UP)
    }
    fun expect(step: String, vararg wanted: String) {
      val got = state()
      if (got !in wanted) failures += "$step got «$got» want «${wanted.first()}»"
    }

    // An injected key that ends in the field by any route. If even this does not arrive, the emulator is not letting
    // the app inject, and nothing below would mean anything.
    set("", 0)
    press(KeyEvent.KEYCODE_A, 0)
    if (!onMain { field.text.toString().contains('a') }) return "skipped: injected keys did not reach the window"
    before = onMain { WordDeleteKeys.handledPreIme }

    // Ctrl+Backspace, then held: the key repeat deletes the next word.
    set("오늘은 Dayframe으로 일기를 썼다.", 22)
    send(KeyEvent.KEYCODE_DEL, CTRL, KeyEvent.ACTION_DOWN)
    expect("ctrlBackspace", "오늘은 Dayframe으로 일기를 |")
    send(KeyEvent.KEYCODE_DEL, CTRL, KeyEvent.ACTION_DOWN, repeat = 1)
    expect("repeat", "오늘은 Dayframe으로 |")
    send(KeyEvent.KEYCODE_DEL, CTRL, KeyEvent.ACTION_UP)
    // Ctrl+Z goes the ordinary way (IME, then the field's shortcut) and brings deleted text back; the editor may
    // merge the two deletions into one undo step.
    press(KeyEvent.KEYCODE_Z, CTRL)
    val undone = onMain { field.text.toString() }
    if (undone != "오늘은 Dayframe으로 일기를 " && undone != "오늘은 Dayframe으로 일기를 썼다.") failures += "undo got «$undone»"
    // Ctrl+Delete.
    set("오늘은 Dayframe으로", 0)
    press(KeyEvent.KEYCODE_FORWARD_DEL, CTRL)
    expect("ctrlDelete", "| Dayframe으로")
    // A selection is deleted as it is.
    set("오늘은 Dayframe으로", 1, 4)
    press(KeyEvent.KEYCODE_DEL, CTRL)
    expect("selection", "오|Dayframe으로")
    // Hangul still being composed is committed and goes with its word.
    set("일기 안녕하세요", 8, composeFrom = 7)
    val composed = onMain { BaseInputConnection.getComposingSpanStart(field.text) }
    // Any region inside 안녕하세요 will do (an IME may widen it to the whole word); none means the step tests nothing.
    if (composed !in 3..7) failures += "composing region not set (start=$composed)"
    press(KeyEvent.KEYCODE_DEL, CTRL)
    expect("composing", "일기 |")
    if (onMain { BaseInputConnection.getComposingSpanStart(field.text) } >= 0) failures += "composing span left"
    val handled = onMain { WordDeleteKeys.handledPreIme } - before
    // Plain Backspace is not touched: it goes on to the IME and the field and deletes one character.
    set("abc", 3)
    press(KeyEvent.KEYCODE_DEL, 0)
    expect("backspace", "ab|")
    if (onMain { WordDeleteKeys.handledPreIme } - before != handled) failures += "plain Backspace was taken"
    if (handled != 5) failures += "preIme=$handled want 5"

    return if (failures.isEmpty()) "ok preIme=$handled" else "fail: " + failures.joinToString("; ")
  }

  /** Adds the test field to a scope in the focused window and focuses it. Main thread. */
  private fun attach(): EditText? {
    val scope = KeyScopeView.onScreen().firstOrNull { it.isShown && it.hasWindowFocus() } ?: return null
    val field = EditText(scope.context).apply {
      // What React Native's TextInput delegates key handling to (ReactEditText.InternalKeyListener).
      keyListener = QwertyKeyListener.getInstanceForFullKeyboard()
      setRawInputType(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
      showSoftInputOnFocus = false
      alpha = 0f
    }
    val size = 2 * scope.resources.displayMetrics.density.toInt().coerceAtLeast(1)
    // The scope leaves its children where React Native puts them, so this one is measured and placed here.
    scope.addView(field, ViewGroup.LayoutParams(size, size))
    field.measure(View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY))
    field.layout(0, 0, size, size)
    field.requestFocus()
    return field
  }

  private fun <T> onMain(block: () -> T): T {
    val done = CountDownLatch(1)
    var result: Result<T>? = null
    main.post {
      result = runCatching(block)
      done.countDown()
    }
    check(done.await(5, TimeUnit.SECONDS)) { "main thread did not answer" }
    return result!!.getOrThrow()
  }
}
