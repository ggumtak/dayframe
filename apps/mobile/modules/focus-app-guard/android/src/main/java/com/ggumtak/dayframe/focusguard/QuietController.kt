package com.ggumtak.dayframe.focusguard

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.ggumtak.dayframe.focusdnd.DayframeZenRule
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Other apps' notifications while focusing (a focus stretch of any mode, or the whole session with 휴식 · 일시정지
 * 중에도 숨기기) or during a routine run — one owner for both, so neither can end the other's quiet. The setting
 * 집중 · 루틴 중 알림 (`QuietMode`) picks how:
 *
 * - HIDE: a notification of an app that is not allowed is taken out of the list the moment it arrives (never
 *   snoozed: Android brings a snoozed one back as a new alert) and put back silently, as Dayframe's, when the quiet
 *   stretch ends (`HiddenNotices`). Android plays its sound and shows its pop-up as it posts it, in parallel with this
 *   listener, so an instant of either can still slip through.
 * - DND: Do Not Disturb while any stretch is on, if it was off; ended when none is (a Do Not Disturb the owner had
 *   on is theirs and left alone). Android has no way for an app to let chosen apps through it.
 * - OFF: nothing.
 *
 * A focus stretch is given as a deadline (capped), a run as its armed deadline, so a JavaScript side that was killed
 * can never leave the phone quiet; an alarm at the end sets things right while the app sleeps.
 */
internal object QuietController {
  private const val REQ_DISARM = 42301
  private const val ALLOWED_TTL_MS = 10 * 60_000L

  private const val KEY_MODE = "mode"
  private const val KEY_FOCUS_UNTIL = "focusUntil"
  private const val KEY_DAY_QUIET_UNTIL = "dayQuietUntil"
  private const val KEY_SINCE = "since"
  private const val KEY_DND = "dnd"
  /** Keys of the notifications in the list when the quiet stretch began (keys only, no content). */
  private const val KEY_PREEXISTING = "preexisting"
  /** The owner's Do Not Disturb policy, saved while Dayframe's quiet policy is in place. */
  private const val KEY_SAVED_POLICY = "savedPolicy"
  private const val KEY_SPAN_PAUSES = "spanPauses"
  private const val KEY_RELEASE_BLOCKED = "releaseBlocked"
  private const val MIRROR_CLEAR_DELAY_MS = 2_000L
  /** A message and its group's heading arrive within this of each other. */
  private const val GROUP_SETTLE_MS = 2_000L
  /** Clearing the whole list arrives one by one: what waits for room follows once, after the last. */
  private const val ROOM_SETTLE_MS = 3_000L
  /** A broadcast may take 10 seconds. */
  private const val BROADCAST_MS = 8_000L
  private val roomToken = Any()
  private val main = android.os.Handler(android.os.Looper.getMainLooper())
  /** Where an earlier build kept the titles of what it put away; never written any more, removed on sight. */
  private const val KEY_LEGACY_HIDDEN = "hidden"

  private val putAway = PutAwayQueue(HiddenNotices.worker)

  @Volatile private var systemAllowed: Set<String> = emptySet()
  @Volatile private var systemAllowedAt = 0L

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("quiet", Context.MODE_PRIVATE)

  fun mode(context: Context): QuietMode = QuietMode.of(prefs(context).getString(KEY_MODE, null))

  fun setMode(context: Context, id: String) {
    val next = QuietMode.of(id)
    if (next == mode(context) && prefs(context).contains(KEY_MODE)) return
    prefs(context).edit().putString(KEY_MODE, next.id).apply()
    log(context, System.currentTimeMillis(), "QUIET_MODE ${next.id}")
    sync(context)
  }

  /** The focus stretch in progress ends at `until` (0: none). Capped, should the app never say it ended. */
  fun setFocusUntil(context: Context, until: Long) {
    val now = System.currentTimeMillis()
    val capped = if (until <= now) 0L else minOf(until, now + GuardRules.FOCUS_QUIET_MAX_MS)
    if (capped == focusUntil(context)) return
    prefs(context).edit().putLong(KEY_FOCUS_UNTIL, capped).apply()
    log(context, now, if (capped > 0L) "FOCUS_QUIET until ${clock(capped)}" else "FOCUS_QUIET none")
    sync(context)
  }

