package com.ggumtak.dayframe.focuslive

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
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
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.min

/**
 * Delivers Pomodoro break start/end alerts on Android both as:
 * 1) a high-importance heads-up screen notification (auto-cancelling after 5.5s so the shade stays clean), and
 * 2) a brief floating system overlay popup card (matching `PomodoroBreakPopup.tsx`) over other apps when
 *    `다른 앱 위에 표시` is granted.
 *
 * Driven directly by `RoutineEngine` broadcasts (for native routine/rotation runs) AND by exact `AlarmManager`
 * alarms scheduled from JavaScript (for Focus tab runs while Dayframe is in the background).
 */
internal object FocusBreakBanner {
  private const val CHANNEL_ID = "focus-break-popup"
  private const val CHANNEL_NAME = "뽀모도로 휴식 알림"
  private const val NOTIFICATION_ID = 42079
  private const val REQ_ALARM = 42110
  private const val REQ_OPEN = 42111
  private const val STALE_MS = 90_000L
  private const val SHOW_DURATION_MS = 3_200L
  private const val DEDUPE_MS = 1_500L

  private val main = Handler(Looper.getMainLooper())
  private var bannerView: View? = null
  private var hideRunnable: Runnable? = null

  @Volatile private var lastShownKey: String? = null
  @Volatile private var lastShownAt: Long = 0L

  private data class ScheduledBanner(
    val at: Long,
    val title: String,
    val badge: String,
    val subtitle: String,
    val isStart: Boolean,
  )

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-break-banner", Context.MODE_PRIVATE)

  private fun read(context: Context): List<ScheduledBanner> = runCatching {
    val array = JSONArray(prefs(context).getString("banners", "[]"))
    (0 until array.length()).map { array.getJSONObject(it) }.map {
      ScheduledBanner(
        at = it.getLong("at"),
        title = it.optString("title", ""),
        badge = it.optString("badge", ""),
        subtitle = it.optString("subtitle", ""),
        isStart = it.optBoolean("isStart", true),
      )
    }
  }.getOrDefault(emptyList())

  private fun write(context: Context, list: List<ScheduledBanner>) {
    val array = JSONArray()
    list.forEach {
      array.put(
        JSONObject()
          .put("at", it.at)
          .put("title", it.title)
          .put("badge", it.badge)
          .put("subtitle", it.subtitle)
          .put("isStart", it.isStart),
      )
    }
    prefs(context).edit().putString("banners", array.toString()).apply()
  }

  /** Replaces scheduled Focus-tab break banners (`[{ at, title, badge, subtitle, isStart }]`; empty cancels). */
  @Synchronized
  fun setScheduled(context: Context, json: String) {
    val app = context.applicationContext
    val now = System.currentTimeMillis()
    val items = runCatching {
      val array = JSONArray(json)
      (0 until array.length()).map { array.getJSONObject(it) }.map {
        ScheduledBanner(
          at = it.getLong("at"),
          title = it.optString("title", ""),
          badge = it.optString("badge", ""),
          subtitle = it.optString("subtitle", ""),
          isStart = it.optBoolean("isStart", true),
        )
      }
    }.getOrDefault(emptyList()).filter { it.at > now && it.title.isNotBlank() }.sortedBy { it.at }
    write(app, items)
    scheduleAlarm(app, items.firstOrNull()?.at)
  }

  /** Called by `AlarmManager` when a scheduled Focus-tab break start/end moment arrives. */
  @Synchronized
  fun onAlarm(context: Context) {
    val app = context.applicationContext
    val now = System.currentTimeMillis()
    val all = read(app)
    val due = all.filter { it.at <= now + 1500L }
    val rest = all.filter { it.at > now + 1500L }
    write(app, rest)
    scheduleAlarm(app, rest.firstOrNull()?.at)
    val last = due.lastOrNull() ?: return
    if (now - last.at <= STALE_MS) {
      show(
        context = app,
        title = last.title,
        badge = last.badge,
        subtitle = last.subtitle,
        isStart = last.isStart,
        postNotification = true,
        onlyWhenBackground = true,
      )
    }
  }

