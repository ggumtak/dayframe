package com.ggumtak.dayframe.focusguard

/** What the guard does with one window change. */
internal enum class GuardDecision {
  /** Left alone without a verdict: no package, the screen is off or locked, it was just turned on or unlocked, or a repeat. */
  IGNORE,
  ALLOW,
  /** Back to the home screen. */
  BLOCK,
}

/** The routine run in progress as the guard sees it. `armedUntil` 0: no run. */
internal data class RunGuard(
  val armedUntil: Long,
  /** The common 허용 앱 list plus what a run never closes (phone, settings, alarms, launchers, keyboards). */
  val allowed: Set<String>,
  /** The app of the routine in progress (where the block screen sends the owner back to). */
  val stepApp: String?,
  /** Apps with a launcher icon: nothing else is ever closed during a run. */
  val launchable: Set<String>,
  /** The routine in progress, for the block screen. */
  val stepName: String = "",
  /** The apps of every routine of the run: each is allowed for the whole run. */
  val stepApps: Set<String> = emptySet(),
  /** The owner's own 허용 앱 list (without the system apps of `allowed`). */
  val userAllowed: Set<String> = emptySet(),
)

/** The chosen apps closed during a pomodoro (`focusUntil`), a chosen routine (`routine`), or while today's routines remain (`dayBlockUntil`). */
internal data class BlockList(
  val apps: Set<String>,
  val scopes: Set<String>,
  val focusUntil: Long,
  val routine: String,
  val routineUntil: Long,
  val dayBlockUntil: Long = 0L,
)

/**
 * System helper screens an allowed app opens (camera capture, file and photo pickers, galleries picking for it,
 * the share sheet, autofill), resolved on the phone by what answers those intents. `browsers`: the default browser,
 * whose Custom Tab (an app's in-app browser) is allowed but whose own browser window is not.
 */
internal data class Helpers(val apps: Set<String> = emptySet(), val browsers: Set<String> = emptySet())

/** Everything one decision needs, read once per window change. */
internal data class GuardInput(
  val pkg: String?,
  val now: Long,
  /** PowerManager.isInteractive: false with the screen off or on the always-on display. */
  val interactive: Boolean,
  /** KeyguardManager.isKeyguardLocked: the lock screen (or something shown over it) is up. */
  val locked: Boolean,
  /** Until when, after the screen came on or the phone was unlocked, window changes are only noted. */
  val settleUntil: Long,
  /** Never closed: Dayframe, the system UI, launchers, keyboards, the installer and permission dialogs. */
  val exempt: Set<String>,
  val run: RunGuard,
  val block: BlockList,
  /** The app last sent home and when, so that the burst of events one app switch makes acts once. */
  val lastBlocked: String?,
  val lastBlockedAt: Long,
  /** The window's class (an activity's class name for an app's own screen). */
  val cls: String? = null,
  val helpers: Helpers = Helpers(),
  /** The last app whose own screen was in front before this one, helpers left out (the launcher counts). */
  val lastApp: String? = null,
  /** Dayframe's package. */
  val own: String = "",
)

/** What is done with a notification posted while focusing or during a routine run. */
internal enum class NoticeAction {
  /** Left as it is. */
  KEEP,
  /** Taken out of the notification list at once and listed in the summary when the session ends. */
  REMOVE,
}

/** How notifications are handled while focusing and during routine runs (집중 · 루틴 중 알림). */
internal enum class QuietMode(val id: String) {
  /** 허용하지 않은 앱만 숨기기 (default). */
  HIDE("hide"),
  /** 방해금지 켜기. */
  DND("dnd"),
  /** 끄기. */
  OFF("off");

  companion object {
    fun of(id: String?): QuietMode = entries.firstOrNull { it.id == id } ?: HIDE
  }
}

/** One posted notification (a new one, or an update of one already in the list) as the rules see it; no content. */
internal data class NoticeInput(
  val pkg: String,
  val now: Long,
  val mode: QuietMode,
  /** Until when a focus stretch or a routine run is on (0: neither). */
  val quietUntil: Long,
  /** Its key was already in the notification list when the quiet stretch began. */
  val preexisting: Boolean,
  /** The post asks not to alert again (FLAG_ONLY_ALERT_ONCE): a silent update. */
  val alertOnce: Boolean,
  /** Apps whose notifications come through: Dayframe, the 허용 앱 list, the run's routine apps, phone and system. */
  val allowed: Set<String>,
  val own: String,
  val ongoing: Boolean,
  val clearable: Boolean,
  val foregroundService: Boolean,
  /** Notification.category. */
  val category: String?,
  /** Playback controls (a MediaStyle notification with a media session). */
  val media: Boolean,
)

