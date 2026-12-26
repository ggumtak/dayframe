package com.ggumtak.dayframe.focuslive

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * The running workout in the status bar, in a slot of its own: its notification, saved state and alarm are never those
 * of the focus timer or a routine run. It has no buttons, and no pill over other apps: that pill is the focus timer's,
 * with buttons only the focus timer and a routine can answer.
 *
 * FocusLiveRenderer draws it like the others. Phones whose chip counts by itself need it drawn again only when the rest
 * ends. A Galaxy on Android 16 shows a short text instead, which is right to the minute from an alarm, also with the
 * process gone. A rest is too short for that, so this process rewrites the text each second:
 *
 * - only during a rest, in its last 10 minutes, with the screen on and Dayframe not in front;
 * - only while Android keeps the process awake. A process put aside is frozen seconds later, and would leave a wrong time
 *   standing. So it goes back to minutes as soon as it is put aside.
 *
 * WorkoutRestService keeps it awake for up to 3 minutes from the start of a rest or from leaving the app.
 */
internal object WorkoutLive {
  private const val REQ_TICK = 42110
  private const val REQ_SWIPED = 42111
  private const val KEY_AWAY = "sweptAway"

  private val main = Handler(Looper.getMainLooper())
  private var service: WorkoutRestService? = null
  private var screen: BroadcastReceiver? = null
  private var alarmAt = 0L

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-live-workout", Context.MODE_PRIVATE)

  private fun load(app: Context): Workout? {
    val prefs = prefs(app)
    if (!prefs.getBoolean(LiveState.KEY_SHOWN, false)) return null
    return Workout(
      session = prefs.getString("session", null).orEmpty(), title = prefs.getString("title", null).orEmpty(),
      startedAt = prefs.getLong("startedAt", 0L), restEnd = prefs.getLong("restEnd", 0L), until = prefs.getLong("until", 0L),
    )
  }

  @Synchronized
  fun show(context: Context, next: Workout) {
    val app = context.applicationContext
    val prefs = prefs(app)
    // Swiped away, it stays away for this workout, as Android asks of a Live Update.
    if (prefs.getString(KEY_AWAY, null) == next.session) return
    prefs.edit().putBoolean(LiveState.KEY_SHOWN, true).remove(KEY_AWAY).putString("session", next.session)
      .putString("title", next.title).putLong("startedAt", next.startedAt).putLong("restEnd", next.restEnd)
      .putLong("until", next.until).apply()
    draw(app)
    keepAwake(app)
  }

  @Synchronized
  fun dismiss(context: Context) {
    val app = context.applicationContext
    prefs(app).edit().putBoolean(LiveState.KEY_SHOWN, false).apply()
    takeDown(app)
  }

  /** The owner swiped the notification away. */
  @Synchronized
  fun sweptAway(context: Context) {
    val app = context.applicationContext
    val workout = load(app) ?: return
    prefs(app).edit().putString(KEY_AWAY, workout.session).apply()
    dismiss(app)
  }

  /** The alarm, or a new accent colour. */
  @Synchronized
  fun redraw(context: Context) {
    val app = context.applicationContext
    alarmAt = 0L
    if (load(app) != null) draw(app)
  }

  /** Dayframe came to the front or left it. */
  fun appMoved(context: Context) {
    if (!FocusLiveRenderer.chipNeedsText) return
    val app = context.applicationContext
    main.post { runCatching { appMovedNow(app) } }
  }

  @Synchronized
  private fun appMovedNow(app: Context) {
    if (load(app)?.rests(System.currentTimeMillis()) != true) return
    // Asked for again on the way out, the 3 minutes begin there. Refused, those of the start of the rest go on.
    if (!FocusOverlay.isAppVisible) keepAwake(app)
    draw(app)
  }

  private val tick = Runnable { runCatching { onTick() } }
  private var ticking: Context? = null

  @Synchronized
  private fun onTick() {
    val app = ticking ?: return
    if (load(app) != null) draw(app)
  }

  private fun draw(app: Context) {
    val now = System.currentTimeMillis()
    val workout = load(app)
    val face = workout?.let { workoutFace(it, now, FocusLiveRenderer.lastAccent(app)) }
    // Without the permission there is nothing to keep right. The next change asks again.
    if (workout == null || face == null || !NotificationManagerCompat.from(app).areNotificationsEnabled()) {
      takeDown(app)
      return
    }
    val byText = FocusLiveRenderer.chipNeedsText
    val worthIt = byText && workoutCountsSeconds(workout, now)
    val seconds = worthIt && canCount(app)
    FocusLiveRenderer.postWorkout(app, face, workoutChip(workout, now, seconds), sweptIntent(app))
    schedule(app, nextWorkoutDraw(workout, now, minutes = byText))
    followScreen(app, worthIt)
    if (!worthIt) release(remove = false)
    main.removeCallbacks(tick)
    ticking = if (seconds) app else null
    if (seconds) main.postDelayed(tick, nextRestSecond(workout, now))
  }

