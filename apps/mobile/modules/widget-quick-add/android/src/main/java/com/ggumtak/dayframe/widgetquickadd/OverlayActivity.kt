package com.ggumtak.dayframe.widgetquickadd

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.ggumtak.dayframe.apkinstaller.OpenScreens

/**
 * A small window over the home screen, opened by a widget: a card at the bottom, above the keyboard, with one text field.
 * It needs neither MainActivity nor SYSTEM_ALERT_WINDOW.
 */
abstract class OverlayActivity : Activity() {
  internal data class Palette(
    val cardBg: Int,
    val border: Int,
    val inputBg: Int,
    val text: Int,
    val muted: Int,
    val accent: Int,
    val onAccent: Int,
    val chipBg: Int,
    val chipBorder: Int,
    val accentSoftBg: Int,
    val accentSoftBorder: Int,
    /** 낮음, 중간, 높음 (the overlay's levels 2–4): outline, mark text and wash, as in the app's PriorityPicker. */
    val priority: List<PriorityTone>
  )

  internal data class PriorityTone(val mark: Int, val text: Int, val soft: Int)

  internal lateinit var palette: Palette
  internal lateinit var card: LinearLayout
  internal lateinit var inputField: EditText

  /** This window among the [OpenScreens]. */
  internal abstract val screen: String
  internal abstract val closeLabel: String
  private var initialFocusRequested = false
  private var openedAt = 0L

