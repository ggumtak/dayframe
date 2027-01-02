package com.ggumtak.dayframe.focuslive

import android.animation.ValueAnimator
import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.transition.AutoTransition
import android.transition.TransitionManager
import android.transition.TransitionSet
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Chronometer
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import kotlin.math.abs
import kotlin.math.min

/**
 * The running timer as a floating pill over other apps:
 * compact by default (progress ring, clock, pause/resume), expands horizontally on body tap to reveal
 * check/stop/open controls, and can be dragged down to a bottom close target to dismiss for the current session.
 * Hidden while Dayframe itself is on screen. Needs 다른 앱 위에 표시. While it is there the timer's notification has no
 * status-bar chip, and the chip is back as soon as it goes (`standsIn`).
 */
internal object FocusOverlay {
  private const val ROUTINE_RECEIVER = "com.ggumtak.dayframe.focusguard.RoutineReceiver"
  private const val ROUTINE_DONE = "com.ggumtak.dayframe.focusguard.ROUTINE_DONE"
  private const val ROUTINE_STOP = "com.ggumtak.dayframe.focusguard.ROUTINE_STOP"
  private const val ROUTINE_PAUSE = "com.ggumtak.dayframe.focusguard.ROUTINE_PAUSE"
  private const val ROUTINE_RESUME = "com.ggumtak.dayframe.focusguard.ROUTINE_RESUME"
  private const val AUTO_COLLAPSE_MS = 5000L
  private const val BRING_BACK_MS = 3000L
  private const val LOCK_LOOK_MS = 1_000L

  private val main = Handler(Looper.getMainLooper())

  @Volatile private var state: LiveState? = null
  /** `state` is what an earlier process saved; nothing in this one has confirmed it yet. */
  @Volatile private var fromBefore = false
  @Volatile private var appVisible = false
  @Volatile private var lifecycleWatched = false

  internal val isAppVisible: Boolean get() = appVisible

  /** The pill shows the timer now, so the status bar does not. Written on the main thread only. */
  @Volatile internal var standsIn = false
    private set
  private var lockWatch: BroadcastReceiver? = null

  private var view: LinearLayout? = null
  private var params: WindowManager.LayoutParams? = null
  private var chrono: Chronometer? = null
  private var paused: TextView? = null
  private var ring: RingView? = null
  private var pauseBtn: ActionCircleView? = null
  private var extraGroup: LinearLayout? = null
  private var checkBtn: ActionCircleView? = null
  private var stopBtn: ActionCircleView? = null
  private var openBtn: ActionCircleView? = null
  private var totalMs = 0L

  private var expanded = false
  private var collapseRunnable: Runnable? = null

  private var dismissView: CloseTargetView? = null
  private var activeSessionKey: String? = null

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-overlay", Context.MODE_PRIVATE)

  fun enabled(context: Context): Boolean = prefs(context).getBoolean("enabled", true)

  fun setEnabled(context: Context, value: Boolean) {
    val app = context.applicationContext
    // The app says this each time it opens; only switching it on brings back a pill that was dragged away.
    val switchedOn = value && !enabled(app)
    prefs(app).edit().putBoolean("enabled", value).apply()
    main.post {
      if (switchedOn) listOf(false, true).forEach { dismissals(app).forget(it) }
      refreshOnMain(app)
    }
  }

  /** On disk, so a pill dragged away stays away for its session in the next process too. */
  private fun dismissals(context: Context): PillDismissals {
    val prefs = prefs(context)
    return PillDismissals({ prefs.getString(it, null) }) { slot, key -> prefs.edit().putString(slot, key).apply() }
  }

  fun allowed(context: Context): Boolean = runCatching { Settings.canDrawOverlays(context) }.getOrDefault(false)

