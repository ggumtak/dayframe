package com.ggumtak.dayframe.focuslive

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Chronometer
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import kotlin.math.abs

/**
 * The running timer as a small pill over other apps, like the one at the top left of Dayframe: a progress ring
 * and the time, translucent so it stays out of the way. It is hidden while Dayframe itself is on screen, ticks
 * by itself (no JavaScript), can be dragged anywhere, and a tap opens the focus screen. Needs 다른 앱 위에 표시.
 */
internal object FocusOverlay {
  private val main = Handler(Looper.getMainLooper())

  @Volatile private var state: LiveState? = null
  @Volatile private var appVisible = false
  @Volatile private var lifecycleWatched = false

  private var view: View? = null
  private var params: WindowManager.LayoutParams? = null
  private var chrono: Chronometer? = null
  private var paused: TextView? = null
  private var ring: RingView? = null
  private var totalMs = 0L

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-overlay", Context.MODE_PRIVATE)

  fun enabled(context: Context): Boolean = prefs(context).getBoolean("enabled", true)

  fun setEnabled(context: Context, value: Boolean) {
    prefs(context).edit().putBoolean("enabled", value).apply()
    refresh(context)
  }

  fun allowed(context: Context): Boolean = runCatching { Settings.canDrawOverlays(context) }.getOrDefault(false)

