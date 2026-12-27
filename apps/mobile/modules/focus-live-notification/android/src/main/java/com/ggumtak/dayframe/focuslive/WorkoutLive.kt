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
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.os.Process
import android.os.SystemClock
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * The running workout in the status bar, in a slot of its own: its notification, saved state and alarm are never those
 * of the focus timer or a routine run. It has no pill over other apps: that pill is the focus timer's, with buttons only
 * the focus timer and a routine can answer.
 *
 * Its own buttons (WorkoutSteps) are answered here, whether or not the app runs: a press is saved, then shown. The alert
 * at the end of a rest (WorkoutAlert) is set here alone, by what is shown: one alarm, which follows each change of it. The
 * workout itself is only ever written by JavaScript, which is told at once or asks when it starts. What is shown is the
 * workout as the app sent it last, with the presses it does not hold yet. Both are on the disk before they are shown.
 * Where that fails, the workout is shown without buttons until it works, and its alert follows what the app sent.
 *
 * All of it happens on a thread of its own, one thing after the other: neither the screen nor a receiver waits for the
 * disk.
 *
 * FocusLiveRenderer draws it like the others. Phones whose chip counts by itself need it drawn again only when the rest
 * ends. A Galaxy on Android 16 shows a short text instead, which is right to the minute from an alarm, also with the
 * process gone. A rest is too short for that, so this process rewrites the text each second:
 *
 * - only during a rest, in its last 10 minutes, with the screen on and Dayframe not in front;
 * - only while Android keeps the process awake. A process put aside is frozen seconds later, and would leave a wrong time
 *   standing. So it goes back to minutes as soon as it is put aside.
 *
 * WorkoutRestService keeps it awake for up to 3 minutes from leaving the app in such a rest. Android allows that start
 * only for a moment after the app was in front, also for a set still being saved then (show). Refused, or once the screen
 * was off, the chip says minutes.
 *
 * Should no alarm come in time, the system takes an ended rest down by itself (workoutExpiry) and tells `left`.
 */
internal object WorkoutLive {
  private const val REQ_TICK = 42112
  private const val REQ_LEFT = 42113
  private const val KEY_AWAY = "sweptAway"
  /** When the system takes the posted notification away, and whether the service held it. */
  private const val KEY_EXPIRES = "expiresAt"
  private const val KEY_HELD = "held"
  private const val EXTRA_GOES = "goesAt"
  private const val REQ_PRESS = 42114
  private const val KEY_STEPS = "steps"
  private const val KEY_ALERT_TITLE = "alertTitle"
  private const val KEY_ALERT_BODY = "alertBody"
  /** The presses still needed, and how many there ever were. */
  private const val KEY_PRESSES = "presses"
  private const val KEY_PRESSED = "pressed"
  /** The end of the rest the alert is set for, until it rings. */
  private const val KEY_ALARM = "alarmFor"
  /** The end of the rest it rang for last. It does not ring again, whatever the clock says later. */
  private const val KEY_RUNG = "rungFor"

  private val queue by lazy { Handler(HandlerThread("workout-live").apply { start() }.looper) }
  /** Presses received and not saved yet, and those just answered: JavaScript asks for the rest at any time. */
  private val received = AtomicInteger()
  private val answering: MutableSet<Long> = ConcurrentHashMap.newKeySet()

  private inline fun later(crossinline done: () -> Unit = {}, crossinline work: () -> Unit) {
    queue.post { try { runCatching { work() } } finally { done() } }
  }
  /** Until all that was asked for before is done. False if that takes too long. */
  private fun await(ms: Long): Boolean {
    val done = CountDownLatch(1)
    queue.post { done.countDown() }
    return done.await(ms, TimeUnit.MILLISECONDS)
  }

  /** What the app sent last, where that could not be written. It has no buttons until it is. */
  private var unsaved: Workout? = null
  /**
   * There while the disk holds what the app sent last. Taking it away needs no room on a full disk: so a process that
   * starts later knows as well that what it reads is older, and shows no buttons for it.
   */
  private fun upToDate(app: Context) = File(app.noBackupFilesDir, "focus-live-workout-saved")
  /** Counts what the app sent, so that nothing older is tried again. */
  private var newest = 0

