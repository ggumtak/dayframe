package com.ggumtak.dayframe.apkinstaller

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateRulesTest {
  private val app = "com.example.app"
  private val installed = ApkFacts(app, 30800, setOf("a"), setOf("a"))
  private val next = ApkFacts(app, 30900, setOf("a"), setOf("a"))

  @Test fun onlyTheExpectedNewerBuildOfThisAppPasses() {
    assertNull(UpdateRules.refusal(installed, next, 30900))
    assertEquals("unreadable", UpdateRules.refusal(installed, null, 30900))
    assertEquals("wrong-app", UpdateRules.refusal(installed, next.copy(packageName = "com.example.other"), 30900))
    assertEquals("not-newer", UpdateRules.refusal(installed, next.copy(versionCode = 30800), 30800))
    assertEquals("not-newer", UpdateRules.refusal(installed, next.copy(versionCode = 30700), 30700))
    assertEquals("other-version", UpdateRules.refusal(installed, next.copy(versionCode = 31000), 30900))
  }

  @Test fun theCertificateHasToBeTheInstalledOne() {
    assertEquals("wrong-signer", UpdateRules.refusal(installed, next.copy(signers = setOf("b"), pastSigners = setOf("b")), 30900))
    // Several signers: all of them, not just one in common.
    assertEquals("wrong-signer", UpdateRules.refusal(installed, next.copy(signers = setOf("a", "b"), pastSigners = emptySet()), 30900))
    // A certificate that cannot be read is never taken for a match.
    assertEquals("unknown-signer", UpdateRules.refusal(installed, next.copy(signers = emptySet(), pastSigners = emptySet()), 30900))
  }

  @Test fun aRotatedKeyWorksForwardsOnly() {
    val rotated = next.copy(signers = setOf("b"), pastSigners = setOf("a", "b"))
    assertNull(UpdateRules.refusal(installed, rotated, 30900))
    val onNewKey = installed.copy(signers = setOf("b"), pastSigners = setOf("a", "b"))
    assertEquals("wrong-signer", UpdateRules.refusal(onNewKey, next, 30900))
  }

  @Test fun androidTwelveAndTheInstallPermissionAreNeeded() {
    assertEquals("yes", UpdateRules.silent(31, true, null, app))
    assertEquals("yes", UpdateRules.silent(36, true, app, app))
    assertEquals("old-android", UpdateRules.silent(30, true, null, app))
    assertEquals("no-permission", UpdateRules.silent(36, false, null, app))
    assertEquals("other-owner", UpdateRules.silent(36, true, "com.example.store", app))
  }

  private val now = 1_000_000_000L
  private val plan = IdlePlan("/cache/update.apk", 30900, now + 3_600_000)
  private val quiet = IdleFacts(now, 30800, fileExists = true, silent = "yes", refusedVersion = 0, tries = 0,
    screenOn = false, inFront = false, working = false, notices = false, screenOpen = false)

  private fun check(step: IdleStep, reason: String, facts: IdleFacts, of: IdlePlan = plan) =
    assertEquals(IdleVerdict(step, reason), UpdateRules.idle(of, facts))

  @Test fun installsOnlyWhileNothingIsGoingOn() {
    check(IdleStep.INSTALL, "", quiet)
    check(IdleStep.WAIT, "screen-on", quiet.copy(screenOn = true))
    check(IdleStep.WAIT, "in-front", quiet.copy(inFront = true))
    check(IdleStep.WAIT, "working", quiet.copy(working = true))
    // An unread reminder would vanish with the update, though it can be swiped away.
    check(IdleStep.WAIT, "notices", quiet.copy(notices = true))
    check(IdleStep.WAIT, "screen-open", quiet.copy(screenOpen = true))
  }

  @Test fun givesUpInsteadOfTryingForever() {
    check(IdleStep.STOP, "installed", quiet.copy(installedVersion = 30900))
    check(IdleStep.STOP, "expired", quiet.copy(now = plan.expiresAt))
    check(IdleStep.STOP, "missing", quiet.copy(fileExists = false))
    check(IdleStep.STOP, "no-permission", quiet.copy(silent = "no-permission"))
    check(IdleStep.STOP, "needs-tap", quiet.copy(refusedVersion = 30900))
    check(IdleStep.INSTALL, "", quiet.copy(refusedVersion = 30800))
    check(IdleStep.INSTALL, "", quiet.copy(tries = 1))
    check(IdleStep.STOP, "tried", quiet.copy(tries = UpdateRules.MAX_TRIES))
  }

  @Test fun aScreenLeftOpenHoldsForDaysNotForEver() {
    val day = 24 * 60 * 60_000L
    assertTrue(UpdateRules.stillOpen(now, now))
    assertTrue(UpdateRules.stillOpen(now - 2 * day, now))
    // A clock set back leaves the time in the future.
    assertTrue(UpdateRules.stillOpen(now + day, now))
    assertFalse(UpdateRules.stillOpen(now - 4 * day, now))
    // Noted while the clock was far ahead.
    assertFalse(UpdateRules.stillOpen(now + day + 1, now))
    assertFalse(UpdateRules.stillOpen(now + 400 * day, now))
  }

  @Test fun keepsClearOfAlarms() {
    val at = { minutes: Int -> plan.copy(quietTimes = listOf(now + minutes * 60_000L)) }
    check(IdleStep.WAIT, "alarm-soon", quiet, at(2))
    check(IdleStep.WAIT, "alarm-soon", quiet, at(0))
    check(IdleStep.INSTALL, "", quiet, at(10))
    check(IdleStep.INSTALL, "", quiet, at(-2))
  }
}
