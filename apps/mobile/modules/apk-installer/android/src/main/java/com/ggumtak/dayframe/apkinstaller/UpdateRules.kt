package com.ggumtak.dayframe.apkinstaller

/** What an APK says about itself. Signers are SHA-256 digests; [pastSigners] are the keys it proves it had before. */
internal data class ApkFacts(
  val packageName: String,
  val versionCode: Long,
  val signers: Set<String>,
  val pastSigners: Set<String> = emptySet(),
)

/** An update waiting for the app to be out of use. */
internal data class IdlePlan(
  val path: String,
  val versionCode: Long,
  val expiresAt: Long,
  /** Times (ms) the app has to ring at. Nothing is installed around them. */
  val quietTimes: List<Long> = emptyList(),
)

/** The phone and the app at one moment. */
internal data class IdleFacts(
  val now: Long,
  val installedVersion: Long,
  val fileExists: Boolean,
  val silent: String,
  val refusedVersion: Long,
  val tries: Int,
  val screenOn: Boolean,
  val inFront: Boolean,
  /** A started or foreground service, such as the meditation player. */
  val working: Boolean,
  /** Any notification of the app in the shade: Android drops them all with an update, read or not. */
  val notices: Boolean,
  /** See [OpenScreens]. */
  val screenOpen: Boolean,
)

internal enum class IdleStep { INSTALL, WAIT, STOP }

internal data class IdleVerdict(val step: IdleStep, val reason: String)

/** The decisions of the updater, free of Android so that they can be tested on the JVM. */
internal object UpdateRules {
  const val MAX_TRIES = 2
  private const val QUIET_BEFORE_MS = 3 * 60_000L
  private const val QUIET_AFTER_MS = 60_000L
  /** A screen Android removed without telling the app must not hold updates back for ever. */
  private const val SCREEN_MS = 3 * 24 * 60 * 60_000L
  private const val AHEAD_MS = 24 * 60 * 60_000L

  /** Whether [archive] may replace [installed]; null when either's certificates could not be read. */
  fun sameKey(installed: ApkFacts, archive: ApkFacts): Boolean? = when {
    installed.signers.isEmpty() || archive.signers.isEmpty() -> null
    archive.signers == installed.signers -> true
    // A rotated key: the archive proves it used to be signed by the key installed here.
    else -> installed.signers.size == 1 && archive.signers.size == 1 && archive.pastSigners.containsAll(installed.signers)
  }

  /** Why [archive] must not be installed, or null. [expected] is the version code of the release that was asked for. */
  fun refusal(installed: ApkFacts, archive: ApkFacts?, expected: Long): String? = when {
    archive == null -> "unreadable"
    archive.packageName != installed.packageName -> "wrong-app"
    sameKey(installed, archive) == false -> "wrong-signer"
    archive.versionCode <= installed.versionCode -> "not-newer"
    archive.versionCode != expected -> "other-version"
    sameKey(installed, archive) == null -> "unknown-signer"
    else -> null
  }

  /** Whether Android is expected to install an update without a tap. It has the last word at commit. */
  fun silent(sdk: Int, allowed: Boolean, updateOwner: String?, self: String): String = when {
    sdk < 31 -> "old-android"
    !allowed -> "no-permission"
    updateOwner != null && updateOwner != self -> "other-owner"
    else -> "yes"
  }

  /** A time far ahead was noted while the clock was wrong and would hold for ever. */
  fun stillOpen(since: Long, now: Long): Boolean = now - since < SCREEN_MS && since - now <= AHEAD_MS

  fun idle(plan: IdlePlan, facts: IdleFacts): IdleVerdict = when {
    plan.versionCode <= facts.installedVersion -> stop("installed")
    facts.now >= plan.expiresAt -> stop("expired")
    !facts.fileExists -> stop("missing")
    facts.silent != "yes" -> stop(facts.silent)
    facts.refusedVersion == plan.versionCode -> stop("needs-tap")
    facts.tries >= MAX_TRIES -> stop("tried")
    facts.screenOn -> wait("screen-on")
    facts.inFront -> wait("in-front")
    facts.working -> wait("working")
    facts.screenOpen -> wait("screen-open")
    facts.notices -> wait("notices")
    plan.quietTimes.any { facts.now in it - QUIET_BEFORE_MS..it + QUIET_AFTER_MS } -> wait("alarm-soon")
    else -> IdleVerdict(IdleStep.INSTALL, "")
  }

  private fun stop(reason: String) = IdleVerdict(IdleStep.STOP, reason)
  private fun wait(reason: String) = IdleVerdict(IdleStep.WAIT, reason)
}