  private var service: WorkoutRestService? = null
  private var screen: BroadcastReceiver? = null
  private var alarmAt = 0L
  /** The rest whose alert this process has set. An alarm from before may be gone with a force stop. */
  private var alertAt = 0L
  /** When it was drawn last (since boot), 0 when it is not there. */
  private var drawnAt = 0L
  /** The buttons standing, and since when (since boot). */
  private var buttons: List<WorkoutButton> = emptyList()
  private var buttonsAt = 0L
  /** When Dayframe was left (since boot), 0 while it is in front. */
  @Volatile private var leftAt = 0L

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-live-workout", Context.MODE_PRIVATE)

  private fun load(app: Context): Workout? = (unsaved ?: saved(app))?.with(readPresses(prefs(app).text(KEY_PRESSES)))
    ?.let { if (unsaved == null && upToDate(app).exists()) it else it.copy(steps = null) }

  /** The same, unless its notification was swiped away. Then only the alerts of its rests go on. */
  private fun shown(app: Context): Workout? = load(app)?.takeIf { it.session != prefs(app).text(KEY_AWAY) }

  /** As the app sent it. */
  private fun saved(app: Context): Workout? {
    val prefs = prefs(app)
    if (!prefs.flag(LiveState.KEY_SHOWN)) return null
    return Workout(
      session = prefs.text("session").orEmpty(), title = prefs.text("title").orEmpty(),
      startedAt = prefs.number("startedAt"), restStart = prefs.number("restStart"),
      restEnd = prefs.number("restEnd"), until = prefs.number("until"), steps = parseSteps(prefs.text(KEY_STEPS)),
    )
  }

  /** False when the phone does not allow it: the app asks again once it is back in front. */
  fun show(context: Context, sent: Workout, steps: String, alertTitle: String, alertBody: String): Boolean {
    val app = context.applicationContext
    later { newest++; showNow(app, sent, steps, alertTitle, alertBody) }
    return FocusLiveRenderer.canShow(app)
  }

  private fun showNow(app: Context, told: Workout, steps: String, alertTitle: String, alertBody: String, tries: Int = 0) {
    val prefs = prefs(app)
    val before = load(app)
    val same = before?.session == told.session
    val presses = readPresses(prefs.text(KEY_PRESSES))
    // An app from before the buttons sends no alert either, and never answers a press: it knows best.
    val sent = if (alertTitle.isEmpty()) told else told.over(before, presses)
    // Swiped away, it stays away for this workout, as Android asks of a Live Update.
    val away = prefs.text(KEY_AWAY) == sent.session
    val written = prefs.write {
      putBoolean(LiveState.KEY_SHOWN, true).putString("session", sent.session)
        .putString("title", sent.title).putLong("startedAt", sent.startedAt).putLong("restStart", sent.restStart)
        .putLong("restEnd", sent.restEnd).putLong("until", sent.until)
        .putString(KEY_STEPS, steps).putString(KEY_ALERT_TITLE, alertTitle).putString(KEY_ALERT_BODY, alertBody)
        .putString(KEY_PRESSES, writePresses(unsettled(presses, sent)))
      if (!away) remove(KEY_AWAY)
    }
    unsaved = if (written) null else sent
    runCatching { upToDate(app).run { if (written) createNewFile() else delete() } }
    if (!written) {
      followRest(app)
      if (drawnAt > 0L || FocusLiveRenderer.workoutPosted(app)) draw(app)
      val mine = newest
      retryWait(tries)?.let {
        queue.postDelayed({ if (mine == newest) runCatching { showNow(app, told, steps, alertTitle, alertBody, tries + 1) } }, it)
      }
      return
    }
    followRest(app)
    val next = load(app) ?: return
    // Another set was done, or the rest ended in the app: an alert of the rest before is over, also without a new one.
    if (next.restStart != before?.restStart) WorkoutAlert.clear(app)
    if (away) return
    // A weight typed for a later set, or a press come back from the app: what stands is right.
    if (same && next != before && drawnAt > 0L && looksLike(before!!, next) && FocusLiveRenderer.workoutPosted(app)) return
    // Home right after checking a set: the rest is saved a moment after the app was left.
    if (justLeft(leftAt, SystemClock.elapsedRealtime())) startCounting(app, next)
    val wait = if (same) burstWait(drawnAt, SystemClock.elapsedRealtime()) else 0L
    if (wait > 0L && FocusLiveRenderer.canShow(app)) {
      schedule(app, burstAlarm(next, System.currentTimeMillis(), wait, minutes = FocusLiveRenderer.chipNeedsText))
      again(app, wait)
    } else draw(app)
  }