  fun focusUntil(context: Context): Long = prefs(context).getLong(KEY_FOCUS_UNTIL, 0L)

  /** Today's routines remain open until `until` (0: off, done, or long break). Capped at `DAY_LOCK_MAX_MS`. */
  fun setDayQuietUntil(context: Context, until: Long) {
    val now = System.currentTimeMillis()
    val capped = if (until <= now) 0L else minOf(until, now + GuardRules.DAY_LOCK_MAX_MS)
    if (capped == dayQuietUntil(context)) return
    prefs(context).edit().putLong(KEY_DAY_QUIET_UNTIL, capped).apply()
    log(context, now, if (capped > 0L) "DAY_QUIET until ${clock(capped)}" else "DAY_QUIET none")
    sync(context)
  }

  fun dayQuietUntil(context: Context): Long = prefs(context).getLong(KEY_DAY_QUIET_UNTIL, 0L)

  private fun routineUntil(context: Context, now: Long): Long =
    RoutineEngine.quietUntil(context, spanPauses(context)).takeIf { it > now } ?: 0L

  /** 휴식 · 일시정지 중에도 숨기기, as JavaScript last said (it decides the focus deadline itself; a run's pause here). */
  private fun spanPauses(context: Context): Boolean = prefs(context).getBoolean(KEY_SPAN_PAUSES, false)

  fun setSpanPauses(context: Context, span: Boolean) {
    if (prefs(context).contains(KEY_SPAN_PAUSES) && span == spanPauses(context)) return
    prefs(context).edit().putBoolean(KEY_SPAN_PAUSES, span).apply()
    sync(context)
  }

  /** Until when a focus stretch, a routine run, or today's pending routines keep notifications quiet (0 or past: none). */
  fun quietUntil(context: Context, now: Long = System.currentTimeMillis()): Long {
    if (RoutineEngine.isOnLongBreak(context)) return 0L
    return maxOf(
      routineUntil(context, now),
      focusUntil(context).takeIf { it > now } ?: 0L,
      dayQuietUntil(context).takeIf { it > now } ?: 0L,
    )
  }

  /** Whether this controller turned Do Not Disturb on (for the diagnostic log). */
  fun dndEngaged(context: Context): Boolean = prefs(context).getBoolean(KEY_DND, false)

  /** How many notifications are waiting to be put back (for the diagnostic log; no content). */
  fun hiddenCount(context: Context): Int = HiddenNotices.count()

  /** Brings Do Not Disturb, the end alarm and the return of hidden notifications in line with now. Any time. */
  fun sync(context: Context) {
    // The run is read from storage once per process under RoutineEngine's lock; that happens here, before this
    // object's lock is taken, so the two locks are only ever taken in one order (RoutineEngine, then this).
    RoutineEngine.isActive(context)
    syncLocked(context)
  }

