package com.ggumtak.dayframe.hardwarekeys

import android.content.Context
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.EditText

/**
 * Ctrl+Backspace deletes the word before the cursor and Ctrl+Delete the word after it, in every text field.
 *
 * Android hands a hardware key to the IME before the app's views and Window.Callback see it (ViewRootImpl:
 * ViewPreImeInputStage, then ImeInputStage, then ViewPostImeInputStage). Samsung Keyboard, which stays active with a
 * Bluetooth keyboard to compose Hangul, takes Backspace there, so neither EditText's own Ctrl+Backspace
 * (BaseKeyListener) nor a Window.Callback ever saw the chord. [KeyScopeView] wraps the app and every sheet and calls
 * [onPreIme] from dispatchKeyEventPreIme, which runs before the IME. [onPostIme] is the same edit for a window without
 * a scope, where it only helps when the IME lets the key through.
 */
internal object WordDeleteKeys {
  // Key codes whose ACTION_DOWN was handled here; the matching ACTION_UP is swallowed too, so the IME never sees an
  // UP without its DOWN. Main thread only.
  private val pendingUps = HashSet<Int>()

  /** Edits made before the IME, for the on-device self-check. Main thread only. */
  var handledPreIme = 0
    private set

  fun onPreIme(root: View, event: KeyEvent): Boolean {
    if (!handle(root.findFocus(), event)) return false
    if (event.action == KeyEvent.ACTION_DOWN) handledPreIme++
    return true
  }

  fun onPostIme(focused: View?, event: KeyEvent): Boolean = handle(focused, event)

  private fun handle(focused: View?, event: KeyEvent): Boolean {
    val code = event.keyCode
    if (code != KeyEvent.KEYCODE_DEL && code != KeyEvent.KEYCODE_FORWARD_DEL) return false
    when (event.action) {
      KeyEvent.ACTION_UP -> return pendingUps.remove(code)
      KeyEvent.ACTION_DOWN -> Unit
      else -> return false
    }
    // Ctrl alone (left or right, any lock key): Ctrl+Shift, Ctrl+Alt and Meta chords keep their own meaning.
    if (!event.hasModifiers(KeyEvent.META_CTRL_ON)) return false
    val field = focused as? EditText ?: return false
    if (!deleteWord(field, forward = code == KeyEvent.KEYCODE_FORWARD_DEL)) return false
    pendingUps.add(code)
    return true
  }

  /**
   * Deletes the selection if there is one, else one word (WordDeletion), and returns whether the key was used.
   * Holding the keys repeats ACTION_DOWN, so each repeat deletes one more word.
   */
  fun deleteWord(field: EditText, forward: Boolean): Boolean {
    if (!field.isEnabled || field.keyListener == null) return false
    val text = field.text ?: return false
    val a = field.selectionStart
    val b = field.selectionEnd
    if (a < 0 || b < 0) return false
    val left = minOf(a, b, text.length)
    val right = minOf(maxOf(a, b), text.length)
    // Hangul being composed (the syllable still underlined) counts as typed: commit it, then delete with it.
    val composing = BaseInputConnection.getComposingSpanStart(text) >= 0
    if (composing) BaseInputConnection.removeComposingSpans(text)
    val from: Int
    val to: Int
    when {
      left != right -> { from = left; to = right }
      forward -> { from = right; to = WordDeletion.end(text, right) }
      else -> { from = WordDeletion.start(text, left); to = left }
    }
    if (from < to) {
      // The same batch EditText's own key listener runs in; Editable.delete goes through the editor's undo filter,
      // so Ctrl+Z brings the word back, and through React Native's text watcher, so JS gets onChangeText.
      field.beginBatchEdit()
      try {
        text.delete(from, to)
      } finally {
        field.endBatchEdit()
      }
    }
    if (composing) {
      // The IME still holds the syllable it was composing; without a restart its next jamo would bring it back.
      val ime = field.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      ime?.restartInput(field)
    }
    return true
  }
}