  /** Whether nothing seen of it changed, nor when it goes. */
  private fun looksLike(one: Workout, other: Workout): Boolean {
    val now = System.currentTimeMillis()
    return one.copy(steps = null) == other.copy(steps = null) && workoutLine(one, now) == workoutLine(other, now) &&
      workoutButtons(one, now) == workoutButtons(other, now)
  }

  /** Sets, moves or takes back the one alert, by the workout as it stands. */
  private fun followRest(app: Context) {
    val prefs = prefs(app)
    val set = prefs.number(KEY_ALARM)
    // A rest that outlasts its workout calls for nothing: that one is forgotten by then.
    val workout = if (prefs.text(KEY_ALERT_TITLE).isNullOrEmpty()) null else load(app)?.takeIf { it.restEnd <= it.until }
    val next = restAlarm(set, workout?.restEnd ?: 0L, System.currentTimeMillis(), prefs.number(KEY_RUNG))
    if (next == set && next == alertAt) return
    // Written first: an alarm nothing is known of does not ring. One known of and not set is set with the next change.
    if (next != set) prefs.edit().putLong(KEY_ALARM, next).commit()
    alertAt = if (runCatching { WorkoutAlert.set(app, next) }.isSuccess) next else -1L
    if (next != set && next > 0L) WorkoutAlert.clear(app)
  }

  /** The alarm: it rings once, and only for the rest that is on. */
  fun restEnded(context: Context, done: () -> Unit) {
    val app = context.applicationContext
    later(done) { ringNow(app) }
  }

  private fun ringNow(app: Context) {
    val prefs = prefs(app)
    val end = prefs.number(KEY_ALARM)
    // Of a rest before this one, on its way as that one was changed.
    if (end == 0L || end > System.currentTimeMillis()) return
    val rings = load(app)?.restEnd == end && !tooLate(end, System.currentTimeMillis())
    prefs.edit().putLong(KEY_ALARM, 0L).putLong(KEY_RUNG, end).commit()
    alertAt = 0L
    if (rings) WorkoutAlert.ring(app, prefs.text(KEY_ALERT_TITLE).orEmpty(), prefs.text(KEY_ALERT_BODY).orEmpty())
  }

  /** The phone or the app is new, and its alarm gone. A rest that ended just now rings at once, one from before not any more. */
  fun restarted(context: Context, done: () -> Unit) {
    val app = context.applicationContext
    later(done) {
      ringNow(app)
      followRest(app)
    }
  }

  /**
   * The workout is over, or its account is being left: with it goes the alert of its rest. The presses stay until the
   * app has answered them, they may be all that is left of a set. Written before going on: the process may end after it.
   */
  fun dismiss(context: Context) {
    val app = context.applicationContext
    later {
      newest++
      unsaved = null
      // First: it must not ring even where nothing can be written.
      runCatching { WorkoutAlert.set(app, 0L) }
      alertAt = 0L
      WorkoutAlert.clear(app)
      val prefs = prefs(app)
      if (prefs.all[LiveState.KEY_SHOWN].let { it != null && it != false }) prefs.edit().putBoolean(LiveState.KEY_SHOWN, false)
        .remove("title").remove("restEnd").remove(KEY_STEPS).remove(KEY_ALERT_TITLE).remove(KEY_ALERT_BODY).remove(KEY_ALARM).commit()
      takeDown(app)
    }
    await(2_000L)
  }

  /** A button. One that is no longer the one standing does nothing: its set or rest is over, or it is another one now. */
  fun press(context: Context, kind: PressKind, intent: Intent, done: () -> Unit) {
    val app = context.applicationContext
    val at = System.currentTimeMillis()
    val since = SystemClock.elapsedRealtime()
    received.incrementAndGet()
    later({ received.decrementAndGet(); done() }) { intent.data?.let { pressNow(app, kind, it, at, since) } }
  }