  /**
   * Immediately displays the heads-up notification (when `postNotification` is true) and floating overlay popup
   * (when overlay permission is granted and `!onlyWhenBackground || !FocusOverlay.isAppVisible`).
   */
  fun show(
    context: Context,
    title: String,
    badge: String,
    subtitle: String,
    isStart: Boolean,
    postNotification: Boolean = true,
    onlyWhenBackground: Boolean = true,
  ) {
    if (title.isBlank()) return
    val app = context.applicationContext
    val now = System.currentTimeMillis()
    val key = "$isStart:$title:$badge"
    if (lastShownKey == key && now - lastShownAt < DEDUPE_MS) return
    lastShownKey = key
    lastShownAt = now

    if (postNotification) {
      runCatching { postHeadsUpNotification(app, title, badge, subtitle) }
    }
    if (!onlyWhenBackground || !FocusOverlay.isAppVisible) {
      main.post { showOverlayBannerOnMain(app, title, badge, subtitle, isStart) }
    }
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val existing = manager.getNotificationChannel(CHANNEL_ID)
    if (existing != null && existing.canBypassDnd()) return
    val channel = NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH).apply {
      description = "뽀모도로 쉬는 시간이 시작하거나 끝날 때 화면에 알려 줘요."
      enableVibration(true)
      vibrationPattern = longArrayOf(0L, 140L, 90L, 140L)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setBypassDnd(true)
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }

