package com.ggumtak.dayframe.widgetquickadd

import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * The 관찰일기 widget's writing window. It never opens or changes the diary: [DiaryNotes] keeps what is written, and the
 * app adds it to the end of that day (src/features/diary/widgetNotes.ts). Closing it keeps the half-written text.
 */
class DiaryNoteActivity : OverlayActivity() {
  private lateinit var timeButton: TextView
  private lateinit var saveButton: TextView

  /** Whose text is in the window. */
  private var owner: String? = null
  private var saving = false

  /** What the window last filed as its draft. Only [DiaryNotes.filing] touches it once the window is open. */
  @Volatile private var filed = ""
  private val keepDraft = Runnable { fileDraft() }
  private val tick = Runnable { showTime() }

  override val screen = "diary-note"
  override val closeLabel by lazy { getString(R.string.dayframe_diary_close) }

  override fun buildCard(savedInstanceState: Bundle?) {
    card.addView(TextView(this).apply {
      setText(R.string.dayframe_diary_title)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      setTypeface(Typeface.DEFAULT_BOLD)
      setTextColor(palette.text)
    })

    inputField = EditText(this).apply {
      // With a weight it gives way when the keyboard leaves little room, and the buttons stay in view.
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
      ).apply { topMargin = dp(10) }
      setPadding(dp(14), dp(12), dp(14), dp(12))
      background = inputBackground()
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f)
      setLineSpacing(dp(3).toFloat(), 1f)
      setTextColor(palette.text)
      setHintTextColor(withAlpha(palette.muted, 190))
      setHint(R.string.dayframe_diary_hint)
      gravity = Gravity.TOP or Gravity.START
      inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_ENTER_ACTION
      minLines = 4
      maxLines = 9
      isVerticalScrollBarEnabled = true
      filters = arrayOf(InputFilter.LengthFilter(MAX_CHARS), InputFilter { _, _, _, dest, start, end ->
        // What is on its way to the disk stays as it is: a letter added now would be in neither the note nor the draft.
        if (saving) dest.subSequence(start, end) else null
      })
      isFocusableInTouchMode = true
    }
    card.addView(inputField)

    timeButton = TextView(this).apply {
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      setTypeface(Typeface.DEFAULT_BOLD)
      setTextColor(palette.accent)
      gravity = Gravity.CENTER
      minWidth = dp(76)
      setPadding(dp(16), dp(9), dp(16), dp(9))
      background = roundedRect(palette.accentSoftBg, palette.accentSoftBorder, dp(1), dp(999).toFloat())
      isClickable = true
      isFocusable = true
      setOnClickListener { insertTime() }
    }
    saveButton = primaryButton(getString(R.string.dayframe_diary_save)) { save() }
    card.addView(LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply { topMargin = dp(12) }
      addView(timeButton)
      addView(View(context).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) })
      addView(saveButton)
    })

    // In its turn: a window opened anew while the last one saves (dark mode, a quick second tap) must not bring the saved
    // text back as a draft.
    val pad = runCatching { DiaryNotes.filing.submit<DiaryPad> { DiaryNotes.pad(applicationContext) }.get(1, TimeUnit.SECONDS) }
      .recoverCatching { DiaryNotes.pad(this) }.getOrNull()
    owner = pad?.account
    filed = pad?.draft(owner).orEmpty()
    show(filed)
    val cursor = savedInstanceState?.getInt(STATE_CURSOR, -1) ?: -1
    if (cursor in 0..inputField.length()) inputField.setSelection(cursor)
    // After the draft is in, so that opening the window writes nothing.
    inputField.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
      override fun afterTextChanged(s: Editable?) {
        refreshSave()
        if (saving) return
        inputField.removeCallbacks(keepDraft)
        inputField.postDelayed(keepDraft, DRAFT_DELAY)
      }
    })
  }

  override fun onNewIntent(intent: Intent?) {
    super.onNewIntent(intent)
    focusInputAndShowKeyboard()
  }

  override fun onResume() {
    super.onResume()
    showTime()
    // Somebody signed in or out while this window was behind the app: its text is not the new one's to see.
    val pad = runCatching { DiaryNotes.pad(this) }.getOrNull() ?: return
    if (pad.account == owner || saving) return
    owner = pad.account
    filed = pad.draft(owner)
    show(filed)
    inputField.removeCallbacks(keepDraft)
  }

  override fun onPause() {
    inputField.removeCallbacks(tick)
    inputField.removeCallbacks(keepDraft)
    // Android may end the process right after this.
    if (!saving) runCatching { fileDraft().get(1, TimeUnit.SECONDS) }
    super.onPause()
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putInt(STATE_CURSOR, inputField.selectionEnd)
  }

  override fun dispatchKeyEvent(event: KeyEvent?): Boolean {
    // As in the app: Ctrl+Enter saves, Ctrl+2 puts the time in.
    if (event != null && event.isCtrlPressed && event.keyCode in listOf(KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER, KeyEvent.KEYCODE_2)) {
      if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
        if (event.keyCode == KeyEvent.KEYCODE_2) insertTime() else save()
      }
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  private fun show(text: String) {
    inputField.setText(text)
    inputField.setSelection(inputField.length())
    refreshSave()
  }

  private fun refreshSave() {
    val ready = !saving && !inputField.text.isNullOrBlank()
    saveButton.isEnabled = ready
    saveButton.alpha = if (ready) 1f else 0.42f
  }

  private fun now(): String = Calendar.getInstance().let {
    String.format(Locale.US, "%02d:%02d", it.get(Calendar.HOUR_OF_DAY), it.get(Calendar.MINUTE))
  }

  /** The button shows the time it would write, and keeps up while the window is in front. */
  private fun showTime() {
    timeButton.text = now()
    timeButton.contentDescription = getString(R.string.dayframe_diary_time, timeButton.text)
    inputField.removeCallbacks(tick)
    inputField.postDelayed(tick, 60_000L - System.currentTimeMillis() % 60_000L + 50L)
  }

  private fun insertTime() {
    if (saving) return
    showTime()
    val text = inputField.text ?: return
    val start = minOf(inputField.selectionStart, inputField.selectionEnd).coerceAtLeast(0)
    val end = maxOf(inputField.selectionStart, inputField.selectionEnd).coerceAtLeast(0)
    val snippet = timeSnippet(text.substring(0, start), now())
    if (text.length - (end - start) + snippet.length > MAX_CHARS) return
    inputField.clearComposingText()
    text.replace(start, end, snippet)
    inputField.setSelection(start + snippet.length)
    restartInput()
    focusInputAndShowKeyboard()
  }

  private fun fileDraft() = (applicationContext to inputField.text?.toString().orEmpty()).let { (app, text) ->
    val whose = owner
    DiaryNotes.filing.submit { keep(app, whose, text) }
  }

  private fun keep(app: Context, whose: String?, text: String) {
    // Also when the disk refuses it: it counts in memory then.
    runCatching { DiaryNotes.setDraft(app, whose, filed, text) }
    filed = text
  }

  private fun save() {
    val text = inputField.text?.toString().orEmpty()
    if (saving || isFinishing || text.isBlank()) return
    saving = true
    refreshSave()
    inputField.removeCallbacks(keepDraft)
    val app = applicationContext
    val whose = owner
    val at = System.currentTimeMillis()
    val zone = TimeZone.getDefault().id
    DiaryNotes.filing.execute {
      val kept = runCatching { DiaryNotes.save(app, whose, filed, text, at, zone) }.getOrDefault(false)
      // The last letters may not have been filed yet, and the window may be closed already.
      if (kept) filed = "" else keep(app, whose, text)
      runOnUiThread {
        Toast.makeText(app, if (kept) R.string.dayframe_diary_saved else R.string.dayframe_diary_failed, if (kept) Toast.LENGTH_SHORT else Toast.LENGTH_LONG).show()
        if (kept) {
          dismissOverlay()
          DiaryNotes.listener?.invoke()
        } else {
          saving = false
          refreshSave()
        }
      }
    }
  }

  private companion object {
    /** `MAX_DIARY_CHARS` in packages/shared/diary.ts. */
    const val MAX_CHARS = 50_000
    const val DRAFT_DELAY = 400L
    const val STATE_CURSOR = "cursor"
  }
}