/**
 * The guard's whole rule table, free of Android so it can be read (and run) on its own.
 *
 * Windows:
 *
 * | Situation                                              | Decision |
 * |--------------------------------------------------------|----------|
 * | no package                                             | IGNORE   |
 * | screen off / always-on display, or lock screen up      | IGNORE   |
 * | within SETTLE_MS of screen on or unlock                | IGNORE (the service looks again once it has settled) |
 * | Dayframe, system UI, launcher, keyboard, installer...  | ALLOW    |
 * | run armed: any routine app of the run, or allowed      | ALLOW    |
 * | run armed: not launchable                              | ALLOW    |
 * | run armed: the default browser's Custom Tab            | ALLOW    |
 * | run armed: a helper (camera, pickers...) right after Dayframe, a 허용 앱 or a routine app | ALLOW |
 * | run armed: anything else that is an activity           | BLOCK    |
 * | no run: a chosen app, during a pomodoro or a chosen routine, and an activity | BLOCK |
 * | anything else                                          | ALLOW    |
 * | BLOCK for the app just sent home (DEBOUNCE_MS)         | IGNORE   |
 *
 * Notifications (`notice`): see there.
 *
 * Every "armed" state carries a deadline, so a JavaScript side that crashed, was force-stopped or forgot to say
 * "done" can never leave the guard closing apps or notifications for good.
 */
internal object GuardRules {
  /**
   * Unlock animations and the app coming back in front finish within this; then the app that settled in front is
   * judged once, so a closed app opened right after unlocking is still closed, at most this much later.
   */
  const val SETTLE_MS = 800L

  /** One app switch sends several window changes; home is pressed once. */
  const val DEBOUNCE_MS = 1_000L

  /** How late a timed routine's alarm may be (inexact alarms in Doze) before the run counts as left behind. */
  const val ALARM_GRACE_MS = 15 * 60_000L

  /** A routine that lasts until "완료" stops closing apps after this, should "완료" never come. */
  const val UNTIMED_STEP_MS = 3 * 60 * 60_000L

  /** A routine of the habit runner keeps its chosen apps closed at most this long after it was last set. */
  const val ROUTINE_SCOPE_MS = 3 * 60 * 60_000L

  /**
   * The longest a pomodoro deadline is taken at its word. A paused one lasts an hour from the pause (`PAUSE_GUARD_MS`
   * in deadline.ts, as `ROUTINE_PAUSE_MS`); builds before that sent "forever" for a pause.
   */
  const val FOCUS_HOLD_MS = 6 * 60 * 60_000L

  /**
   * The longest a routine may stay paused. A pause left longer means the owner is away from the routine: the run is
   * ended as 끝내기 ends it (the routine in progress is not counted), so nothing stays armed or quiet.
   */
  const val ROUTINE_PAUSE_MS = 60 * 60_000L

  /**
   * The longest a 뽀모도로 routine that runs until "완료" (계속) keeps going: at the first phase change after this it is
   * complete (its focus rounds are kept), so a forgotten one cannot cycle for good.
   */
  const val POMODORO_STEP_MS = 4 * 60 * 60_000L

  /** The longest a focus stretch keeps notifications quiet: a stopwatch's 8-hour ceiling, plus room for pauses. */
  const val FOCUS_QUIET_MAX_MS = 9 * 60 * 60_000L

  /** The longest a "until today's routines are done" lock is taken at its word, so a killed app cannot lock past the day. */
  const val DAY_LOCK_MAX_MS = 24 * 60 * 60_000L

  /**
   * Helper screens that no intent query finds on every phone (AOSP / Pixel and Samsung), kept in this one place.
   * Most are not launchable and so never closed anyway; they are listed so the rule reads the same everywhere.
   */
  val HELPER_FALLBACKS: Set<String> = setOf(
    "com.android.intentresolver", // share sheet (Android 14+)
    "com.android.documentsui", "com.google.android.documentsui", // file picker
    "com.android.providers.media.module", "com.google.android.providers.media.module", // photo picker
    "com.google.android.gms", // Google sign-in, Play services screens
    "com.samsung.android.biometrics.app.setting", // Samsung fingerprint / face prompt
    "com.samsung.android.samsungpassautofill", "com.samsung.android.samsungpass", // Samsung Pass autofill
    "com.android.camera2", "com.sec.android.app.camera", // camera capture
    "com.sec.android.app.myfiles", "com.sec.android.gallery3d", // Samsung My Files / Gallery picking for an app
  )

