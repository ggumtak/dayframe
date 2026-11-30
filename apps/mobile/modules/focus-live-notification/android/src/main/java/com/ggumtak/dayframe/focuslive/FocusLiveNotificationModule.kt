package com.ggumtak.dayframe.focuslive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.lang.ref.WeakReference

class FocusLivePayload : Record {
  @Field var phase: String = "focus"
  @Field var isCountdown: Boolean = true
  @Field var targetEpochMs: Double = 0.0
  @Field var pausedText: String = "00:00"
  @Field var title: String = ""
  @Field var badgeText: String = "뽀모도로"
  @Field var subtitle: String = ""
  @Field var progress: Int = 0
  @Field var progressMax: Int = 1000
  @Field var canExtend: Boolean = false
  @Field var accentColor: String = "#6133B4"
}

/**
 * Displays a Clock-app-style live ticking Chronometer notification in the Android status bar and notification shade,
 * styled to harmonize with Dayframe's Habitica Royal Purple & Gold theme.
 */
class FocusLiveNotificationModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  @Volatile
  private var observing = false

  override fun definition() = ModuleDefinition {
    Name("DayframeFocusLiveNotification")

    Events(EVENT_ACTION)

    OnCreate {
      activeInstance = WeakReference(this@FocusLiveNotificationModule)
    }

    OnStartObserving(EVENT_ACTION) {
      observing = true
      activeInstance = WeakReference(this@FocusLiveNotificationModule)
    }

    OnStopObserving(EVENT_ACTION) {
      observing = false
    }

    OnDestroy {
      observing = false
      if (activeInstance?.get() === this@FocusLiveNotificationModule) {
        activeInstance = null
      }
    }

    Function("isAvailable") {
      true
    }

    Function("show") { payload: FocusLivePayload ->
      runCatching { showNotification(payload) }
    }

    Function("dismiss") {
      runCatching { dismissNotification() }
    }
  }

  private fun emitAction(action: String): Boolean {
    if (!observing) return false
    return runCatching {
      sendEvent(EVENT_ACTION, mapOf("action" to action))
      true
    }.getOrDefault(false)
  }

  private fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    // IMPORTANCE_DEFAULT keeps the status-bar icon & live chip visible while staying completely silent.
    val channel = NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_DEFAULT).apply {
      description = "집중·뽀모도로 실행 중 상태바와 알림창에 실시간 타이머를 표시합니다."
      setSound(null, null)
      enableVibration(false)
      enableLights(false)
      setShowBadge(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    manager.createNotificationChannel(channel)
  }

  private fun showNotification(payload: FocusLivePayload) {
    val ctx = context
    if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) return
    ensureChannel(ctx)

    val isPaused = payload.phase == "paused"
    val isBreak = payload.phase == "break"
    val targetEpochMs = payload.targetEpochMs.toLong()
    val accentInt = runCatching { Color.parseColor(payload.accentColor) }.getOrDefault(DEFAULT_ACCENT_COLOR)

    val openIntent = Intent(Intent.ACTION_VIEW, Uri.parse("dayframe:///focus")).apply {
      setPackage(ctx.packageName)
      addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val contentPendingIntent = PendingIntent.getActivity(
      ctx,
      REQ_OPEN_FOCUS,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val builder = NotificationCompat.Builder(ctx, CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon(ctx))
      .setColor(accentInt)
      .setContentTitle(payload.title)
      .setContentText(if (isPaused) "${payload.pausedText} · ${payload.subtitle}" else payload.subtitle)
      .setSubText(payload.badgeText)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setAutoCancel(false)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(CATEGORY_STOPWATCH)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setContentIntent(contentPendingIntent)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
      // Custom RemoteViews disqualify a notification from the system's live status chip.
      builder.setRequestPromotedOngoing(true)
      // A running timer gets its chip text from the system chronometer, even with JS suspended.
      if (isPaused) builder.setShortCriticalText(payload.pausedText)
    } else {
      applyLegacyLayout(ctx, builder, payload)
    }

    if (!isPaused) {
      builder
        .setUsesChronometer(true)
        .setChronometerCountDown(payload.isCountdown)
        .setWhen(targetEpochMs)
        .setShowWhen(true)
    } else {
      builder
        .setUsesChronometer(false)
        .setShowWhen(false)
    }

    // Native notification shade action buttons.
    if (isBreak) {
      builder.addAction(0, "휴식 끝내기", actionPendingIntent(ctx, "endRest", REQ_ACTION_END_REST))
    } else if (isPaused) {
      builder.addAction(0, "계속", actionPendingIntent(ctx, "resume", REQ_ACTION_TOGGLE))
      builder.addAction(0, "종료", actionPendingIntent(ctx, "stop", REQ_ACTION_STOP))
    } else {
      builder.addAction(0, "일시정지", actionPendingIntent(ctx, "pause", REQ_ACTION_TOGGLE))
      if (payload.canExtend) {
        builder.addAction(0, "+5분", actionPendingIntent(ctx, "extend5", REQ_ACTION_EXTEND))
      }
      builder.addAction(0, "종료", actionPendingIntent(ctx, "stop", REQ_ACTION_STOP))
    }

    val notification = builder.build()
    notification.flags = notification.flags or Notification.FLAG_ONGOING_EVENT or Notification.FLAG_NO_CLEAR
    NotificationManagerCompat.from(ctx).notify(NOTIFICATION_ID, notification)
  }

  private fun applyLegacyLayout(
    ctx: Context,
    builder: NotificationCompat.Builder,
    payload: FocusLivePayload,
  ) {
    val isPaused = payload.phase == "paused"
    val isBreak = payload.phase == "break"
    val targetEpochMs = payload.targetEpochMs.toLong()
    val nowEpochMs = System.currentTimeMillis()
    val baseElapsedMs = if (payload.isCountdown) {
      val remainingMs = (targetEpochMs - nowEpochMs).coerceAtLeast(0L)
      SystemClock.elapsedRealtime() + remainingMs
    } else {
      val elapsedMs = (nowEpochMs - targetEpochMs).coerceAtLeast(0L)
      SystemClock.elapsedRealtime() - elapsedMs
    }

    val badgeDrawable = when (payload.phase) {
      "break" -> R.drawable.bg_focus_live_badge_break
      "paused" -> R.drawable.bg_focus_live_badge_paused
      else -> R.drawable.bg_focus_live_badge_focus
    }
    val timerColor = ContextCompat.getColor(
      ctx,
      when (payload.phase) {
        "break" -> R.color.dayframe_focus_timer_break
        "paused" -> R.color.dayframe_focus_timer_paused
        else -> R.color.dayframe_focus_timer
      },
    )

    val collapsed = RemoteViews(ctx.packageName, R.layout.notification_focus_live_collapsed)
    val expanded = RemoteViews(ctx.packageName, R.layout.notification_focus_live_expanded)

    bindCommonViews(collapsed, payload, badgeDrawable, timerColor, baseElapsedMs, isPaused)
    bindCommonViews(expanded, payload, badgeDrawable, timerColor, baseElapsedMs, isPaused)

    expanded.setTextViewText(R.id.focus_subtitle, payload.subtitle)
    val maxProgress = payload.progressMax.coerceAtLeast(1)
    val clampedProgress = payload.progress.coerceIn(0, maxProgress)
    if (isBreak) {
      expanded.setViewVisibility(R.id.focus_progress_focus, View.GONE)
      expanded.setViewVisibility(R.id.focus_progress_break, View.VISIBLE)
      expanded.setProgressBar(R.id.focus_progress_break, maxProgress, clampedProgress, false)
    } else {
      expanded.setViewVisibility(R.id.focus_progress_break, View.GONE)
      expanded.setViewVisibility(R.id.focus_progress_focus, View.VISIBLE)
      expanded.setProgressBar(R.id.focus_progress_focus, maxProgress, clampedProgress, false)
    }

    builder.setStyle(NotificationCompat.DecoratedCustomViewStyle())
      .setCustomContentView(collapsed)
      .setCustomBigContentView(expanded)
  }

  private fun bindCommonViews(
    views: RemoteViews,
    payload: FocusLivePayload,
    badgeDrawable: Int,
    timerColor: Int,
    baseElapsedMs: Long,
    isPaused: Boolean,
  ) {
    views.setTextViewText(R.id.focus_badge, payload.badgeText)
    views.setInt(R.id.focus_badge, "setBackgroundResource", badgeDrawable)
    views.setTextViewText(R.id.focus_title, payload.title)
    if (isPaused) {
      views.setViewVisibility(R.id.focus_chronometer, View.GONE)
      views.setViewVisibility(R.id.focus_paused_time, View.VISIBLE)
      views.setTextViewText(R.id.focus_paused_time, payload.pausedText)
      views.setTextColor(R.id.focus_paused_time, timerColor)
    } else {
      views.setViewVisibility(R.id.focus_paused_time, View.GONE)
      views.setViewVisibility(R.id.focus_chronometer, View.VISIBLE)
      views.setTextColor(R.id.focus_chronometer, timerColor)
      views.setChronometer(R.id.focus_chronometer, baseElapsedMs, null, true)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        views.setChronometerCountDown(R.id.focus_chronometer, payload.isCountdown)
      }
    }
  }

  private fun actionPendingIntent(ctx: Context, action: String, requestCode: Int): PendingIntent {
    val intent = Intent(ctx, FocusLiveActionReceiver::class.java).apply {
      putExtra(FocusLiveActionReceiver.EXTRA_ACTION, action)
    }
    return PendingIntent.getBroadcast(
      ctx,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun dismissNotification() {
    NotificationManagerCompat.from(context).cancel(NOTIFICATION_ID)
  }

  private fun resolveSmallIcon(ctx: Context): Int {
    val resId = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (resId != 0) resId else ctx.applicationInfo.icon
  }

  companion object {
    private const val EVENT_ACTION = "onFocusLiveAction"
    private const val CHANNEL_ID = "focus-live-timer"
    private const val CHANNEL_NAME = "실시간 집중 타이머"
    private const val CATEGORY_STOPWATCH = "stopwatch"
    private const val NOTIFICATION_ID = 42077
    private const val DEFAULT_ACCENT_COLOR = 0xFF6133B4.toInt()
    private const val REQ_OPEN_FOCUS = 42100
    private const val REQ_ACTION_TOGGLE = 42101
    private const val REQ_ACTION_EXTEND = 42102
    private const val REQ_ACTION_STOP = 42103
    private const val REQ_ACTION_END_REST = 42104

    @Volatile
    private var activeInstance: WeakReference<FocusLiveNotificationModule>? = null

    fun dispatchAction(action: String): Boolean {
      return activeInstance?.get()?.emitAction(action) ?: false
    }
  }
}