  /**
   * Follows Dayframe's own screens, so the pill steps aside while the app is in front. Called as the process
   * starts, before any screen, so none is missed; `inFront` is what to assume when it is called later.
   */
  @Synchronized
  fun watch(app: Application, inFront: Boolean = false) {
    if (lifecycleWatched) return
    lifecycleWatched = true
    app.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
      private val screens = ScreenCount()
      override fun onActivityStarted(activity: Activity) {
        screens.started()
        moved(activity)
      }
      override fun onActivityStopped(activity: Activity) {
        screens.stopped()
        moved(activity)
      }
      private fun moved(activity: Activity) {
        val before = appVisible
        appVisible = screens.visible
        refresh(activity.applicationContext)
        if (appVisible != before) WorkoutLive.appMoved(activity)
      }
      override fun onActivityCreated(activity: Activity, saved: Bundle?) {}
      override fun onActivityResumed(activity: Activity) {}
      override fun onActivityPaused(activity: Activity) {}
      override fun onActivitySaveInstanceState(activity: Activity, out: Bundle) {}
      override fun onActivityDestroyed(activity: Activity) {}
    })
    if (inFront) appVisible = true
    // Later, out of the way of what the process was started for.
    main.postDelayed({ bringBack(app) }, BRING_BACK_MS)
  }

  /**
   * A new process has lost the pill of a timer that goes on; its notification has stayed. Nobody asked for this, so a
   * failure is only a pill less, never a crash each time the process starts.
   */
  fun bringBack(context: Context) {
    if (state != null) return
    val app = context.applicationContext
    main.post { runCatching { refreshOnMain(app) } }
  }

  /** The alarm, on the main thread: also notices that the pill may no longer be drawn over other apps. */
  fun lookAgain(context: Context) {
    val app = context.applicationContext
    // The pill first: a new process does not draw the chip and take it away again. At once, not posted: Android may end
    // a process started for the alarm as soon as its receiver returns, and the next alarm would never be set.
    runCatching { refreshOnMain(app) }
    runCatching { FocusLiveRenderer.redraw(app) }
  }

  fun show(context: Context, next: LiveState) {
    state = next
    fromBefore = false
    refresh(context)
  }

  /** From FocusLiveRenderer.returnPill only, which holds the lock that `show` and `hide` are called under. */
  fun returned(saved: LiveState) {
    if (state != null) return
    state = saved
    fromBefore = true
  }

  /** Under the same lock: `ended` is over, unless something newer came meanwhile. */
  fun takeOver(ended: LiveState, next: LiveState, fromBefore: Boolean) {
    if (state !== ended) return
    state = next
    this.fromBefore = fromBefore
  }

  /** Under the same lock. A routine run stays: its engine keeps it, not the app's screens. */
  fun forgetReturnedFocus(context: Context) {
    if (!fromBefore || state?.routine != false) return
    state = null
    fromBefore = false
    refresh(context)
  }

  fun hide(context: Context) {
    state = null
    refresh(context)
  }

  /** The focus timer or the routine run ended: its pill may show again the next time. */
  fun forgetDismissal(context: Context, routine: Boolean) {
    val app = context.applicationContext
    main.post { dismissals(app).forget(routine) }
  }

  private fun refresh(context: Context) {
    val app = context.applicationContext
    main.post { refreshOnMain(app) }
  }

  private fun refreshOnMain(app: Context) {
    place(app)
    settle(app)
  }

  /** Makes the notifications fit the pill, so exactly one of pill and status-bar chip shows the timer. */
  private fun settle(app: Context) {
    watchLock(app, view != null)
    val ended = !appVisible && state?.let { pillEnded(it, System.currentTimeMillis()) } == true
    standsIn = pillStandsIn(view != null, covered(app), ended, standsIn)
    if (state != null) runCatching { FocusLiveRenderer.keepOnPill(app, view != null) }
    runCatching { FocusLiveRenderer.matchChips(app) }
  }

  /** The lock screen lies over the pill, and shows the timer by its notification alone. */
  private fun covered(app: Context): Boolean = runCatching {
    !(app.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive ||
      (app.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked
  }.getOrDefault(false)

  private fun watchLock(app: Context, wanted: Boolean) {
    if (wanted == (lockWatch != null)) return
    lockWatch?.let { runCatching { app.unregisterReceiver(it) } }
    lockWatch = null
    if (!wanted) return
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent?) {
        settle(app)
        // Told a moment before the lock screen is really gone, it would stay counted as locked.
        if (covered(app)) main.postDelayed({ settle(app) }, LOCK_LOOK_MS)
      }
    }
    val filter = IntentFilter(Intent.ACTION_SCREEN_OFF).apply {
      addAction(Intent.ACTION_SCREEN_ON)
      addAction(Intent.ACTION_USER_PRESENT)
    }
    // Exported, because USER_PRESENT comes from the system UI, another app than the system. Only Android may send these.
    runCatching { ContextCompat.registerReceiver(app, receiver, filter, ContextCompat.RECEIVER_EXPORTED) }
      .onSuccess { lockWatch = receiver }
  }

  private fun place(app: Context) {
    if (state == null && !appVisible) runCatching { FocusLiveRenderer.returnPill(app) }
    if (state?.let { !it.routine && pillEnded(it, System.currentTimeMillis()) } == true) runCatching { FocusLiveRenderer.advance(app) }
    state?.takeIf { !appVisible && pillEnded(it, System.currentTimeMillis()) }?.let { ended ->
      runCatching { FocusLiveRenderer.handOver(app, ended) }
    }
    val current = state
    if (current == null) {
      activeSessionKey = null
      remove(app)
      return
    }
    val key = pillKey(current)
    val dismissed = dismissals(app).hides(current)
    if (activeSessionKey != null && activeSessionKey != key && expanded) {
      setExpanded(app, false, animate = false)
    }
    activeSessionKey = key
    val wanted = !dismissed && !appVisible && enabled(app) && allowed(app) && !pillEnded(current, System.currentTimeMillis())
    if (!wanted) remove(app) else draw(app, current)
  }

  private fun dp(context: Context, value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics).toInt()

  private fun cancelAutoCollapse() {
    collapseRunnable?.let { main.removeCallbacks(it) }
    collapseRunnable = null
  }

  private fun scheduleAutoCollapse(context: Context) {
    cancelAutoCollapse()
    val app = context.applicationContext
    val runnable = Runnable {
      collapseRunnable = null
      setExpanded(app, false, animate = true)
    }
    collapseRunnable = runnable
    main.postDelayed(runnable, AUTO_COLLAPSE_MS)
  }

  private fun toggleExpanded(context: Context) {
    setExpanded(context, !expanded, animate = true)
  }

  private fun setExpanded(context: Context, next: Boolean, animate: Boolean) {
    cancelAutoCollapse()
    val pill = view ?: run {
      expanded = false
      return
    }
    if (expanded == next) {
      if (next) scheduleAutoCollapse(context)
      return
    }
    if (animate) {
      runCatching {
        val transition = AutoTransition().apply {
          ordering = TransitionSet.ORDERING_TOGETHER
          duration = 180L
        }
        TransitionManager.beginDelayedTransition(pill, transition)
      }
    }
    expanded = next
    extraGroup?.visibility = if (next) View.VISIBLE else View.GONE
    pill.contentDescription = if (next) "집중 타이머, 버튼 접기" else "집중 타이머, 버튼 펼치기"
    if (next) {
      scheduleAutoCollapse(context)
      val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
      val lp = params
      if (wm != null && lp != null) {
        pill.post {
          if (view === pill) clampToScreen(context, wm, pill, lp, save = false)
        }
      }
    }
  }

  private fun remove(context: Context) {
    cancelAutoCollapse()
    hideDismissTarget(context)
    expanded = false
    val current = view ?: return
    runCatching { chrono?.stop() }
    runCatching { (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(current) }
    view = null
    params = null
    chrono = null
    paused = null
    ring = null
    pauseBtn = null
    extraGroup = null
    checkBtn = null
    stopBtn = null
    openBtn = null
  }

  private fun showDismissTarget(context: Context) {
    if (dismissView != null) return
    val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
    val target = CloseTargetView(context).apply {
      alpha = 0f
    }
    val sizePx = dp(context, 76f)
    val layout = WindowManager.LayoutParams(
      sizePx,
      sizePx,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
      // Center the 58dp circle at 48dp above the bottom edge (with 9dp breathing room on all sides for 1.18x scale).
      y = dp(context, 39f)
    }
    runCatching { wm.addView(target, layout) }.onFailure { return }
    dismissView = target
    target.animate().alpha(1f).setDuration(140L).start()
  }

  private fun hideDismissTarget(context: Context) {
    val target = dismissView ?: return
    dismissView = null
    runCatching { target.animate().cancel() }
    runCatching { (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).removeView(target) }
  }

  private fun isFingerInDismissZone(context: Context, rawX: Float, rawY: Float): Boolean {
    val target = dismissView
    val centerX: Float
    val centerY: Float
    if (target != null && target.width > 0 && target.height > 0) {
      val loc = IntArray(2)
      target.getLocationOnScreen(loc)
      centerX = loc[0] + target.width / 2f
      centerY = loc[1] + target.height / 2f
    } else {
      val dm = context.resources.displayMetrics
      centerX = dm.widthPixels / 2f
      centerY = dm.heightPixels - dp(context, 77f).toFloat()
    }
    val hitRadius = dp(context, 76f).toFloat()
    val dx = rawX - centerX
    val dy = rawY - centerY
    return dx * dx + dy * dy <= hitRadius * hitRadius
  }

  private fun clampToScreen(
    context: Context,
    wm: WindowManager,
    pill: View,
    layout: WindowManager.LayoutParams,
    save: Boolean,
  ) {
    val dm = context.resources.displayMetrics
    val pillW = if (pill.width > 0) pill.width else dp(context, 120f)
    val pillH = if (pill.height > 0) pill.height else dp(context, 36f)
    val maxX = (dm.widthPixels - pillW).coerceAtLeast(0)
    val maxY = (dm.heightPixels - pillH).coerceAtLeast(0)
    layout.x = layout.x.coerceIn(0, maxX)
    layout.y = layout.y.coerceIn(0, maxY)
    runCatching { wm.updateViewLayout(pill, layout) }
    if (save) {
      prefs(context).edit().putInt("x", layout.x).putInt("y", layout.y).apply()
    }
  }

  private fun openApp(context: Context, routine: Boolean) {
    val open = Intent(Intent.ACTION_VIEW, Uri.parse(if (routine) "dayframe:///" else "dayframe:///focus")).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    runCatching { context.startActivity(open) }
  }

  private fun dispatchOrOpen(context: Context, action: String) {
    if (!FocusLiveRenderer.answer(context, action)) openApp(context, routine = false)
  }

  private fun sendRoutineAction(context: Context, action: String) {
    val intent = Intent(action).setComponent(ComponentName(context.packageName, ROUTINE_RECEIVER))
    runCatching { context.sendBroadcast(intent) }
  }

  private class Tone(
    val bg: Int,
    val border: Int,
    val text: Int,
    val muted: Int,
    val arc: Int,
    val track: Int,
    val accent: Int,
    val accentSoft: Int,
    val buttonBg: Int,
    val danger: Int,
  )

  /**
   * An elevated neutral pill (res/values(-night)/colors.xml, copied from src/theme/tokens.ts)
   * with the accent ring; the time turns accent on a break and muted while paused. Slightly translucent, so what is
   * underneath still shows through.
   */
  private fun palette(context: Context, state: LiveState): Tone {
    fun color(id: Int) = ContextCompat.getColor(context, id)
    val accent = FocusLiveRenderer.accentInt(context, state)
    val bg = color(R.color.dayframe_focus_pill)
    val muted = color(R.color.dayframe_focus_muted)
    val track = color(R.color.dayframe_focus_track)
    return Tone(
      bg = Color.argb(0xEB, Color.red(bg), Color.green(bg), Color.blue(bg)),
      border = color(R.color.dayframe_focus_pill_border),
      text = when {
        state.isPaused -> muted
        state.isBreak -> accent
        else -> color(R.color.dayframe_focus_text)
      },
      muted = muted,
      arc = if (state.isPaused) color(R.color.dayframe_focus_badge_paused) else accent,
      track = track,
      accent = accent,
      accentSoft = Color.argb(0x2E, Color.red(accent), Color.green(accent), Color.blue(accent)),
      buttonBg = track,
      danger = color(R.color.dayframe_focus_danger),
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

    pauseBtn?.apply {
      glyph = when (pillButton(state)) {
        PillButton.END_REST -> Glyph.CLOSE
        PillButton.RESUME -> Glyph.PLAY
        PillButton.PAUSE -> Glyph.PAUSE
      }
      circleColor = tone.buttonBg
      iconColor = tone.accent
      contentDescription = when (pillButton(state)) {
        PillButton.END_REST -> "휴식 끝내기"
        PillButton.RESUME -> if (state.routine) "루틴 이어하기" else "집중 이어하기"
        PillButton.PAUSE -> if (state.routine) "일시정지" else "집중 일시정지"
      }
    }
    val finishes = if (pillButton(state) == PillButton.END_REST) View.GONE else View.VISIBLE
    checkBtn?.apply {
      visibility = finishes
      circleColor = tone.accentSoft
      iconColor = tone.accent
      contentDescription = if (state.routine) "루틴 단계 완료" else "집중 마치고 완료"
    }
    stopBtn?.apply {
      visibility = finishes
      circleColor = tone.buttonBg
      iconColor = tone.danger
      contentDescription = if (state.routine) "루틴 끝내기" else "집중 끝내기"
    }
    openBtn?.apply {
      circleColor = tone.buttonBg
      iconColor = tone.muted
      contentDescription = "Dayframe 열기"
    }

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
        totalMs = countdownTotal(state, now)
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
    val app = context.applicationContext
    val layout = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      // Within the system bars, which `clampToScreen` does not count: Android itself keeps the pill whole there.
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
    }
    putWhereSaved(app, layout)

    val pill = DraggablePillLayout(app, wm, layout).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(app, 9f), dp(app, 4f), dp(app, 4f), dp(app, 4f))
      background = GradientDrawable().apply {
        cornerRadius = dp(app, 22f).toFloat()
      }
      elevation = dp(app, 3f).toFloat()
      contentDescription = "집중 타이머, 버튼 펼치기"
      alpha = 0.94f
    }

    val ringView = RingView(app).apply {
      layoutParams = LinearLayout.LayoutParams(dp(app, 16f), dp(app, 16f))
    }
    val textParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
      .apply { marginStart = dp(app, 6f) }
    val clock = Chronometer(app).apply {
      layoutParams = textParams
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      fontFeatureSettings = "tnum"
      includeFontPadding = false
    }
    val still = TextView(app).apply {
      layoutParams = LinearLayout.LayoutParams(textParams)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      fontFeatureSettings = "tnum"
      includeFontPadding = false
      visibility = View.GONE
    }

    val btnSize = dp(app, 28f)
    val btnGap = dp(app, 4f)

    val pauseView = ActionCircleView(app, Glyph.PAUSE).apply {
      layoutParams = LinearLayout.LayoutParams(btnSize, btnSize).apply { marginStart = dp(app, 8f) }
      setOnClickListener {
        val current = state ?: return@setOnClickListener
        val button = pillButton(current)
        if (button == PillButton.END_REST) setExpanded(app, false, animate = false)
        else if (expanded) scheduleAutoCollapse(app)
        when (button) {
          PillButton.END_REST -> dispatchOrOpen(app, "endRest")
          PillButton.RESUME -> if (current.routine) sendRoutineAction(app, ROUTINE_RESUME) else dispatchOrOpen(app, "resume")
          PillButton.PAUSE -> if (current.routine) sendRoutineAction(app, ROUTINE_PAUSE) else dispatchOrOpen(app, "pause")
        }
      }
    }

    val checkView = ActionCircleView(app, Glyph.CHECK).apply {
      layoutParams = LinearLayout.LayoutParams(btnSize, btnSize).apply { marginStart = btnGap }
      setOnClickListener {
        val current = state ?: return@setOnClickListener
        setExpanded(app, false, animate = false)
        if (current.routine) {
          sendRoutineAction(app, ROUTINE_DONE)
        } else if (!current.isBreak) {
          dispatchOrOpen(app, "complete")
        }
      }
    }

    val stopView = ActionCircleView(app, Glyph.STOP).apply {
      layoutParams = LinearLayout.LayoutParams(btnSize, btnSize).apply { marginStart = btnGap }
      setOnClickListener {
        val current = state ?: return@setOnClickListener
        setExpanded(app, false, animate = false)
        when {
          current.routine -> sendRoutineAction(app, ROUTINE_STOP)
          current.isBreak -> dispatchOrOpen(app, "endRest")
          else -> dispatchOrOpen(app, "cancel")
        }
      }
    }

    val openView = ActionCircleView(app, Glyph.OPEN).apply {
      layoutParams = LinearLayout.LayoutParams(btnSize, btnSize).apply { marginStart = btnGap }
      setOnClickListener {
        val current = state
        setExpanded(app, false, animate = false)
        openApp(app, routine = current?.routine == true)
      }
    }

    val extraContainer = LinearLayout(app).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      visibility = View.GONE
      addView(checkView)
      addView(stopView)
      addView(openView)
    }

    pill.addView(ringView)
    pill.addView(clock)
    pill.addView(still)
    pill.addView(pauseView)
    pill.addView(extraContainer)

    runCatching { wm.addView(pill, layout) }.onFailure { return }
    view = pill
    params = layout
    chrono = clock
    paused = still
    ring = ringView
    pauseBtn = pauseView
    extraGroup = extraContainer
    checkBtn = checkView
    stopBtn = stopView
    openBtn = openView
    expanded = false
    pill.post {
      if (view === pill) clampToScreen(app, wm, pill, layout, save = false)
    }
  }

  private fun putWhereSaved(app: Context, layout: WindowManager.LayoutParams) {
    val saved = prefs(app)
    // The top left, just under the status bar.
    layout.x = saved.getInt("x", dp(app, 14f))
    layout.y = saved.getInt("y", statusBarHeight(app) + dp(app, 6f))
  }

  private fun statusBarHeight(context: Context): Int {
    val id = context.resources.getIdentifier("status_bar_height", "dimen", "android")
    return if (id > 0) context.resources.getDimensionPixelSize(id) else dp(context, 24f)
  }

  /**
   * Pill container that lets short taps reach action buttons or toggle expand/collapse on the body,
   * while intercepting drags from anywhere on the pill to reposition it or drop it into the bottom dismiss target.
   */
  private class DraggablePillLayout(
    context: Context,
    private val wm: WindowManager,
    private val layout: WindowManager.LayoutParams,
  ) : LinearLayout(context) {
    private val touchSlop = dp(context, 8f).toFloat()
    private var downX = 0f
    private var downY = 0f
    private var startX = 0
    private var startY = 0
    private var dragging = false
    private var inDismissZone = false

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.rawX
          downY = event.rawY
          startX = layout.x
          startY = layout.y
          dragging = false
          inDismissZone = false
          return false
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
            startDrag()
            return true
          }
          return false
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          return false
        }
      }
      return false
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          return true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (!dragging && (abs(dx) > touchSlop || abs(dy) > touchSlop)) {
            startDrag()
          }
          if (dragging) {
            layout.x = (startX + dx).toInt()
            layout.y = (startY + dy).toInt()
            runCatching { wm.updateViewLayout(this, layout) }
            val over = isFingerInDismissZone(context, event.rawX, event.rawY)
            if (over != inDismissZone) {
              inDismissZone = over
              dismissView?.setActive(over)
              if (over) performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            }
          }
          return true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          val wasDragging = dragging
          val shouldDismiss = wasDragging && inDismissZone && event.actionMasked == MotionEvent.ACTION_UP
          dragging = false
          inDismissZone = false
          if (wasDragging) {
            hideDismissTarget(context)
            if (shouldDismiss) {
              val feedback = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
              } else {
                HapticFeedbackConstants.VIRTUAL_KEY
              }
              performHapticFeedback(feedback)
              state?.let { dismissals(context).dismiss(it) }
              remove(context)
              settle(context.applicationContext)
            } else {
              clampToScreen(context, wm, this, layout, save = true)
            }
          } else if (event.actionMasked == MotionEvent.ACTION_UP) {
            performClick()
          }
          return true
        }
      }
      return super.onTouchEvent(event)
    }

    /** The screen turned: from its own place back onto what is there now, or it could stay below the edge unseen. */
    override fun onConfigurationChanged(newConfig: Configuration?) {
      super.onConfigurationChanged(newConfig)
      post {
        if (dragging || view !== this) return@post
        putWhereSaved(context, layout)
        clampToScreen(context, wm, this, layout, save = false)
      }
    }

    override fun performClick(): Boolean {
      super.performClick()
      toggleExpanded(context)
      return true
    }

    private fun startDrag() {
      dragging = true
      setExpanded(context, false, animate = false)
      showDismissTarget(context)
    }
  }

  private enum class Glyph { PAUSE, PLAY, CHECK, STOP, CLOSE, OPEN }

  /** Crisp custom-drawn circular action button (28dp) for the floating overlay pill. */
  private class ActionCircleView(context: Context, initialGlyph: Glyph) : View(context) {
    var glyph: Glyph = initialGlyph
      set(value) {
        if (field == value) return
        field = value
        invalidate()
      }
    var circleColor: Int = Color.LTGRAY
      set(value) {
        if (field == value) return
        field = value
        invalidate()
      }
    var iconColor: Int = Color.DKGRAY
      set(value) {
        if (field == value) return
        field = value
        invalidate()
      }

    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    private val path = Path()
    private val rect = RectF()

    init {
      isClickable = true
      isFocusable = true
    }

    override fun drawableStateChanged() {
      super.drawableStateChanged()
      invalidate()
    }

    override fun onDraw(canvas: Canvas) {
      val w = width.toFloat()
      val h = height.toFloat()
      if (w <= 0f || h <= 0f) return
      val cx = w / 2f
      val cy = h / 2f
      val size = min(w, h)
      val alphaScale = if (isPressed) 0.72f else 1f

      bgPaint.color = circleColor
      bgPaint.alpha = (Color.alpha(circleColor) * alphaScale).toInt().coerceIn(0, 255)
      canvas.drawCircle(cx, cy, size / 2f, bgPaint)

      fillPaint.color = iconColor
      fillPaint.alpha = (Color.alpha(iconColor) * alphaScale).toInt().coerceIn(0, 255)
      strokePaint.color = iconColor
      strokePaint.alpha = (Color.alpha(iconColor) * alphaScale).toInt().coerceIn(0, 255)

      when (glyph) {
        Glyph.PAUSE -> {
          val barW = size * 0.105f
          val barH = size * 0.36f
          val gap = size * 0.11f
          val rx = barW / 2f
          rect.set(cx - gap / 2f - barW, cy - barH / 2f, cx - gap / 2f, cy + barH / 2f)
          canvas.drawRoundRect(rect, rx, rx, fillPaint)
          rect.set(cx + gap / 2f, cy - barH / 2f, cx + gap / 2f + barW, cy + barH / 2f)
          canvas.drawRoundRect(rect, rx, rx, fillPaint)
        }
        Glyph.PLAY -> {
          path.reset()
          val left = cx - size * 0.12f
          val right = cx + size * 0.18f
          val top = cy - size * 0.19f
          val bottom = cy + size * 0.19f
          path.moveTo(left, top)
          path.lineTo(right, cy)
          path.lineTo(left, bottom)
          path.close()
          canvas.drawPath(path, fillPaint)
        }
        Glyph.CHECK -> {
          strokePaint.strokeWidth = size * 0.095f
          path.reset()
          path.moveTo(cx - size * 0.18f, cy + size * 0.01f)
          path.lineTo(cx - size * 0.04f, cy + size * 0.15f)
          path.lineTo(cx + size * 0.20f, cy - size * 0.14f)
          canvas.drawPath(path, strokePaint)
        }
        Glyph.STOP -> {
          val half = size * 0.155f
          val rx = size * 0.055f
          rect.set(cx - half, cy - half, cx + half, cy + half)
          canvas.drawRoundRect(rect, rx, rx, fillPaint)
        }
        Glyph.CLOSE -> {
          strokePaint.strokeWidth = size * 0.09f
          val half = size * 0.145f
          canvas.drawLine(cx - half, cy - half, cx + half, cy + half, strokePaint)
          canvas.drawLine(cx + half, cy - half, cx - half, cy + half, strokePaint)
        }
        Glyph.OPEN -> {
          strokePaint.strokeWidth = size * 0.085f
          val half = size * 0.145f
          canvas.drawLine(cx - half, cy + half, cx + half, cy - half, strokePaint)
          path.reset()
          path.moveTo(cx - half * 0.15f, cy - half)
          path.lineTo(cx + half, cy - half)
          path.lineTo(cx + half, cy + half * 0.15f)
          canvas.drawPath(path, strokePaint)
        }
      }
    }
  }

  /** Bottom-center circular dismiss badge (`×`) displayed while dragging the floating pill. */
  private class CloseTargetView(context: Context) : View(context) {
    private val baseRadius = dp(context, 29f).toFloat()
    private val borderWidth = dp(context, 1.5f).coerceAtLeast(1).toFloat()
    private val idleBg: Int
    private val idleBorder: Int
    private val idleIcon: Int
    private val dangerBg: Int
    private val dangerIcon: Int

    private var active = false
    private var scale = 1f
    private var scaleAnim: ValueAnimator? = null

    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = borderWidth
    }
    private val crossPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
    }

    init {
      val pillColor = ContextCompat.getColor(context, R.color.dayframe_focus_pill)
      idleBg = Color.argb(0xEC, Color.red(pillColor), Color.green(pillColor), Color.blue(pillColor))
      idleBorder = ContextCompat.getColor(context, R.color.dayframe_focus_pill_border)
      idleIcon = ContextCompat.getColor(context, R.color.dayframe_focus_muted)
      dangerBg = ContextCompat.getColor(context, R.color.dayframe_focus_danger)
      dangerIcon = ContextCompat.getColor(context, R.color.dayframe_focus_on_danger)
    }

    fun setActive(next: Boolean) {
      if (active == next) return
      active = next
      scaleAnim?.cancel()
      val target = if (next) 1.18f else 1f
      scaleAnim = ValueAnimator.ofFloat(scale, target).apply {
        duration = 130L
        addUpdateListener { anim ->
          scale = anim.animatedValue as Float
          invalidate()
        }
        start()
      }
      invalidate()
    }

    override fun onDetachedFromWindow() {
      scaleAnim?.cancel()
      scaleAnim = null
      super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
      val cx = width / 2f
      val cy = height / 2f
      val radius = baseRadius * scale

      fillPaint.color = if (active) dangerBg else idleBg
      borderPaint.color = if (active) dangerBg else idleBorder
      crossPaint.color = if (active) dangerIcon else idleIcon
      crossPaint.strokeWidth = baseRadius * 0.11f * scale

      canvas.drawCircle(cx, cy, radius, fillPaint)
      canvas.drawCircle(cx, cy, radius - borderWidth / 2f, borderPaint)

      val half = baseRadius * 0.34f * scale
      canvas.drawLine(cx - half, cy - half, cx + half, cy + half, crossPaint)
      canvas.drawLine(cx + half, cy - half, cx - half, cy + half, crossPaint)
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