  /**
   * A 뽀모도로 routine's phase ended. From focus round `round` (`resting` false): the round is kept, then the routine is
   * done after its last round (`rounds` > 0) or once it has run `POMODORO_STEP_MS` (`elapsedMs`), else a break follows
   * (or, with no break, the next round). From a break: the next focus round.
   */
  fun pomodoroNext(resting: Boolean, round: Int, rounds: Int, restSeconds: Long, elapsedMs: Long): PomodoroNext {
    if (resting) return PomodoroNext(done = false, resting = false, round = round + 1, keepRound = false)
    if ((rounds > 0 && round >= rounds) || elapsedMs >= POMODORO_STEP_MS) {
      return PomodoroNext(done = true, resting = false, round = round, keepRound = true)
    }
    return if (restSeconds > 0L) PomodoroNext(done = false, resting = true, round = round, keepRound = true)
    else PomodoroNext(done = false, resting = false, round = round + 1, keepRound = true)
  }

  /**
   * What happens to a notification as it is posted. Through Do Not Disturb only when Dayframe turned it on (`ours`):
   * the owner's own Do Not Disturb is theirs and decides alone, so Dayframe neither alerts in place of an app nor
   * puts anything away while it is on. With Dayframe's Do Not Disturb but no alert channel that may pass it, the
   * notification is put away (the fallback). Otherwise the hide rules (`notice`) decide.
   */
  fun posted(quiet: Boolean, mode: QuietMode, dndOn: Boolean, ours: Boolean, mirrorReady: Boolean): PostedRoute = when {
    !quiet || mode != QuietMode.HIDE || !dndOn -> PostedRoute.HIDE_RULES
    !ours -> PostedRoute.OWNER_DND
    mirrorReady -> PostedRoute.MIRROR
    else -> PostedRoute.HIDE_RULES
  }

  /**
   * While a quiet stretch is on, what the other way had done is undone at once when the setting changes mid-session:
   * Dayframe's alerts go when it no longer alerts in place of apps (전부 조용히, or the fallback), and what was put
   * away comes back under 전부 조용히 (Do Not Disturb holds everything back). 끄기 ends the stretch itself.
   */
  fun midSession(mode: QuietMode, mirror: Boolean): MidSession =
    MidSession(clearAlerts = !mirror, restoreHidden = mode == QuietMode.DND)

  /** Until when a run's routine keeps apps closed: its timer plus grace, or a cap for one that waits for "완료". */
  fun runArmedUntil(startedAt: Long, endsAt: Long): Long = when {
    startedAt <= 0L -> 0L
    endsAt > 0L -> endsAt + ALARM_GRACE_MS
    else -> startedAt + UNTIMED_STEP_MS
  }

  fun decide(input: GuardInput, isActivity: () -> Boolean = { true }): GuardDecision = judge(input, isActivity).decision

  /**
   * The decision and the rule that made it (for the guard's diagnostic log). `isActivity`: whether the window is one
   * of the app's own screens rather than a dialog or overlay; asked only when the answer would otherwise be BLOCK.
   */
  fun judge(input: GuardInput, isActivity: () -> Boolean = { true }): GuardVerdict {
    val pkg = input.pkg?.takeIf { it.isNotBlank() } ?: return GuardVerdict(GuardDecision.IGNORE, "no-package")
    if (!input.interactive) return GuardVerdict(GuardDecision.IGNORE, "screen-off")
    if (input.locked) return GuardVerdict(GuardDecision.IGNORE, "locked")
    if (input.now < input.settleUntil) return GuardVerdict(GuardDecision.IGNORE, "settling")
    if (pkg in input.exempt) return GuardVerdict(GuardDecision.ALLOW, "system")
    val rule = closes(pkg, input)
    if (rule.decision != GuardDecision.BLOCK) return rule
    if (!isActivity()) return GuardVerdict(GuardDecision.ALLOW, "not-activity")
    if (pkg == input.lastBlocked && input.now - input.lastBlockedAt in 0 until DEBOUNCE_MS) {
      return GuardVerdict(GuardDecision.IGNORE, "repeat")
    }
    return rule
  }

  /** Whether `pkg` is a helper screen (it never counts as "the app in front" for the helper rule). */
  fun isHelper(pkg: String, helpers: Helpers): Boolean = pkg in helpers.apps || pkg in helpers.browsers

  /** A Custom Tab: the browser's in-app tab another app opens inside its own task, never the browser itself. */
  fun isCustomTab(cls: String?): Boolean = cls?.contains("customtab", ignoreCase = true) == true