  @Synchronized
  private fun syncLocked(context: Context) {
    val app = context.applicationContext
    val prefs = prefs(app)
    if (prefs.contains(KEY_LEGACY_HIDDEN)) prefs.edit().remove(KEY_LEGACY_HIDDEN).apply()
    val now = System.currentTimeMillis()
    val until = quietUntil(app, now)
    // 끄기 ends the stretch at once, also in the middle of a session: hidden ones back, alerts cleared, DND off.
    val active = until > now && mode(app) != QuietMode.OFF
    val wasActive = prefs.getLong(KEY_SINCE, 0L) != 0L
    if (active && !wasActive) {
      // What is in the list as the stretch begins is left alone unless it alerts again.
      putAway.forgetLeft()
      val keys = RoutineNotificationListener.activeKeys()
      prefs.edit().putLong(KEY_SINCE, now).putStringSet(KEY_PREEXISTING, keys.orEmpty()).apply()
      val source = when {
        routineUntil(app, now) > now -> "routine"
        focusUntil(app) > now -> "focus"
        else -> "day-routines"
      }
      log(app, now, "QUIET_ON ${mode(app).id} $source until ${clock(until)}" +
        if (keys == null) " listener-not-connected" else " existing ${keys.size}")
    }
    val mode = mode(app)
    // 허용 앱 알림만 받기 works through Do Not Disturb when Dayframe's alert channels may pass it; else it falls back
    // to putting other apps' notifications away as they arrive.
    val mirror = active && mode == QuietMode.HIDE && MirrorNotices.ready(app)
    if (active && mirror != mirrorReady) log(app, now, if (mirror) "MIRROR_READY" else "MIRROR_UNAVAILABLE fallback-hide")
    mirrorReady = mirror
    syncDnd(app, prefs, active && (mode == QuietMode.DND || mirror))
    if (active) {
      // Switched mid-session: 전부 조용히 has no alerts of Dayframe's and needs nothing put away (Do Not Disturb holds
      // everything back), so what the other way had done is undone now rather than at the end.
      val switched = GuardRules.midSession(mode, mirror)
      if (switched.clearAlerts) MirrorNotices.clearAll(app)
      if (switched.restoreHidden) putBack(app)
      RoutineNotificationListener.rebindIfNeeded(app, now)
      scheduleDisarm(app, until)
      return
    }
    cancelDisarm(app)
    if (wasActive) {
      prefs.edit().putLong(KEY_SINCE, 0L).remove(KEY_PREEXISTING).apply()
      log(app, now, "QUIET_OFF")
    }
    // The originals come back into the list as Android re-ranks them once Do Not Disturb is off; Dayframe's alerts
    // stay a moment longer so there is never a gap with neither, and stay if a new stretch has begun meanwhile.
    main.postDelayed({ if (!isQuiet(app, System.currentTimeMillis())) MirrorNotices.clearAll(app) }, MIRROR_CLEAR_DELAY_MS)
    putBack(app)
  }

  /**
   * Puts hidden notifications back once those still being saved are dealt with, unless a stretch that hides them has
   * begun by then.
   */
  private fun putBack(app: Context) {
    // Without a thread to be had they wait for the next sync.
    runCatching {
      HiddenNotices.worker.execute {
        runCatching {
          if (hiding(app, System.currentTimeMillis())) return@execute
          val restored = HiddenNotices.restore(app)
          if (restored > 0) log(app, System.currentTimeMillis(), "RESTORED $restored waiting ${HiddenNotices.count()}")
        }
      }
    }
  }

  /** Calls `finish` once what is being saved or put back now is done, or when a broadcast can wait no longer. */
  fun whenPutBack(finish: () -> Unit) =
    PutAwayQueue.finishAfter(HiddenNotices.worker, { main.postDelayed(it, BROADCAST_MS) }, finish)

  /** Whether other apps' notifications are being put away now. */
  private fun hiding(context: Context, now: Long): Boolean = isQuiet(context, now) && mode(context) == QuietMode.HIDE

  /** Whether a quiet stretch is on now: a focus stretch or a run, and the setting is not 끄기. */
  private fun isQuiet(context: Context, now: Long): Boolean = quietUntil(context, now) > now && mode(context) != QuietMode.OFF

  /**
   * Dayframe turned Do Not Disturb on and cannot turn it off: its access (방해 금지 접근 / 알림 접근) was taken away
   * meanwhile. It is turned off, and the owner's own rules put back, as soon as access is given again. Once the owner
   * has turned it off themselves it still counts before Android 15 while their own rules are not back yet.
   */
  fun stuck(context: Context): Boolean {
    val prefs = prefs(context)
    if (!prefs.getBoolean(KEY_DND, false)) return false
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
    if (runCatching { manager.isNotificationPolicyAccessGranted }.getOrDefault(false)) return false
    return manager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL ||
      (Build.VERSION.SDK_INT < 35 && prefs.getString(KEY_SAVED_POLICY, null) != null)
  }

  /** Whether the stretch in progress uses Do Not Disturb with Dayframe's alerts for allowed apps (set by `sync`). */
  @Volatile private var mirrorReady = false

  /** How 집중 · 루틴 중 알림 works on this phone right now: "mirror", "hide" (the fallback), "dnd" or "off". */
  fun status(context: Context): String = when (mode(context)) {
    QuietMode.OFF -> "off"
    QuietMode.DND -> "dnd"
    QuietMode.HIDE -> if (MirrorNotices.ready(context)) "mirror" else "hide"
  }