  /** Follows Dayframe's own screens, so the pill steps aside while the app (and its own pill) is in front. */
  fun watch(context: Context) {
    if (lifecycleWatched) return
    val app = context.applicationContext as? Application ?: return
    lifecycleWatched = true
    app.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
      private var started = 0
      override fun onActivityStarted(activity: Activity) {
        started += 1
        appVisible = true
        refresh(activity.applicationContext)
      }
      override fun onActivityStopped(activity: Activity) {
        started = (started - 1).coerceAtLeast(0)
        appVisible = started > 0
        refresh(activity.applicationContext)
      }
      override fun onActivityCreated(activity: Activity, saved: Bundle?) {}
      override fun onActivityResumed(activity: Activity) {}
      override fun onActivityPaused(activity: Activity) {}
      override fun onActivitySaveInstanceState(activity: Activity, out: Bundle) {}
      override fun onActivityDestroyed(activity: Activity) {}
    })
    appVisible = true
  }

  fun show(context: Context, next: LiveState) {
    state = next
    refresh(context)
  }

  fun hide(context: Context) {
    state = null
    refresh(context)
  }

  private fun refresh(context: Context) {
    val app = context.applicationContext
    main.post {
      val current = state
      val wanted = current != null && !appVisible && enabled(app) && allowed(app) && !ended(current)
      if (!wanted) remove(app) else draw(app, current!!)
    }
  }

  private fun ended(state: LiveState): Boolean =
    state.isCountdown && !state.isPaused && state.targetEpochMs <= System.currentTimeMillis()

  private fun dp(context: Context, value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics).toInt()

  private fun remove(context: Context) {
    val current = view ?: return
    runCatching { chrono?.stop() }
    runCatching { (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(current) }
    view = null
    params = null
    chrono = null
    paused = null
    ring = null
  }

  private class Tone(val bg: Int, val border: Int, val text: Int, val arc: Int, val track: Int)

  /**
   * Like Dayframe's own pill: an elevated neutral pill (res/values(-night)/colors.xml, copied from src/theme/tokens.ts)
   * with the accent ring; the time turns accent on a break and muted while paused. Slightly translucent, so what is
   * underneath still shows through.
   */
  private fun palette(context: Context, state: LiveState): Tone {
    fun color(id: Int) = ContextCompat.getColor(context, id)
    val accent = FocusLiveRenderer.accentInt(context, state.accentColor)
    val bg = color(R.color.dayframe_focus_pill)
    return Tone(
      bg = Color.argb(0xEB, Color.red(bg), Color.green(bg), Color.blue(bg)),
      border = color(R.color.dayframe_focus_pill_border),
      text = when {
        state.isPaused -> color(R.color.dayframe_focus_muted)
        state.isBreak -> accent
        else -> color(R.color.dayframe_focus_text)
      },
      arc = if (state.isPaused) color(R.color.dayframe_focus_badge_paused) else accent,
      track = color(R.color.dayframe_focus_track),
    )
  }

  private fun draw(context: Context, state: LiveState) {
    val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
    if (view == null) build(context, wm)
    val pill = view ?: return
    val tone = palette(context, state)
    (pill.background as? GradientDrawable)?.apply {
      setColor(tone.bg)
      setStroke(dp(context, 1f).coerceAtLeast(1), tone.border)
    }
    ring?.arcColor = tone.arc
    ring?.trackColor = tone.track
    val text = tone.text
    val now = System.currentTimeMillis()
    val clock = chrono ?: return
    val still = paused ?: return
    if (state.isPaused) {
      clock.stop()
      clock.visibility = View.GONE
      still.visibility = View.VISIBLE
      still.text = state.pausedText
      still.setTextColor(text)
      ring?.fraction = state.progress.toFloat() / state.progressMax.coerceAtLeast(1)
    } else {
      still.visibility = View.GONE
      clock.visibility = View.VISIBLE
      clock.setTextColor(text)
      val elapsedNow = SystemClock.elapsedRealtime()
      if (state.isCountdown) {
        val remaining = (state.targetEpochMs - now).coerceAtLeast(0L)
        val done = state.progress.toFloat() / state.progressMax.coerceAtLeast(1)
        totalMs = if (done < 0.999f) (remaining / (1f - done)).toLong() else remaining
        clock.base = elapsedNow + remaining
        clock.isCountDown = true
      } else {
        totalMs = 60_000L
        clock.base = elapsedNow - (now - state.targetEpochMs).coerceAtLeast(0L)
        clock.isCountDown = false
      }
      clock.setOnChronometerTickListener { tick(context, it) }
      clock.start()
      tick(context, clock)
    }
    pill.invalidate()
  }

  private fun tick(context: Context, clock: Chronometer) {
    val current = state ?: return
    val elapsedNow = SystemClock.elapsedRealtime()
    if (current.isCountdown) {
      val remaining = clock.base - elapsedNow
      if (remaining <= 0) {
        // The app (asleep) has not said what comes next yet; the pill leaves rather than show a negative time.
        refresh(context)
        return
      }
      ring?.fraction = if (totalMs > 0) 1f - remaining.toFloat() / totalMs else 0f
      clock.text = format(remaining)
    } else {
      val elapsed = elapsedNow - clock.base
      ring?.fraction = (elapsed % 60_000L) / 60_000f
      clock.text = format(elapsed)
    }
  }

  private fun format(ms: Long): String {
    val total = ((ms + 999) / 1000).coerceAtLeast(0)
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%02d:%02d".format(m, s)
  }

  private fun build(context: Context, wm: WindowManager) {
    val pill = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(context, 7f), dp(context, 4f), dp(context, 10f), dp(context, 4f))
      background = GradientDrawable().apply {
        cornerRadius = dp(context, 14f).toFloat()
      }
      elevation = dp(context, 2f).toFloat()
      contentDescription = "집중 타이머, Dayframe 열기"
    }
    val ringView = RingView(context).apply { layoutParams = LinearLayout.LayoutParams(dp(context, 15f), dp(context, 15f)) }
    val textParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
      .apply { marginStart = dp(context, 6f) }
    val clock = Chronometer(context).apply {
      layoutParams = textParams
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      fontFeatureSettings = "tnum"
      includeFontPadding = false
    }
    val still = TextView(context).apply {
      layoutParams = LinearLayout.LayoutParams(textParams)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      fontFeatureSettings = "tnum"
      includeFontPadding = false
      visibility = View.GONE
    }
    pill.addView(ringView)
    pill.addView(clock)
    pill.addView(still)
    pill.alpha = 0.92f

    val saved = prefs(context)
    val layout = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      // The top left, just under the status bar, where Dayframe shows its own pill.
      x = saved.getInt("x", dp(context, 14f))
      y = saved.getInt("y", statusBarHeight(context) + dp(context, 6f))
    }
    pill.setOnTouchListener(DragOrTap(context, wm, layout))
    runCatching { wm.addView(pill, layout) }.onFailure { return }
    view = pill
    params = layout
    chrono = clock
    paused = still
    ring = ringView
  }

  private fun statusBarHeight(context: Context): Int {
    val id = context.resources.getIdentifier("status_bar_height", "dimen", "android")
    return if (id > 0) context.resources.getDimensionPixelSize(id) else dp(context, 24f)
  }

  private class DragOrTap(
    private val context: Context, private val wm: WindowManager, private val layout: WindowManager.LayoutParams,
  ) : View.OnTouchListener {
    private var downX = 0f
    private var downY = 0f
    private var startX = 0
    private var startY = 0
    private var moved = false

    override fun onTouch(v: View, event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.rawX
          downY = event.rawY
          startX = layout.x
          startY = layout.y
          moved = false
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (abs(dx) > 12 || abs(dy) > 12) moved = true
          if (moved) {
            layout.x = (startX + dx).toInt().coerceAtLeast(0)
            layout.y = (startY + dy).toInt().coerceAtLeast(0)
            runCatching { wm.updateViewLayout(v, layout) }
          }
        }
        MotionEvent.ACTION_UP -> {
          if (moved) {
            FocusOverlay.prefs(context).edit().putInt("x", layout.x).putInt("y", layout.y).apply()
          } else {
            v.performClick()
            val open = Intent(Intent.ACTION_VIEW, Uri.parse("dayframe:///focus")).apply {
              setPackage(context.packageName)
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            runCatching { context.startActivity(open) }
          }
        }
      }
      return true
    }
  }

  /** The thin progress ring of the pill. */
  private class RingView(context: Context) : View(context) {
    var fraction = 0f
      set(value) {
        field = value.coerceIn(0f, 1f)
        invalidate()
      }
    var arcColor = Color.GRAY
      set(value) {
        field = value
        invalidate()
      }
    var trackColor = Color.LTGRAY
      set(value) {
        field = value
        invalidate()
      }
    private val track = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val arc = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
    private val box = RectF()

    override fun onDraw(canvas: Canvas) {
      val stroke = width * 0.13f
      track.strokeWidth = stroke
      track.color = trackColor
      arc.strokeWidth = stroke
      arc.color = arcColor
      box.set(stroke / 2, stroke / 2, width - stroke / 2, height - stroke / 2)
      canvas.drawOval(box, track)
      canvas.drawArc(box, -90f, 360f * fraction, false, arc)
    }
  }
}