  private fun closes(pkg: String, input: GuardInput): GuardVerdict {
    val run = input.run
    if (input.now < run.armedUntil) {
      val fromAllowed = input.lastApp != null &&
        (input.lastApp == input.own || input.lastApp in run.userAllowed || input.lastApp in run.stepApps || input.lastApp == run.stepApp)
      return when {
        pkg == run.stepApp || pkg in run.stepApps -> GuardVerdict(GuardDecision.ALLOW, "run-step-app")
        pkg in run.allowed -> GuardVerdict(GuardDecision.ALLOW, "run-allowed")
        pkg !in run.launchable -> GuardVerdict(GuardDecision.ALLOW, "run-not-launchable")
        pkg in input.helpers.browsers && isCustomTab(input.cls) -> GuardVerdict(GuardDecision.ALLOW, "run-custom-tab")
        pkg in input.helpers.apps && fromAllowed -> GuardVerdict(GuardDecision.ALLOW, "run-helper")
        else -> GuardVerdict(GuardDecision.BLOCK, "run-not-allowed")
      }
    }
    val block = input.block
    if (pkg !in block.apps) return GuardVerdict(GuardDecision.ALLOW, if (run.armedUntil > 0L) "run-expired" else "not-chosen")
    if ("pomodoro" in block.scopes && input.now < block.focusUntil) return GuardVerdict(GuardDecision.BLOCK, "pomodoro")
    if (block.routine.isNotEmpty() && block.routine in block.scopes && input.now < block.routineUntil) {
      return GuardVerdict(GuardDecision.BLOCK, "routine-" + block.routine)
    }
    if (input.now < block.dayBlockUntil) return GuardVerdict(GuardDecision.BLOCK, "routines-pending")
    return GuardVerdict(GuardDecision.ALLOW, "nothing-running")
  }

  /**
   * A notification posted while the phone may be quiet:
   *
   * | Situation                                                     | Action |
   * |---------------------------------------------------------------|--------|
   * | setting 끄기 or 방해금지 (Do Not Disturb does the work)         | KEEP   |
   * | no focus stretch or routine run on                            | KEEP   |
   * | Dayframe, Android, the 허용 앱 list, the run's routine apps, phone/system | KEEP |
   * | calls, alarms, ongoing, foreground-service, not clearable, media controls | KEEP |
   * | a silent update (alert-once) of one already in the list when the stretch began | KEEP |
   * | anything else, an alerting update of an older one included    | REMOVE |
   *
   * Every post is judged by itself, never by the notification's own `when`: a messaging app updates one
   * notification per conversation and may keep the time the conversation began, which once let a new message in an
   * old conversation through.
   */
  fun notice(input: NoticeInput): NoticeVerdict {
    if (input.mode == QuietMode.OFF) return NoticeVerdict(NoticeAction.KEEP, "off")
    if (input.now >= input.quietUntil) return NoticeVerdict(NoticeAction.KEEP, "not-quiet")
    if (input.mode == QuietMode.DND) return NoticeVerdict(NoticeAction.KEEP, "dnd")
    if (input.pkg == input.own || input.pkg == "android") return NoticeVerdict(NoticeAction.KEEP, "system")
    if (input.pkg in input.allowed) return NoticeVerdict(NoticeAction.KEEP, "allowed")
    if (input.category == CATEGORY_CALL || input.category == CATEGORY_ALARM) return NoticeVerdict(NoticeAction.KEEP, "call-alarm")
    if (input.ongoing || !input.clearable || input.foregroundService) return NoticeVerdict(NoticeAction.KEEP, "ongoing")
    if (input.media || input.category == CATEGORY_TRANSPORT) return NoticeVerdict(NoticeAction.KEEP, "media")
    if (input.preexisting && input.alertOnce) return NoticeVerdict(NoticeAction.KEEP, "silent-update")
    return NoticeVerdict(NoticeAction.REMOVE, "not-allowed")
  }