  private fun pressNow(app: Context, kind: PressKind, which: Uri, now: Long, since: Long) {
    val workout = shown(app)?.takeIf { it.session == which.schemeSpecificPart } ?: return
    if (now >= workout.until || !stands(buttonsAt, since)) return
    val button = namedButton(kind, which.fragment.orEmpty())
    if (button !in workoutButtons(workout, now)) {
      draw(app)
      return
    }
    val prefs = prefs(app)
    val presses = readPresses(prefs.text(KEY_PRESSES))
    val press = Press(nextPress(prefs.number(KEY_PRESSED), presses, workout, now), kind, workout.session, button.key, button.print, now)
    // On the disk before anything is shown for it: the process may end right after. If it cannot be, it was no press.
    if (!prefs.write {
        putLong(KEY_PRESSED, press.n).putString(KEY_PRESSES, writePresses(presses + press))
      }) return
    followRest(app)
    WorkoutAlert.clear(app)
    startCounting(app, workout.with(press))
    draw(app)
    FocusLiveNotificationModule.dispatchPress()
  }

  /**
   * What the app has not answered yet. Fails while one is still being saved: without it the list would not be whole. The
   * screen waits for this, and asks twice: not for long.
   */
  fun presses(context: Context): List<Press> {
    // Counted again after the wait: one may have been counted before it, and come into the queue behind it.
    if (received.get() > 0) check(await(500L) && received.get() == 0) { "Presses are still being saved" }
    return readPresses(prefs(context.applicationContext).text(KEY_PRESSES)).filter { !it.answered && it.n !in answering }
  }

  /** The app has these in the workout, or their workout is over. */
  fun answered(context: Context, ns: Set<Long>) {
    val app = context.applicationContext
    answering += ns
    later({ answering -= ns }) {
      val presses = readPresses(prefs(app).text(KEY_PRESSES)).map { if (it.n in ns) it.copy(answered = true) else it }
      prefs(app).edit().putString(KEY_PRESSES, writePresses(unsettled(presses, saved(app)))).apply()
    }
  }

  /** The notification went: swiped away by the owner, turned off in the settings, or its time ran out. */
  fun left(context: Context, intent: Intent, done: () -> Unit) {
    val app = context.applicationContext
    val heard = SystemClock.elapsedRealtime()
    later(done) { leftNow(app, intent, heard) }
  }

  private fun leftNow(app: Context, intent: Intent, heard: Long) {
    val which = intent.data ?: return
    val workout = shown(app) ?: return
    // One of a workout before this one says nothing about this one.
    if (which.schemeSpecificPart != workout.session) return
    if (!FocusLiveRenderer.canShow(app)) {
      // Turned off, not swiped away: once allowed again, the app shows it.
      takeDown(app)
      return
    }
    val went = wentAt(heard, Process.getStartElapsedRealtime(), drawn = drawnAt > 0L)
    if (went >= intent.getLongExtra(EXTRA_GOES, Long.MAX_VALUE)) {
      // The rest is over and its alarm late. The workout goes on.
      if (!FocusLiveRenderer.workoutPosted(app)) draw(app)
      return
    }
    prefs(app).edit().putString(KEY_AWAY, workout.session).apply()
    takeDown(app)
  }

  /** A new accent colour: nothing that is not there comes back for it. */
  fun recolor(app: Context) = later { if (shown(app) != null && FocusLiveRenderer.workoutPosted(app)) draw(app) }

  /** The alarm or the screen. */
  fun redraw(context: Context, done: () -> Unit = {}) {
    val app = context.applicationContext
    later(done) { redrawNow(app) }
  }

  private fun redrawNow(app: Context) {
    alarmAt = 0L
    // The process may have ended between a press and the alert of its rest.
    followRest(app)
    if (shown(app) == null) return
    val prefs = prefs(app)
    // Taken down by the owner without a word (Active apps > Stop), it comes back only with the app.
    if (!FocusLiveRenderer.workoutPosted(app) &&
      !mayReturn(prefs.number(KEY_EXPIRES), prefs.flag(KEY_HELD), System.currentTimeMillis())) {
      // Its group may have been left behind.
      FocusLiveRenderer.cancelWorkout(app)
      return
    }
    draw(app)
  }

  /** Dayframe came to the front or left it. */
  fun appMoved(context: Context) {
    // Elsewhere only a drawing still waiting is hurried up: the app may be put aside before its turn.
    if (!FocusLiveRenderer.chipNeedsText && drawing == null) return
    val app = context.applicationContext
    leftAt = if (FocusOverlay.isAppVisible) 0L else SystemClock.elapsedRealtime()
    later { appMovedNow(app) }
  }