  /** Fills [card] and sets [inputField]. */
  internal abstract fun buildCard(savedInstanceState: Bundle?)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // No update installs by itself, which would close the window under the owner's hands, until this is finished.
    openedAt = OpenScreens.opened(this, screen)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
      overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
    }
    configureWindow()
    palette = buildPalette()
    val root = buildRoot()
    buildCard(savedInstanceState)
    root.addView(card)
    setContentView(root)

    // Subtle calm lift-in over the dimmed wallpaper.
    card.alpha = 0f
    card.translationY = dp(12).toFloat()
    card.animate().alpha(1f).translationY(0f).setDuration(140L).setInterpolator(DecelerateInterpolator()).start()
    focusInputAndShowKeyboard()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus && !initialFocusRequested) {
      initialFocusRequested = true
      focusInputAndShowKeyboard()
    }
  }

  override fun onDestroy() {
    if (isFinishing) OpenScreens.closed(this, screen, openedAt)
    super.onDestroy()
  }

  override fun dispatchKeyEvent(event: KeyEvent?): Boolean {
    if (event != null && event.keyCode == KeyEvent.KEYCODE_ESCAPE) {
      if (event.action == KeyEvent.ACTION_UP) dismissOverlay()
      return true
    }
    return super.dispatchKeyEvent(event)
  }

  private fun configureWindow() {
    window?.apply {
      addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
      setDimAmount(0.38f)
      setSoftInputMode(
        WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE or
          WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
      )
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        setDecorFitsSystemWindows(false)
      }
    }
  }

  private fun buildPalette(): Palette {
    val isDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
      Configuration.UI_MODE_NIGHT_YES
    val prefs = getSharedPreferences(WidgetQuickAddModule.PREFS_NAME, Context.MODE_PRIVATE)
    val prefKey = if (isDark) WidgetQuickAddModule.KEY_ACCENT_DARK else WidgetQuickAddModule.KEY_ACCENT_LIGHT
    fun hex(value: String) = Color.parseColor(value)
    val accent = prefs.getString(prefKey, null)?.trim()?.takeIf { it.isNotEmpty() }?.let { runCatching { hex(it) }.getOrNull() }
      ?: hex(if (isDark) DEFAULT_ACCENT_DARK else DEFAULT_ACCENT_LIGHT)

    // The app's tokens (src/theme/tokens.ts: surfaceElevated, border, surfaceMuted, text, textMuted, onAccent and the
    // priority colours), copied because this screen is drawn natively, outside React and the theme. Change them together.
    return if (isDark) {
      Palette(
        cardBg = hex("#25272E"),
        border = hex("#323540"),
        inputBg = hex("#2C2F38"),
        text = hex("#F2F4F8"),
        muted = hex("#A6ADBC"),
        accent = accent,
        // Accent fills are light in the dark mode, so the ink on them is the canvas.
        onAccent = hex("#121316"),
        chipBg = hex("#2C2F38"),
        chipBorder = hex("#323540"),
        accentSoftBg = withAlpha(accent, 56),
        accentSoftBorder = withAlpha(accent, 145),
        priority = listOf(
          PriorityTone(mark = hex("#5C85FF"), text = hex("#7DA0FF"), soft = hex("#1D2947")),
          PriorityTone(mark = hex("#FFB830"), text = hex("#FFC554"), soft = hex("#362A16")),
          PriorityTone(mark = hex("#FF5C63"), text = hex("#FF757B"), soft = hex("#381E22")),
        )
      )
    } else {
      Palette(
        cardBg = hex("#FEFEFF"),
        border = hex("#E2E5EC"),
        inputBg = hex("#EBEDF2"),
        text = hex("#181A20"),
        muted = hex("#464C5C"),
        accent = accent,
        onAccent = hex("#FEFEFF"),
        chipBg = hex("#EBEDF2"),
        chipBorder = hex("#E2E5EC"),
        accentSoftBg = withAlpha(accent, 30),
        accentSoftBorder = withAlpha(accent, 115),
        priority = listOf(
          PriorityTone(mark = hex("#3B66F0"), text = hex("#2B53D6"), soft = hex("#EBF0FF")),
          PriorityTone(mark = hex("#C07302"), text = hex("#9B5903"), soft = hex("#FEF5E4")),
          PriorityTone(mark = hex("#D62828"), text = hex("#C92424"), soft = hex("#FDECEE")),
        )
      )
    }
  }

  private fun buildRoot(): FrameLayout {
    val outerHorizontal = dp(16)
    val outerVertical = dp(14)
    val root = FrameLayout(this).apply {
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      setPadding(outerHorizontal, outerVertical, outerHorizontal, outerVertical)
      isClickable = true
      isFocusable = false
      contentDescription = closeLabel
      setOnClickListener { dismissOverlay() }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      root.setOnApplyWindowInsetsListener { view, insets ->
        val barsAndIme = insets.getInsets(
          WindowInsets.Type.systemBars() or
            WindowInsets.Type.ime() or
            WindowInsets.Type.displayCutout()
        )
        view.setPadding(
          outerHorizontal + barsAndIme.left,
          outerVertical + barsAndIme.top,
          outerHorizontal + barsAndIme.right,
          outerVertical + barsAndIme.bottom
        )
        WindowInsets.CONSUMED
      }
    }
    card = MaxWidthLinearLayout(this, dp(MAX_CARD_WIDTH_DP)).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
      )
      setPadding(dp(16), dp(14), dp(16), dp(12))
      background = roundedRect(palette.cardBg, palette.border, dp(1), dp(20).toFloat())
      elevation = dp(12).toFloat()
      isClickable = true
      isFocusable = true
    }
    return root
  }

  /** The filled button that saves. */
  internal fun primaryButton(label: String, onClick: () -> Unit) = TextView(this).apply {
    text = label
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
    setTypeface(Typeface.DEFAULT_BOLD)
    setTextColor(palette.onAccent)
    gravity = Gravity.CENTER
    setPadding(dp(18), dp(9), dp(18), dp(9))
    background = roundedRect(palette.accent, Color.TRANSPARENT, 0, dp(999).toFloat())
    isClickable = true
    isFocusable = true
    setOnClickListener { onClick() }
  }

  internal fun inputBackground() = roundedRect(palette.inputBg, palette.border, dp(1), dp(12).toFloat())

  internal fun focusInputAndShowKeyboard() {
    inputField.requestFocus()
    inputField.post {
      if (isFinishing || isDestroyed) return@post
      inputField.requestFocus()
      val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      imm?.showSoftInput(inputField, InputMethodManager.SHOW_IMPLICIT)
    }
  }

  /** The keyboard lets go of the Hangul syllable it was composing, so it does not come back after the text was changed here. */
  internal fun restartInput() {
    (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.restartInput(inputField)
  }

  internal fun hideKeyboard() {
    val token = inputField.windowToken ?: return
    (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(token, 0)
  }

  internal fun dismissOverlay() {
    hideKeyboard()
    finish()
  }

  @Suppress("DEPRECATION")
  override fun finish() {
    super.finish()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      overridePendingTransition(0, 0)
    }
  }

  internal fun roundedRect(fillColor: Int, strokeColor: Int, strokeWidthPx: Int, radiusPx: Float) =
    GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = radiusPx
      setColor(fillColor)
      if (strokeWidthPx > 0) setStroke(strokeWidthPx, strokeColor)
    }

  internal fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  internal fun withAlpha(color: Int, alpha: Int): Int =
    Color.argb(alpha.coerceIn(0, 255), Color.red(color), Color.green(color), Color.blue(color))

  private class MaxWidthLinearLayout(context: Context, private val maxWidthPx: Int) : LinearLayout(context) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
      val widthMode = MeasureSpec.getMode(widthMeasureSpec)
      val clampedSpec = if (MeasureSpec.getSize(widthMeasureSpec) > maxWidthPx) {
        MeasureSpec.makeMeasureSpec(maxWidthPx, if (widthMode == MeasureSpec.UNSPECIFIED) MeasureSpec.AT_MOST else widthMode)
      } else {
        widthMeasureSpec
      }
      super.onMeasure(clampedSpec, heightMeasureSpec)
    }
  }

  private companion object {
    const val MAX_CARD_WIDTH_DP = 460

    // The default 블루 accent (src/features/settings/palettes.ts), until the app has synced the chosen one.
    const val DEFAULT_ACCENT_LIGHT = "#3B66F0"
    const val DEFAULT_ACCENT_DARK = "#638CFF"
  }
}