  /**
   * 허용 앱 알림만 받기: Do Not Disturb silences every app; Dayframe then alerts, on its own channel that may pass
   * Do Not Disturb, for the notifications of allowed apps — and only those that would have alerted by themselves.
   *
   * | Situation                                                          | Action |
   * |--------------------------------------------------------------------|--------|
   * | Dayframe's own alert (a mirror)                                    | NONE   |
   * | an app that is not allowed                                         | NONE (Do Not Disturb keeps it silent in the list) |
   * | not held back by Do Not Disturb (an owner exception, calls, alarms) | NONE (it alerted by itself) |
   * | calls, alarms, ongoing, foreground-service, not clearable, media   | NONE   |
   * | a group summary                                                    | NONE (its children are mirrored) |
   * | importance below default (it would have been silent)               | NONE   |
   * | an alert-once update of one already in the list                    | NONE   |
   * | importance high                                                    | HIGH   |
   * | importance default                                                 | SOUND  |
   */
  fun mirror(input: MirrorInput): MirrorVerdict {
    if (input.isMirror) return MirrorVerdict(MirrorAction.NONE, "mirror")
    if (input.pkg !in input.allowed && input.pkg != input.own) return MirrorVerdict(MirrorAction.NONE, "silenced")
    if (!input.intercepted) return MirrorVerdict(MirrorAction.NONE, "not-held")
    if (input.category == CATEGORY_CALL || input.category == CATEGORY_ALARM) return MirrorVerdict(MirrorAction.NONE, "call-alarm")
    if (input.ongoing || !input.clearable || input.foregroundService) return MirrorVerdict(MirrorAction.NONE, "ongoing")
    if (input.media || input.category == CATEGORY_TRANSPORT) return MirrorVerdict(MirrorAction.NONE, "media")
    if (input.groupSummary) return MirrorVerdict(MirrorAction.NONE, "summary")
    if (input.importance < IMPORTANCE_DEFAULT) return MirrorVerdict(MirrorAction.NONE, "quiet-channel")
    if (input.alertOnce && input.seenBefore) return MirrorVerdict(MirrorAction.NONE, "alert-once")
    return if (input.importance >= IMPORTANCE_HIGH) MirrorVerdict(MirrorAction.HIGH, "allowed")
    else MirrorVerdict(MirrorAction.SOUND, "allowed")
  }

  // NotificationManager.IMPORTANCE_* values.
  private const val IMPORTANCE_DEFAULT = 3
  private const val IMPORTANCE_HIGH = 4

  // Notification.CATEGORY_* values, kept here so the table needs no Android.
  private const val CATEGORY_CALL = "call"
  private const val CATEGORY_ALARM = "alarm"
  private const val CATEGORY_TRANSPORT = "transport"
}

/** Whether Dayframe alerts for a notification that Do Not Disturb silenced, and how. */
internal enum class MirrorAction {
  NONE,
  /** Sound and pop-up (the original's channel would have popped up: importance high). */
  HIGH,
  /** Sound only (the original's channel would have sounded without a pop-up: importance default). */
  SOUND,
}

/** One notification posted while 허용 앱 알림만 받기 has Do Not Disturb on; no content. */
internal data class MirrorInput(
  val pkg: String,
  val own: String,
  /** Posted on one of Dayframe's own alert channels: an alert Dayframe already made. */
  val isMirror: Boolean,
  /** Apps whose notifications should alert: Dayframe, the 허용 앱 list, the run's routine apps, phone and system. */
  val allowed: Set<String>,
  /** Do Not Disturb held it back (`Ranking.matchesInterruptionFilter()` false); if not, it alerted by itself. */
  val intercepted: Boolean,
  val ongoing: Boolean,
  val clearable: Boolean,
  val foregroundService: Boolean,
  val category: String?,
  val media: Boolean,
  /** A group summary (its children are mirrored instead). */
  val groupSummary: Boolean,
  /** The importance of the original's channel (`Ranking.getImportance()`): what it would have done without DND. */
  val importance: Int,
  /** The post asks not to alert again (FLAG_ONLY_ALERT_ONCE)... */
  val alertOnce: Boolean,
  /** ...and its key was already in the list (before the stretch, or alerted for once during it). */
  val seenBefore: Boolean,
)

/** What is done and why, e.g. HIGH / "allowed". */
internal data class MirrorVerdict(val action: MirrorAction, val reason: String)

internal enum class PostedRoute {
  /** Dayframe alerts in place of an allowed app (`GuardRules.mirror`). */
  MIRROR,
  /** The owner's own Do Not Disturb is on: left alone. */
  OWNER_DND,
  /** The hide rules decide (`GuardRules.notice`). */
  HIDE_RULES,
}

internal data class MidSession(val clearAlerts: Boolean, val restoreHidden: Boolean)

/**
 * What follows a 뽀모도로 phase: `done` (the routine is complete), else the next phase (`resting`, focus `round`).
 * `keepRound`: the phase that ended was a focus round, to be kept as focus time.
 */
internal data class PomodoroNext(val done: Boolean, val resting: Boolean, val round: Int, val keepRound: Boolean)

/** A decision and the rule that made it, e.g. BLOCK / "run-not-allowed". */
internal data class GuardVerdict(val decision: GuardDecision, val reason: String)

/** What is done with a notification and why, e.g. REMOVE / "not-allowed". */
internal data class NoticeVerdict(val action: NoticeAction, val reason: String)