  private fun log(context: Context, now: Long, what: String) {
    runCatching { GuardLog.mark(context, now, what) }
  }

  private fun clock(at: Long): String = SimpleDateFormat("HH:mm:ss", Locale.KOREA).format(Date(at))

  private fun syncDnd(app: Context, prefs: SharedPreferences, wanted: Boolean) {
    val engaged = prefs.getBoolean(KEY_DND, false)
    val manager = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    val granted = runCatching { manager.isNotificationPolicyAccessGranted }.getOrDefault(false)
    val allowStart = wanted && !engaged && granted && runCatching {
      when (manager.currentInterruptionFilter) {
        NotificationManager.INTERRUPTION_FILTER_ALL -> true
        NotificationManager.INTERRUPTION_FILTER_PRIORITY -> PlanningController.planningActive(app)
        else -> false
      }
    }.getOrDefault(false)
    if (Build.VERSION.SDK_INT >= 29 && DayframeZenRule.requiresOwnedFocus(prefs, engaged)) {
      if (granted && (engaged || allowStart)) {
        val rule = DayframeZenRule(app, manager, DayframeZenRule.Kind.FOCUS)
        rule.syncFocus(prefs, KEY_DND, app.getString(R.string.dayframe_routine_listener_name), wanted, allowStart)
        if (engaged != prefs.getBoolean(KEY_DND, false)) {
          log(app, System.currentTimeMillis(), if (engaged) "DND_OFF owned" else "DND_ON owned")
        }
      }
      return
    }
    if (wanted) {
      if (allowStart) {
        applyQuietPolicy(app, manager, prefs)
        runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY) }
          .onSuccess {
            prefs.edit().putBoolean(KEY_DND, true).apply()
            log(app, System.currentTimeMillis(), "DND_ON " + describeDnd(manager))
          }
          .onFailure { restorePolicy(manager, prefs) }
      }
      return
    }
    if (!engaged) {
      restorePolicy(manager, prefs)
      return
    }
    if (!granted) {
      // Access was taken away while Dayframe had Do Not Disturb on: nothing can be switched now. The flag stays, so
      // the next sync (any app start, notification access reconnecting, a restart, an update) finishes the job.
      if (!prefs.getBoolean(KEY_RELEASE_BLOCKED, false)) {
        prefs.edit().putBoolean(KEY_RELEASE_BLOCKED, true).apply()
        log(app, System.currentTimeMillis(), "DND_RELEASE_BLOCKED no-access " + describeDnd(manager))
      }
      return
    }
    prefs.edit().putBoolean(KEY_DND, false).remove(KEY_RELEASE_BLOCKED).apply()
    // Target 36 gets its own implicit mode on Android 15+. Only API 24–28 still reach the global path.
    if (Build.VERSION.SDK_INT >= 35 || manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_PRIORITY) {
      runCatching { manager.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL) }
    }
    restorePolicy(manager, prefs)
    log(app, System.currentTimeMillis(), "DND_OFF " + describeDnd(manager))
  }

  /**
   * The Do Not Disturb rules while quiet: calls, repeat callers, alarms and system sounds as the owner has them,
   * media always (music, videos, a meditation keep their sound), nothing else; and no pop-ups, full-screen alerts or
   * lights for what it holds back, which stays in the notification list. Channels that may pass Do Not Disturb (the
   * owner's own app exceptions, Dayframe's alerts) still do.
   *
   * Only Android 9 still needs the global policy snapshot. API 29–34 use an explicit Focus rule,
   * and Android 15+ exposes the app's own implicit mode here.
   */
  private fun applyQuietPolicy(app: Context, manager: NotificationManager, prefs: SharedPreferences) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
    runCatching {
      val current = manager.notificationPolicy
      if (!prefs.contains(KEY_SAVED_POLICY)) prefs.edit().putString(KEY_SAVED_POLICY, policyJson(current)).apply()
      val keep = NotificationManager.Policy.PRIORITY_CATEGORY_CALLS or NotificationManager.Policy.PRIORITY_CATEGORY_REPEAT_CALLERS or
        NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS or NotificationManager.Policy.PRIORITY_CATEGORY_SYSTEM
      val categories = (current.priorityCategories and keep) or NotificationManager.Policy.PRIORITY_CATEGORY_MEDIA
      manager.notificationPolicy = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        NotificationManager.Policy(categories, current.priorityCallSenders, current.priorityMessageSenders, HIDE_ALL,
          NotificationManager.Policy.CONVERSATION_SENDERS_NONE)
      } else {
        NotificationManager.Policy(categories, current.priorityCallSenders, current.priorityMessageSenders, HIDE_ALL)
      }
      // Proof for the log: what Android kept of it.
      val readBack = manager.notificationPolicy.suppressedVisualEffects
      log(app, System.currentTimeMillis(), "POLICY set fx=$HIDE_ALL read fx=$readBack" +
        if (readBack and HIDE_ALL != HIDE_ALL) " NOT-ACCEPTED" else "")
    }.onFailure { log(app, System.currentTimeMillis(), "POLICY_FAILED") }
  }

  /**
   * Everything Do Not Disturb can hide of what it holds back, as the phone's own Do Not Disturb does when set to hide
   * notifications: not in the notification list, no status-bar icon, no badge, nothing on the always-on display, no
   * pop-up, no full-screen alert, no light. The notifications are not removed: Android shows them again the moment
   * Do Not Disturb ends. (SCREEN_ON / SCREEN_OFF are the older names Android sets from these by itself.)
   */
  private val HIDE_ALL = NotificationManager.Policy.SUPPRESSED_EFFECT_NOTIFICATION_LIST or
    NotificationManager.Policy.SUPPRESSED_EFFECT_STATUS_BAR or NotificationManager.Policy.SUPPRESSED_EFFECT_BADGE or
    NotificationManager.Policy.SUPPRESSED_EFFECT_AMBIENT or NotificationManager.Policy.SUPPRESSED_EFFECT_PEEK or
    NotificationManager.Policy.SUPPRESSED_EFFECT_FULL_SCREEN_INTENT or NotificationManager.Policy.SUPPRESSED_EFFECT_LIGHTS

  /** For the log: Do Not Disturb as Android has it now, and the Do Not Disturb modes this app owns. */
  private fun describeDnd(manager: NotificationManager): String = runCatching {
    val filter = manager.currentInterruptionFilter
    val fx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) manager.notificationPolicy.suppressedVisualEffects else -1
    val rules = manager.automaticZenRules.entries.joinToString(",") { (id, rule) ->
      val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) rule.zenPolicy?.visualEffectNotificationList ?: -1 else -1
      "${id.takeLast(12)}:${rule.name}:on=${rule.isEnabled}:list=$list"
    }
    "filter=$filter fx=$fx rules=[$rules]"
  }.getOrDefault("unknown")

  /** Puts the owner's Do Not Disturb policy back, exactly as it was saved. */
  private fun restorePolicy(manager: NotificationManager, prefs: SharedPreferences) {
    val saved = prefs.getString(KEY_SAVED_POLICY, null) ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      // Kept until it is really back, so access taken away meanwhile only delays putting it back.
      if (!runCatching { manager.isNotificationPolicyAccessGranted }.getOrDefault(false)) return
      runCatching {
        val json = org.json.JSONObject(saved)
        manager.notificationPolicy = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          NotificationManager.Policy(json.getInt("c"), json.getInt("call"), json.getInt("msg"), json.getInt("fx"), json.getInt("conv"))
        } else {
          NotificationManager.Policy(json.getInt("c"), json.getInt("call"), json.getInt("msg"), json.getInt("fx"))
        }
      }
    }
    prefs.edit().remove(KEY_SAVED_POLICY).apply()
  }

  private fun policyJson(policy: NotificationManager.Policy): String = org.json.JSONObject()
    .put("c", policy.priorityCategories).put("call", policy.priorityCallSenders).put("msg", policy.priorityMessageSenders)
    .put("fx", policy.suppressedVisualEffects)
    .put("conv", if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) policy.priorityConversationSenders else 0)
    .toString()

  /** Apps whose notifications always come through while quiet: Dayframe, the 허용 앱 list, a run's routine apps, phone and system. */
  private fun allowed(context: Context, now: Long, routine: Boolean): Set<String> {
    if (systemAllowed.isEmpty() || now - systemAllowedAt !in 0 until ALLOWED_TTL_MS) {
      systemAllowed = runCatching { RoutineEngine.alwaysAllowed(context) }.getOrDefault(setOf(context.packageName))
      systemAllowedAt = now
    }
    val result = HashSet(systemAllowed)
    result += RoutineEngine.common(context)
    if (routine) result += RoutineEngine.stepApps()
    return result
  }

  private fun label(context: Context, pkg: String): String = runCatching {
    val pm = context.packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
  }.getOrDefault(pkg)

  /** A notification went away: Dayframe's alert for it goes too. */
  fun onRemoved(listener: NotificationListenerService, sbn: StatusBarNotification) {
    if (sbn.packageName == listener.packageName && HiddenNotices.count() > 0) {
      val app = listener.applicationContext
      main.removeCallbacksAndMessages(roomToken)
      main.postAtTime({ putBack(app) }, roomToken, android.os.SystemClock.uptimeMillis() + ROOM_SETTLE_MS)
    }
    if (sbn.packageName == listener.packageName && MirrorNotices.isMirrorChannel(sbn.notification?.channelId)) return
    MirrorNotices.remove(listener, sbn.key)
  }

  /**
   * A notification was posted (`listener` is the connected notification listener; `ranking` is what Android decided
   * for it: whether Do Not Disturb held it back, and how loud its channel is).
   */
  fun onPosted(listener: NotificationListenerService, sbn: StatusBarNotification, ranking: NotificationListenerService.Ranking?) {
    putAway.posted(sbn.key)
    val now = System.currentTimeMillis()
    val quietUntil = quietUntil(listener, now)
    val manager = listener.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    val dndOn = manager != null && manager.currentInterruptionFilter != NotificationManager.INTERRUPTION_FILTER_ALL
    val ours = prefs(listener).getBoolean(KEY_DND, false)
    val leaving = when (GuardRules.posted(quietUntil > now, mode(listener), dndOn, ours, mirrorReady)) {
      PostedRoute.MIRROR -> mirror(listener, sbn, ranking, now)
      // The owner's own Do Not Disturb is on: it is theirs, and it decides alone what comes through.
      PostedRoute.OWNER_DND -> {
        if (sbn.packageName != listener.packageName) {
          runCatching { GuardLog.notification(listener, now, sbn.packageName, "kept", "owner-dnd") }
        }
        false
      }
      PostedRoute.HIDE_RULES -> hide(listener, sbn, now)
    }
    // It may stay, but removing the post before it may have taken it along.
    if (!leaving && putAway.mayBeGone(sbn.key, sbn.groupKey, sbn.postTime)) {
      putAway.add(PutAwayJob(listener, sbn, now, "late", routineUntil(listener, now) > now, emptySet(), stays = true))
    }
  }

  /**
   * 허용 앱 알림만 받기 through Do Not Disturb: alerts in place of allowed apps; everything else stays silent. Returns
   * whether it is being put away.
   */
  private fun mirror(
    listener: NotificationListenerService, sbn: StatusBarNotification, ranking: NotificationListenerService.Ranking?, now: Long,
  ): Boolean {
    val pkg = sbn.packageName ?: return false
    val notification = sbn.notification ?: return false
    val prefs = prefs(listener)
    val extras = notification.extras
    val media = extras?.containsKey(Notification.EXTRA_MEDIA_SESSION) == true ||
      extras?.getString(Notification.EXTRA_TEMPLATE)?.contains("MediaStyle") == true
    val alertOnce = notification.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0
    val verdict = GuardRules.mirror(
      MirrorInput(
        pkg = pkg, own = listener.packageName,
        isMirror = pkg == listener.packageName && MirrorNotices.isMirrorChannel(notification.channelId),
        allowed = allowed(listener, now, routineUntil(listener, now) > now),
        // Without a ranking, assume it was held back (Do Not Disturb is on and it is not ours).
        intercepted = ranking?.matchesInterruptionFilter()?.not() ?: true,
        ongoing = sbn.isOngoing, clearable = sbn.isClearable,
        foregroundService = notification.flags and Notification.FLAG_FOREGROUND_SERVICE != 0,
        category = notification.category, media = media,
        groupSummary = notification.flags and Notification.FLAG_GROUP_SUMMARY != 0,
        importance = ranking?.importance ?: NotificationManager.IMPORTANCE_DEFAULT,
        alertOnce = alertOnce,
        seenBefore = MirrorNotices.alertedFor(sbn.key) || sbn.key in prefs.getStringSet(KEY_PREEXISTING, emptySet()).orEmpty(),
      ),
    )
    if (verdict.action != MirrorAction.NONE) {
      runCatching { MirrorNotices.post(listener, sbn, label(listener, pkg), popup = verdict.action == MirrorAction.HIGH) }
    }
    // What Android decided for it: held back by Do Not Disturb, and which of its effects were suppressed.
    val intercepted = ranking?.matchesInterruptionFilter()?.not()
    val effects = if (ranking != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) ranking.suppressedVisualEffects else null
    // Package, action and rule only: never a title or text.
    if (verdict.reason != "mirror") {
      runCatching {
        GuardLog.notification(listener, now, pkg, if (verdict.action == MirrorAction.NONE) "not-mirrored" else "mirrored",
          verdict.reason, intercepted, effects)
      }
    }
    // Second line of defence: an app that is not allowed must not show at all. If Android did not take it out of the
    // list (the phone did not accept the hiding, or something let it through), it is put away and brought back later.
    val hiddenFromList = intercepted == true && effects != null &&
      effects and NotificationManager.Policy.SUPPRESSED_EFFECT_NOTIFICATION_LIST != 0
    return verdict.reason == "silenced" && !hiddenFromList && hide(listener, sbn, now)
  }

  /**
   * 허용 앱 알림만 받기 without Do Not Disturb (the fallback): other apps' notifications are put away as they arrive.
   * Returns whether this one is.
   */
  private fun hide(listener: NotificationListenerService, sbn: StatusBarNotification, now: Long): Boolean {
    val until = quietUntil(listener, now)
    val prefs = prefs(listener)
    val pkg = sbn.packageName ?: return false
    val notification = sbn.notification ?: return false
    if (until <= now) {
      // The end alarm may be late: Do Not Disturb and the hidden notifications are put right on the next one.
      val waiting = pkg != listener.packageName && HiddenNotices.count() > 0 && !HiddenNotices.resting
      if (prefs.getLong(KEY_SINCE, 0L) != 0L || prefs.getBoolean(KEY_DND, false) || waiting) {
        sync(listener)
      }
      // Logged too, so a notification that came through shows whether anything was quiet at that moment.
      if (pkg != listener.packageName) {
        runCatching { GuardLog.notification(listener, now, pkg, "kept", if (mode(listener) == QuietMode.OFF) "off" else "not-quiet") }
      }
      return false
    }
    val routine = routineUntil(listener, now) > now
    val extras = notification.extras
    val media = extras?.containsKey(Notification.EXTRA_MEDIA_SESSION) == true ||
      extras?.getString(Notification.EXTRA_TEMPLATE)?.contains("MediaStyle") == true
    val earlier = prefs.getStringSet(KEY_PREEXISTING, emptySet()).orEmpty()
    val verdict = GuardRules.notice(
      NoticeInput(
        pkg = pkg, now = now, mode = mode(listener), quietUntil = until,
        preexisting = sbn.key in earlier,
        alertOnce = notification.flags and Notification.FLAG_ONLY_ALERT_ONCE != 0,
        allowed = allowed(listener, now, routine), own = listener.packageName,
        ongoing = sbn.isOngoing, clearable = sbn.isClearable,
        foregroundService = notification.flags and Notification.FLAG_FOREGROUND_SERVICE != 0,
        category = notification.category, media = media,
      ),
    )
    // Package, action and rule only: never a title or text.
    if (verdict.action != NoticeAction.REMOVE) {
      runCatching { GuardLog.notification(listener, now, pkg, if (verdict.reason == "dnd") "dnd" else "kept", verdict.reason) }
      return false
    }
    putAway.add(PutAwayJob(listener, sbn, now, verdict.reason, routine, earlier, stays = false))
    return true
  }

  /** `earlier`: in the list since before the stretch. `stays`: not to be put away, only saved should it be gone. */
  private class PutAwayJob(
    private val listener: NotificationListenerService, private val sbn: StatusBarNotification, private val now: Long,
    private val reason: String, private val routine: Boolean, private val earlier: Set<String>, private val stays: Boolean,
  ) : PutAwayQueue.Job {
    private var kept: HiddenStore.Kept? = null
    private var full = false
    override val key: String = sbn.key
    override val group: String = sbn.groupKey
    override val heading = sbn.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0
    override val postedAt = sbn.postTime

    override fun wanted() = !stays && hiding(listener, System.currentTimeMillis())

    override fun holdsOthers() = headsEarlier(listener, sbn, earlier)

    // One that Android would not show again is not removed either.
    override fun save(always: Boolean): Boolean {
      if (!always && !HiddenNotices.canReturn(listener)) return false
      val source = if (routine) "routine" else "focus"
      kept = HiddenNotices.keep(listener, sbn, label(listener, sbn.packageName), source, now, always)
      full = kept == null
      return !full
    }

    override fun remove() = listener.cancelNotification(key)

    override fun undo() {
      kept?.let { HiddenNotices.undo(listener, it) }
    }

    override fun inList(): Boolean {
      for (wait in longArrayOf(0, 100, 200, 400)) {
        Thread.sleep(wait)
        // Not known: taken for gone, which at worst shows it twice.
        if (runCatching { listener.activeNotifications.none { it.key == key } }.getOrDefault(true)) return false
      }
      return true
    }

    override fun done(outcome: PutAwayQueue.Outcome) {
      if (outcome == PutAwayQueue.Outcome.RESCUED) putBack(listener.applicationContext)
      // Logged as it came.
      if (stays && outcome == PutAwayQueue.Outcome.NOT_WANTED) return
      val action = when (outcome) {
        PutAwayQueue.Outcome.REMOVED, PutAwayQueue.Outcome.RESCUED -> "removed"
        PutAwayQueue.Outcome.NOT_REMOVED -> "cancel-failed"
        PutAwayQueue.Outcome.NOT_SAVED -> "keep-failed"
        PutAwayQueue.Outcome.NOT_WANTED, PutAwayQueue.Outcome.HEADING -> "kept"
        PutAwayQueue.Outcome.UPDATED -> return
      }
      val why = when {
        outcome == PutAwayQueue.Outcome.RESCUED -> "late"
        outcome == PutAwayQueue.Outcome.HEADING -> "group"
        outcome == PutAwayQueue.Outcome.NOT_WANTED -> "not-quiet"
        full -> "full"
        else -> reason
      }
      // Package, action and rule only: never a title or text.
      GuardLog.notification(listener, now, sbn.packageName, action, why)
    }
  }

  /**
   * The heading of a group that still holds notifications not put away: from before the stretch, come while this
   * service was away, or not saved. Removing it would take those with it. One that came just now is being put away
   * itself.
   */
  private fun headsEarlier(listener: NotificationListenerService, sbn: StatusBarNotification, earlier: Set<String>): Boolean {
    return runCatching {
      listener.activeNotifications.orEmpty().any {
        it.key != sbn.key && it.groupKey == sbn.groupKey &&
          (it.key in earlier || putAway.isLeft(it.key) || it.postTime < sbn.postTime - GROUP_SETTLE_MS)
      }
    }.getOrDefault(true)
  }

  private fun disarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context, REQ_DISARM,
    Intent(context, RoutineReceiver::class.java).setAction(RoutineEngine.ACTION_DISARM),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  // Exact: this is often the only thing that ends a quiet stretch while the phone is locked.
  private fun scheduleDisarm(context: Context, at: Long) = RoutineEngine.scheduleExact(context, at, disarmIntent(context))

  private fun cancelDisarm(context: Context) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    runCatching { alarms.cancel(disarmIntent(context)) }
  }
}