  private fun takeDown(app: Context) {
    main.removeCallbacks(tick)
    ticking = null
    followScreen(app, false)
    alarms(app)?.let { runCatching { it.cancel(tickIntent(app)) } }
    alarmAt = 0L
    // Android ignores a cancel for a notification its service still holds.
    release(remove = true)
    FocusLiveRenderer.cancelWorkout(app)
  }

  private fun canCount(app: Context) = !FocusOverlay.isAppVisible && staysAwake() &&
    (app.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isInteractive == true

  /** Not a process Android is about to freeze. In a receiver alone (the alarm), it is one a moment later. */
  private fun staysAwake(): Boolean {
    val mine = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(mine)
    return mine.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_PERCEPTIBLE
  }

  /** The seconds stop with the screen, on a text that stays right without them, and go on with it. */
  private fun followScreen(app: Context, wanted: Boolean) {
    if (wanted == (screen != null)) return
    screen?.let { runCatching { app.unregisterReceiver(it) } }
    screen = null
    if (!wanted) return
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent?) {
        runCatching { redraw(context) }
      }
    }
    val filter = IntentFilter(Intent.ACTION_SCREEN_ON).apply { addAction(Intent.ACTION_SCREEN_OFF) }
    runCatching { ContextCompat.registerReceiver(app, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED) }
      .onSuccess { screen = receiver }
  }

  private fun alarms(app: Context) = app.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

  private fun broadcast(app: Context, code: Int, action: String): PendingIntent = PendingIntent.getBroadcast(
    app, code, Intent(app, FocusLiveActionReceiver::class.java).setAction(action),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )
  private fun tickIntent(app: Context) = broadcast(app, REQ_TICK, FocusLiveActionReceiver.ACTION_WORKOUT_TICK)
  private fun sweptIntent(app: Context) = broadcast(app, REQ_SWIPED, FocusLiveActionReceiver.ACTION_WORKOUT_SWEPT)

  /** Also the way back to minutes for a process ended in the middle of a rest. */
  private fun schedule(app: Context, at: Long) {
    if (at == alarmAt) return
    val alarms = alarms(app) ?: return
    FocusLiveRenderer.setAlarm(alarms, at, tickIntent(app))
    alarmAt = at
  }

  private fun keepAwake(app: Context) {
    val workout = load(app) ?: return
    if (!FocusLiveRenderer.chipNeedsText || !workoutCountsSeconds(workout, System.currentTimeMillis())) return
    if (!NotificationManagerCompat.from(app).areNotificationsEnabled()) return
    // Not startForegroundService: that one ends the app if the rest is skipped before the service is there. Dayframe
    // is in front when a rest starts, so this is allowed; if not, the chip shows minutes.
    runCatching { app.startService(Intent(app, WorkoutRestService::class.java)) }
  }

  /** The service is there. The rest it was started for may be over by now. */
  @Synchronized
  fun hold(next: WorkoutRestService, startId: Int) {
    val app = next.applicationContext
    val now = System.currentTimeMillis()
    val workout = load(app)?.takeIf { workoutCountsSeconds(it, now) }
    val face = workout?.let { workoutFace(it, now, FocusLiveRenderer.lastAccent(app)) }
    val held = face != null && runCatching {
      val notification = FocusLiveRenderer.workoutNotification(app, face, workoutChip(workout, now, canCount(app)), sweptIntent(app))
      ServiceCompat.startForeground(next, FocusLiveRenderer.WORKOUT_NOTIFICATION_ID, notification,
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE else 0)
    }.isSuccess
    if (held) service = next
    else if (service == null) next.stopSelf(startId)
    // Awake for certain only now: the seconds may begin.
    if (held) draw(app)
  }

  /** Its 3 minutes are over. Seconds go on only if something else keeps the process awake. */
  @Synchronized
  fun timedOut(ended: WorkoutRestService) {
    if (service === ended) release(remove = false) else ended.stopSelf()
    redraw(ended)
  }

  @Synchronized
  fun gone(ended: WorkoutRestService) {
    if (service === ended) service = null
  }

  private fun release(remove: Boolean) {
    val held = service ?: return
    service = null
    runCatching {
      ServiceCompat.stopForeground(held, if (remove) ServiceCompat.STOP_FOREGROUND_REMOVE else ServiceCompat.STOP_FOREGROUND_DETACH)
    }
    held.stopSelf()
  }
}

/** Holds the notification of a rest, so that Android does not freeze the process counting it. See WorkoutLive. */
class WorkoutRestService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    runCatching { WorkoutLive.hold(this, startId) }.onFailure { stopSelf() }
    return START_NOT_STICKY
  }

  /** Not stopping here within seconds would be an "app not responding". */
  override fun onTimeout(startId: Int) {
    runCatching { WorkoutLive.timedOut(this) }
    stopSelf()
  }

  override fun onDestroy() {
    WorkoutLive.gone(this)
    super.onDestroy()
  }
}
