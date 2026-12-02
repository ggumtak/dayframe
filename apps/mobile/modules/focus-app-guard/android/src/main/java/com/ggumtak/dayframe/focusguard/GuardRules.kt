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
  /** The app of the routine in progress. */
  val stepApp: String?,
  /** Apps with a launcher icon: nothing else is ever closed during a run. */
  val launchable: Set<String>,
  /** The routine in progress, for the block screen. */
  val stepName: String = "",
)

/** The chosen apps closed during a pomodoro (`focusUntil`) or a chosen routine of the habit runner (`routine`). */
internal data class BlockList(
  val apps: Set<String>,
  val scopes: Set<String>,
  val focusUntil: Long,
  val routine: String,
  val routineUntil: Long,
)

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
)

/**
 * The guard's whole rule table, free of Android so it can be read (and run) on its own:
 *
 * | Situation                                              | Decision |
 * |--------------------------------------------------------|----------|
 * | no package                                             | IGNORE   |
 * | screen off / always-on display, or lock screen up      | IGNORE   |
 * | within SETTLE_MS of screen on or unlock                | IGNORE (the service looks again once it has settled) |
 * | Dayframe, system UI, launcher, keyboard, installer...  | ALLOW    |
 * | routine run armed: launchable, not allowed, not the routine's own app, and an activity | BLOCK |
 * | routine run armed: anything else                       | ALLOW    |
 * | no run: a chosen app, during a pomodoro or a chosen routine, and an activity | BLOCK |
 * | anything else                                          | ALLOW    |
 * | BLOCK for the app just sent home (DEBOUNCE_MS)         | IGNORE   |
 *
 * Every "armed" state carries a deadline, so a JavaScript side that crashed, was force-stopped or forgot to say
 * "done" can never leave the guard closing apps for good.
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

  /** The longest a pomodoro deadline (a paused one is "forever") is taken at its word. */
  const val FOCUS_HOLD_MS = 6 * 60 * 60_000L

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

  private fun closes(pkg: String, input: GuardInput): GuardVerdict {
    val run = input.run
    if (input.now < run.armedUntil) {
      return when {
        pkg == run.stepApp -> GuardVerdict(GuardDecision.ALLOW, "run-step-app")
        pkg in run.allowed -> GuardVerdict(GuardDecision.ALLOW, "run-allowed")
        pkg !in run.launchable -> GuardVerdict(GuardDecision.ALLOW, "run-not-launchable")
        else -> GuardVerdict(GuardDecision.BLOCK, "run-not-allowed")
      }
    }
    val block = input.block
    if (pkg !in block.apps) return GuardVerdict(GuardDecision.ALLOW, if (run.armedUntil > 0L) "run-expired" else "not-chosen")
    if ("pomodoro" in block.scopes && input.now < block.focusUntil) return GuardVerdict(GuardDecision.BLOCK, "pomodoro")
    if (block.routine.isNotEmpty() && block.routine in block.scopes && input.now < block.routineUntil) {
      return GuardVerdict(GuardDecision.BLOCK, "routine-" + block.routine)
    }
    return GuardVerdict(GuardDecision.ALLOW, "nothing-running")
  }
}

/** A decision and the rule that made it, e.g. BLOCK / "run-not-allowed". */
internal data class GuardVerdict(val decision: GuardDecision, val reason: String)