  private fun postHeadsUpNotification(context: Context, title: String, badge: String, subtitle: String) {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
    ensureChannel(context)
    val accent = FocusLiveRenderer.accentInt(context, FocusLiveRenderer.lastAccent(context))
    val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse("dayframe:///focus")).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val openPending = PendingIntent.getActivity(
      context,
      REQ_OPEN,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val headline = if (badge.isNotBlank()) "$title · $badge" else title
    val body = subtitle.ifBlank { if (badge.isNotBlank()) "잠시 숨을 고르고 쉬어 가세요." else "다시 집중을 시작할 시간이에요." }
    val notification = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon(context))
      .setColor(accent)
      .setContentTitle(headline)
      .setContentText(body)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setDefaults(NotificationCompat.DEFAULT_VIBRATE)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .setOnlyAlertOnce(false)
      .setTimeoutAfter(5_500L)
      .setContentIntent(openPending)
      .build()
    NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification)
  }

  private fun showOverlayBannerOnMain(
    context: Context,
    title: String,
    badge: String,
    subtitle: String,
    isStart: Boolean,
  ) {
    if (!runCatching { Settings.canDrawOverlays(context) }.getOrDefault(false)) return
    val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
    removeOverlayBannerImmediate(context, wm)

    val dm = context.resources.displayMetrics
    val cardWidth = min(dm.widthPixels - dp(context, 32f), dp(context, 336f))
    val accent = FocusLiveRenderer.accentInt(context, FocusLiveRenderer.lastAccent(context))
    val pillBg = ContextCompat.getColor(context, R.color.dayframe_focus_pill)
    val borderColor = if (isStart) accent else ContextCompat.getColor(context, R.color.dayframe_focus_pill_border)
    val textColor = ContextCompat.getColor(context, R.color.dayframe_focus_text)
    val mutedColor = ContextCompat.getColor(context, R.color.dayframe_focus_muted)
    val accentSoft = Color.argb(0x28, Color.red(accent), Color.green(accent), Color.blue(accent))

    val card = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(context, 14f), dp(context, 12f), dp(context, 14f), dp(context, 12f))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 18f).toFloat()
        setColor(Color.argb(0xF5, Color.red(pillBg), Color.green(pillBg), Color.blue(pillBg)))
        setStroke(dp(context, 1.2f).coerceAtLeast(1), borderColor)
      }
      elevation = dp(context, 10f).toFloat()
      isClickable = true
      setOnClickListener { dismissOverlayBanner(context) }
    }

    val iconView = BannerIconView(
      context = context,
      isStart = isStart,
      circleBg = if (isStart) accentSoft else accent,
      glyphColor = if (isStart) accent else Color.WHITE,
    )
    val iconSize = dp(context, 36f)
    card.addView(
      iconView,
      LinearLayout.LayoutParams(iconSize, iconSize).apply {
        marginEnd = dp(context, 12f)
      },
    )

    val textCol = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
    }
    val titleRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val titleTv = TextView(context).apply {
      text = title
      setTextColor(textColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      setTypeface(Typeface.DEFAULT, Typeface.BOLD)
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    titleRow.addView(titleTv, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))

    if (badge.isNotBlank()) {
      val badgeTv = TextView(context).apply {
        text = badge
        setTextColor(accent)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        setPadding(dp(context, 7f), dp(context, 2f), dp(context, 7f), dp(context, 2f))
        background = GradientDrawable().apply {
          shape = GradientDrawable.RECTANGLE
          cornerRadius = dp(context, 99f).toFloat()
          setColor(accentSoft)
        }
      }
      titleRow.addView(
        badgeTv,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          marginStart = dp(context, 6f)
        },
      )
    }
    textCol.addView(titleRow)

    if (subtitle.isNotBlank()) {
      val subTv = TextView(context).apply {
        text = subtitle
        setTextColor(mutedColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
      }
      textCol.addView(
        subTv,
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
          topMargin = dp(context, 2f)
        },
      )
    }

    card.addView(textCol, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))

    val windowType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }
    val statusBarHeight = resolveStatusBarHeight(context)
    val params = WindowManager.LayoutParams(
      cardWidth,
      WindowManager.LayoutParams.WRAP_CONTENT,
      windowType,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
        or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      y = statusBarHeight + dp(context, 14f)
    }

    card.alpha = 0f
    card.translationY = -dp(context, 20f).toFloat()
    runCatching { wm.addView(card, params) }.onFailure { return }
    bannerView = card
    card.animate().alpha(1f).translationY(0f).setDuration(220L).start()

    val runnable = Runnable { dismissOverlayBanner(context) }
    hideRunnable = runnable
    main.postDelayed(runnable, SHOW_DURATION_MS)
  }

  private fun dismissOverlayBanner(context: Context) {
    hideRunnable?.let { main.removeCallbacks(it) }
    hideRunnable = null
    val view = bannerView ?: return
    val wm = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
    view.animate()
      .alpha(0f)
      .translationY(-dp(context, 16f).toFloat())
      .setDuration(180L)
      .withEndAction {
        if (bannerView === view) {
          bannerView = null
          runCatching { wm.removeView(view) }
        }
      }
      .start()
  }

  private fun removeOverlayBannerImmediate(context: Context, wm: WindowManager) {
    hideRunnable?.let { main.removeCallbacks(it) }
    hideRunnable = null
    val view = bannerView ?: return
    bannerView = null
    runCatching { view.animate().cancel() }
    runCatching { wm.removeView(view) }
  }

  private fun alarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    REQ_ALARM,
    Intent(context, FocusLiveActionReceiver::class.java).setAction(FocusLiveActionReceiver.ACTION_BREAK_BANNER_ALARM),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun scheduleAlarm(context: Context, at: Long?) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = alarmIntent(context)
    runCatching { alarms.cancel(intent) }
    if (at == null) return
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    runCatching {
      if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
    }.onFailure { runCatching { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent) } }
  }

  private fun resolveStatusBarHeight(context: Context): Int {
    val resId = context.resources.getIdentifier("status_bar_height", "dimen", "android")
    return if (resId > 0) context.resources.getDimensionPixelSize(resId) else dp(context, 28f)
  }

  private fun resolveSmallIcon(context: Context): Int {
    val resId = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (resId != 0) resId else context.applicationInfo.icon
  }

  private fun dp(context: Context, value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics).toInt()

  /** Circular icon badge matching `PomodoroBreakPopup.tsx` (cup for break start, bolt for break end). */
  private class BannerIconView(
    context: Context,
    private val isStart: Boolean,
    circleBg: Int,
    glyphColor: Int,
  ) : View(context) {
    private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = circleBg
    }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      color = glyphColor
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = glyphColor
    }
    private val cupRect = RectF()
    private val handleRect = RectF()
    private val boltPath = Path()

    override fun onDraw(canvas: Canvas) {
      val cx = width / 2f
      val cy = height / 2f
      val r = min(width, height) / 2f
      canvas.drawCircle(cx, cy, r, bgPaint)

      val unit = r * 0.52f
      strokePaint.strokeWidth = (r * 0.11f).coerceAtLeast(2.2f)
      if (isStart) {
        // Minimal coffee cup silhouette
        cupRect.set(cx - unit * 0.75f, cy - unit * 0.25f, cx + unit * 0.45f, cy + unit * 0.72f)
        canvas.drawRoundRect(cupRect, unit * 0.2f, unit * 0.2f, strokePaint)
        handleRect.set(cx + unit * 0.42f, cy - unit * 0.12f, cx + unit * 0.88f, cy + unit * 0.42f)
        canvas.drawArc(handleRect, -90f, 180f, false, strokePaint)
        canvas.drawLine(cx - unit * 0.35f, cy - unit * 0.72f, cx - unit * 0.35f, cy - unit * 0.48f, strokePaint)
        canvas.drawLine(cx + unit * 0.08f, cy - unit * 0.72f, cx + unit * 0.08f, cy - unit * 0.48f, strokePaint)
      } else {
        // Minimal focus bolt
        boltPath.reset()
        boltPath.moveTo(cx + unit * 0.12f, cy - unit * 0.85f)
        boltPath.lineTo(cx - unit * 0.62f, cy + unit * 0.08f)
        boltPath.lineTo(cx - unit * 0.02f, cy + unit * 0.08f)
        boltPath.lineTo(cx - unit * 0.16f, cy + unit * 0.85f)
        boltPath.lineTo(cx + unit * 0.62f, cy - unit * 0.08f)
        boltPath.lineTo(cx + unit * 0.02f, cy - unit * 0.08f)
        boltPath.close()
        canvas.drawPath(boltPath, fillPaint)
      }
    }
  }
}