  private fun appMovedNow(app: Context) {
    val workout = shown(app) ?: return
    // After a sign-out that could not be written, the workout of that account would still be here: nothing comes back.
    if (drawing == null && (!workout.rests(System.currentTimeMillis()) || !FocusLiveRenderer.workoutPosted(app))) return
    startCounting(app, workout)
    draw(app)
  }

  private fun startCounting(app: Context, workout: Workout) {
    if (service != null || !counts(app, workout) || !FocusLiveRenderer.canShow(app)) return
    // Not startForegroundService: that one ends the app if the rest is skipped before the service is there.
    runCatching { app.startService(Intent(app, WorkoutRestService::class.java)) }
  }

  /** Set while the next drawing comes from this process, not from the alarm. */
  @Volatile private var drawing: Context? = null
  private val tick = Runnable { runCatching { onTick() } }

  private fun onTick() {
    val app = drawing ?: return
    if (shown(app) != null) draw(app)
  }

  private fun again(app: Context, wait: Long) {
    queue.removeCallbacks(tick)
    drawing = app
    queue.postDelayed(tick, wait)
  }

  /** Whether the seconds are worth counting now: a rest about to end, the screen on and Dayframe not in front. */
  private fun counts(app: Context, workout: Workout) = FocusLiveRenderer.chipNeedsText &&
    workoutCountsSeconds(workout, System.currentTimeMillis()) && !FocusOverlay.isAppVisible &&
    (app.getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isInteractive == true

  /** False when nothing may be shown. Then nothing is kept right either: no alarm, no service, no updates. */
  private fun draw(app: Context): Boolean {
    val now = System.currentTimeMillis()
    val workout = shown(app)
    val face = workout?.let { workoutFace(it, now, FocusLiveRenderer.lastAccent(app)) }
    val allowed = FocusLiveRenderer.canShow(app)
    if (workout == null || face == null || !allowed) {
      takeDown(app)
      return allowed
    }
    val counting = counts(app, workout)
    // Before the notification is posted, so that the one left standing is no longer a service's and can run out.
    if (!counting) release(remove = false)
    val seconds = counting && staysAwake()
    val leaving = leaving(app, workout, now)
    FocusLiveRenderer.postWorkout(app, face, workoutChip(workout, now, seconds), leaving)
    drawnAt = SystemClock.elapsedRealtime()
    val standing = workoutButtons(workout, now)
    if (standing != buttons) buttonsAt = drawnAt
    buttons = standing
    remember(app, leaving.at)
    val next = nextWorkoutDraw(workout, now, minutes = FocusLiveRenderer.chipNeedsText)
    schedule(app, next)
    followScreen(app, FocusLiveRenderer.chipNeedsText && workoutCountsSeconds(workout, now) && !FocusOverlay.isAppVisible)
    queue.removeCallbacks(tick)
    drawing = null
    if (seconds) again(app, nextRestSecond(workout, now)) else if (isNear(next, now)) again(app, next - now)
    return true
  }

  private fun takeDown(app: Context) {
    queue.removeCallbacks(tick)
    drawing = null
    drawnAt = 0L
    buttons = emptyList()
    buttonsAt = 0L
    followScreen(app, false)
    alarms(app)?.let { runCatching { it.cancel(tickIntent(app)) } }
    alarmAt = 0L
    // Android ignores a cancel for a notification its service still holds.
    release(remove = true)
    FocusLiveRenderer.cancelWorkout(app)
  }

  private fun remember(app: Context, expiresAt: Long) {
    val prefs = prefs(app)
    val held = service != null
    if (prefs.number(KEY_EXPIRES) == expiresAt && prefs.flag(KEY_HELD) == held) return
    prefs.edit().putLong(KEY_EXPIRES, expiresAt).putBoolean(KEY_HELD, held).apply()
  }

  /** Not a process Android is about to freeze. In a receiver alone (the alarm), it is one a moment later. */
  private fun staysAwake(): Boolean {
    val mine = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(mine)
    return mine.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_PERCEPTIBLE
  }

  /** The seconds stop with the screen, on a text that stays right without them. */
  private fun followScreen(app: Context, wanted: Boolean) {
    if (wanted == (screen != null)) return
    screen?.let { runCatching { app.unregisterReceiver(it) } }
    screen = null
    if (!wanted) return
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent?) {
        redraw(context)
      }
    }
    val filter = IntentFilter(Intent.ACTION_SCREEN_ON).apply { addAction(Intent.ACTION_SCREEN_OFF) }
    runCatching { ContextCompat.registerReceiver(app, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED) }
      .onSuccess { screen = receiver }
  }

  private fun alarms(app: Context) = app.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

  private fun broadcast(app: Context, code: Int, intent: Intent): PendingIntent = PendingIntent.getBroadcast(
    app, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )
  private fun receiver(app: Context, action: String) = Intent(app, FocusLiveActionReceiver::class.java).setAction(action)
  private fun tickIntent(app: Context) = broadcast(app, REQ_TICK, receiver(app, FocusLiveActionReceiver.ACTION_WORKOUT_TICK))

  /**
   * The workout and the expiry are its data, so what an older notification sends keeps saying what that one was. The
   * moment it goes is told by the clock Android removes it by, which nobody sets: before it, it was swiped away.
   */
  private fun leaving(app: Context, workout: Workout, now: Long): FocusLiveRenderer.Leaving {
    val at = workoutExpiry(workout, now)
    val buttons = workoutButtons(workout, now).map { (if (it.kind == PressKind.DONE) "완료하기" else "건너뛰기") to pressIntent(app, workout, it) }
    return FocusLiveRenderer.Leaving(at, workout.until, buttons, broadcast(app, REQ_LEFT, receiver(app, FocusLiveActionReceiver.ACTION_WORKOUT_LEFT)
      .setData(Uri.fromParts("workout", workout.session, at.toString()))
      .putExtra(EXTRA_GOES, SystemClock.elapsedRealtime() + (at - System.currentTimeMillis()).coerceAtLeast(0L))))
  }

  /** The set or rest is its data, so a press on an older notification says which one that was for. */
  private fun pressIntent(app: Context, workout: Workout, button: WorkoutButton) = broadcast(app, REQ_PRESS,
    receiver(app, FocusLiveActionReceiver.ACTION_WORKOUT_PRESS + button.kind.word)
      .setData(Uri.fromParts("workout", workout.session, button.name)).addFlags(Intent.FLAG_RECEIVER_FOREGROUND))

  /** Also the way back to minutes for a process ended in the middle of a rest. */
  private fun schedule(app: Context, at: Long) {
    if (at == alarmAt) return
    val alarms = alarms(app) ?: return
    FocusLiveRenderer.setAlarm(alarms, at, tickIntent(app))
    alarmAt = at
  }

  /** The service is there. The rest may be over by now, the app back or the screen off. */
  fun hold(next: WorkoutRestService) = queue.post { runCatching { holdNow(next) }.onFailure { next.stopSelf() } }

  private fun holdNow(next: WorkoutRestService) {
    val app = next.applicationContext
    val now = System.currentTimeMillis()
    val workout = shown(app)?.takeIf { counts(app, it) && FocusLiveRenderer.canShow(app) }
    val face = workout?.let { workoutFace(it, now, FocusLiveRenderer.lastAccent(app)) }
    val held = face != null && runCatching {
      val notification = FocusLiveRenderer.workoutNotification(app, face, workoutChip(workout, now, seconds = true), leaving(app, workout, now))
      ServiceCompat.startForeground(next, FocusLiveRenderer.WORKOUT_NOTIFICATION_ID, notification,
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE else 0)
    }.isSuccess
    if (!held) {
      // Refused: the minutes already standing stay.
      if (service === next) release(remove = false) else next.stopSelf()
      return
    }
    service = next
    // Awake for certain only now: the seconds may begin.
    draw(app)
  }

  /** Its 3 minutes are over. Seconds go on only if something else keeps the process awake. */
  fun timedOut(ended: WorkoutRestService) = later {
    if (service === ended) release(remove = false)
    val app = ended.applicationContext
    if (shown(app) != null) draw(app)
  }

  fun gone(ended: WorkoutRestService) = later {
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
    WorkoutLive.hold(this)
    return START_NOT_STICKY
  }

  /** Not stopping here within seconds would be an "app not responding": it waits for nothing. The notification stays. */
  override fun onTimeout(startId: Int) {
    runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH) }
    stopSelf()
    WorkoutLive.timedOut(this)
  }

  override fun onDestroy() {
    WorkoutLive.gone(this)
    super.onDestroy()
  }
}
