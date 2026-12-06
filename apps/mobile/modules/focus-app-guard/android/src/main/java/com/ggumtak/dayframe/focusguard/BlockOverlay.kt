package com.ggumtak.dayframe.focusguard

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The screen a closed app is covered with: drawn by the accessibility service the moment the app comes to the
 * front (no "다른 앱 위에 표시" needed), while home is pressed underneath, so the app's content is gone within a
 * frame or two instead of showing through the trip home. It stays until the owner picks the routine's app (or
 * Dayframe), closes it, turns the screen off, or reaches an app that is allowed.
 *
 * Colours are the app's neutral palette (DESIGN.md, `tokens.ts`) with the default accent, following night mode.
 */
internal class BlockOverlay(private val service: AccessibilityService) {
  private class Tone(
    val canvas: Int, val surface: Int, val border: Int, val text: Int, val muted: Int, val accent: Int, val onAccent: Int,
  )

  private var view: View? = null

  /** `reason`: why the app was closed (`"run-not-allowed"`, `"routines-pending"`, `"pomodoro"`, or `"routine-*"`). */
  fun show(blocked: String, run: RunGuard, reason: String) {
    dismiss()
    val wm = service.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
    val night = (service.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    val tone = if (night) DARK else LIGHT
    val density = service.resources.displayMetrics.density
    fun dp(value: Int) = (value * density + 0.5f).toInt()

    val isRun = reason == "run-not-allowed"
    val isDayLock = reason == "routines-pending"
    val own = service.packageName
    val target = if (isRun) run.stepApp?.takeIf { it.isNotEmpty() } ?: own else own
    val targetLabel = if (target == own) "Dayframe" else label(target)
    val detail = buildString {
      append(label(blocked))
      when {
        isRun && run.stepName.isNotEmpty() -> append(" · 지금 루틴 ").append(run.stepName)
        isDayLock -> append(" · 오늘 남은 루틴 완료 후 열려요")
      }
    }

    val title = TextView(service).apply {
      text = when {
        isRun -> "루틴 중에는 열 수 없는 앱이에요"
        isDayLock -> "오늘 루틴을 마칠 때까지 열 수 없어요"
        else -> "집중 중에는 열 수 없는 앱이에요"
      }
      textSize = 20f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(tone.text)
    }
    val sub = TextView(service).apply {
      text = detail
      textSize = 15f
      setTextColor(tone.muted)
      setPadding(0, dp(8), 0, 0)
    }
    val open = TextView(service).apply {
      text = "$targetLabel 열기"
      textSize = 16f
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setTextColor(tone.onAccent)
      background = GradientDrawable().apply { setColor(tone.accent); cornerRadius = dp(12).toFloat() }
      isClickable = true
      setOnClickListener {
        dismiss()
        RoutineEngine.launch(service, target, fresh = false)
      }
    }
    val close = TextView(service).apply {
      text = "닫기"
      textSize = 16f
      gravity = Gravity.CENTER
      setTextColor(tone.text)
      isClickable = true
      setOnClickListener { dismiss() }
    }
    val card = LinearLayout(service).apply {
      orientation = LinearLayout.VERTICAL
      background = GradientDrawable().apply {
        setColor(tone.surface)
        cornerRadius = dp(12).toFloat()
        setStroke(dp(1).coerceAtLeast(1), tone.border)
      }
      setPadding(dp(20), dp(24), dp(20), dp(12))
      addView(title)
      addView(sub)
      addView(open, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { topMargin = dp(24) })
      addView(close, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { topMargin = dp(4) })
    }
    val root = LinearLayout(service).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(tone.canvas)
      setPadding(dp(16), dp(16), dp(16), dp(16))
      // Touches on the cover never reach the app or launcher underneath.
      isClickable = true
      addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
      WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
      PixelFormat.OPAQUE,
    )
    if (runCatching { wm.addView(root, params) }.isSuccess) view = root
  }

  fun dismiss() {
    val shown = view ?: return
    view = null
    val wm = service.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
    runCatching { wm.removeView(shown) }
  }

  private fun label(pkg: String): String = runCatching {
    val pm = service.packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
  }.getOrDefault(pkg)

  private companion object {
    // background / surface / border / text / textMuted / accent (블루) / onAccent, light and dark.
    val LIGHT = Tone(0xFFF3F4F6.toInt(), 0xFFFDFDFE.toInt(), 0xFFE2E5EC.toInt(), 0xFF181A20.toInt(), 0xFF464C5C.toInt(), 0xFF3B66F0.toInt(), 0xFFFEFEFF.toInt())
    val DARK = Tone(0xFF121316.toInt(), 0xFF1C1D22.toInt(), 0xFF323540.toInt(), 0xFFF2F4F8.toInt(), 0xFFB5BCCB.toInt(), 0xFF638CFF.toInt(), 0xFF121316.toInt())
  }
}
