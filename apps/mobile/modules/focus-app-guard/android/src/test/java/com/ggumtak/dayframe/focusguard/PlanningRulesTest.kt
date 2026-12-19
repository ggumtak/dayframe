package com.ggumtak.dayframe.focusguard

import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Test

class PlanningRulesTest {
  private val now = Instant.parse("2026-12-19T00:00:00Z").toEpochMilli()
  private val seoul = ZoneId.of("Asia/Seoul")
  private val today = PlanningWindow.at(now, seoul, 4, 720)
  private val time = 100_000L
  private val hour = 3600_000L

  private class Fake : PlanningDevice {
    var state = PlanningQuiet()
    var endWorks = true
    var granted = true
    var otherDnd = false
    var valid = true
    var allowActivation = true
    var allowRelease = true
    var writesWork = true
    var legacyStart = true
    var alarm: PlanningLease? = null
    val events = mutableListOf<String>()
    override fun save(state: PlanningQuiet) {
      check(writesWork) { "disk full" }
      this.state = state
      events += "save"
    }
    override fun cancelStart() { legacyStart = false }
    override fun endAt(lease: PlanningLease): Boolean {
      events += "schedule"
      if (endWorks) alarm = lease
      return endWorks
    }
    override fun cancelEnd() { alarm = null }
    override fun allowed() = granted
    override fun dndOff() = !otherDnd
    override fun resolveRule(previous: String?) = if (valid) "owned" else null
    override fun setActive(id: String, active: Boolean): Boolean {
      assertEquals("owned", id)
      if (active) {
        assertNotNull(alarm)
        assertEquals(state.active, alarm)
      }
      events += if (active) "on" else "off"
      return if (active) allowActivation else allowRelease
    }
  }

  private val os = Fake()
  private fun step(
    wall: Long = now, uptime: Long = time, boot: Int = 3, wanted: Boolean = true,
    token: String? = null, filter: Boolean = false, window: PlanningWindow = today,
    foreground: Boolean = true,
  ) = PlanningCycle(os).reconcile(os.state, wanted, window, wall, uptime, boot, token, filter) { foreground }

  @Test fun onlyARealOpeningTodayOrForegroundEnrollmentCanApproveTheOwner() {
    val opened = PlanningOpening(today.start - 1)
    assertFalse(opened.approve("a", today, requested = true, enrolling = false))
    assertFalse(opened.approve("a", today, requested = false, enrolling = true))
    assertTrue(opened.approve("a", today, requested = true, enrolling = true))
    assertTrue(opened.approved("a", today.date))
    assertFalse(opened.approved("b", today.date))
    assertFalse(opened.approved("a", "2026-12-20"))
    val resumed = PlanningOpening(now)
    assertFalse(resumed.approved("a", today.date))
    assertFalse(resumed.approve("a", today, requested = false, enrolling = false))
    assertTrue(resumed.approve("a", today, requested = true, enrolling = false))
  }

  @Test fun overnightAndRebootBeforeOpeningCannotStartEvenOnAFilterChange() {
    assertEquals(PlanningStatus.OFF, step(foreground = false))
    assertFalse(os.legacyStart)
    assertEquals(PlanningStatus.OFF, step(boot = 4, foreground = false))
    assertEquals(PlanningStatus.OFF, step(boot = 4, filter = true, foreground = false))
    assertTrue(os.events.isEmpty())
    assertNull(os.alarm)
    assertEquals(PlanningStatus.ACTIVE, step(boot = 4))
  }

  @Test fun backgroundReconcilesAnAuthorizedLeaseAndEndSuppressesRepeatedOpens() {
    step()
    val original = os.alarm!!
    assertEquals(PlanningStatus.ACTIVE, step(foreground = false))
    assertEquals(PlanningStatus.ACTIVE, step())
    assertEquals(original, os.alarm)
    assertEquals(PlanningStatus.RELEASED, step(token = original.token, foreground = false))
    assertEquals(PlanningStatus.RELEASED, step())
    assertNull(os.alarm)
    assertEquals(1, os.events.count { it == "on" })
    assertEquals(1, os.events.count { it == "off" })
  }

  @Test fun sleepingThroughRolloverReleasesTheOldLeaseWithoutStartingAnother() {
    step()
    val next = PlanningWindow.at(today.next, seoul, 4, 720)
    assertEquals(PlanningStatus.OFF, step(wall = today.next, window = next, foreground = false))
    assertNull(os.alarm)
    assertEquals(today.date, os.state.releasedThrough)
    assertEquals(1, os.events.count { it == "on" })
    assertEquals(PlanningStatus.ACTIVE, step(wall = today.next, window = next))
  }

  @Test fun losingForegroundDuringAlarmSetupCannotMuteOrSuppressALaterResume() {
    var checks = 0
    assertEquals(PlanningStatus.OFF, PlanningCycle(os).reconcile(os.state, true, today, now, time, 3) { ++checks == 1 })
    assertNull(os.state.active)
    assertNull(os.alarm)
    assertFalse(os.events.contains("on"))
    assertEquals(PlanningStatus.ACTIVE, step())
  }

  @Test fun optInAndDuplicateBootNeverOpen() {
    fun action(old: Int?, new: Int?, enabled: Boolean = true) =
      bootAction(enabled, old, new, false, false, true, true)
    assertEquals(BootAction.IGNORE, action(3, 4, false))
    assertEquals(BootAction.IGNORE, action(3, 3))
    assertEquals(BootAction.IGNORE, action(3, null))
    assertEquals(BootAction.CLAIM_ONLY, action(null, 4))
    assertEquals(BootAction.CLAIM_ONLY, action(7, 4))
    assertEquals(BootAction.OPEN, action(3, 4))
  }

  @Test fun recoveryAndForegroundConsumeTheBootWithoutNotification() {
    assertEquals(BootAction.CLAIM_ONLY, bootAction(true, 3, 4, true, false, true, true))
    assertEquals(BootAction.CLAIM_ONLY, bootAction(true, 3, 4, false, true, true, true))
  }

  @Test fun missingOverlayOrRelockedDeviceUsesOneFallback() {
    assertEquals(BootAction.NOTIFY, bootAction(true, 3, 4, false, false, true, false))
    assertEquals(BootAction.NOTIFY, bootAction(true, 3, 4, false, false, false, true))
  }

  @Test fun logicalDayBoundariesAndCutoff() {
    assertEquals("2026-12-19", today.date)
    assertEquals("2026-12-18", PlanningWindow.at(today.start - 1, seoul, 4, 720).date)
    assertFalse(today.contains(today.start - 1))
    assertTrue(today.contains(today.start))
    assertTrue(today.contains(today.end - 1))
    assertFalse(today.contains(today.end))
    assertEquals(now + 3 * hour, today.end)
    assertFalse(PlanningWindow.at(now, seoul, 4, 180).contains(now))
    assertEquals(12 * hour, PlanningWindow.at(now, seoul, 4, 1439).end - today.start)
  }

  @Test fun daylightSavingDaysFollowLocalCalendarWithElapsedCap() {
    val zone = ZoneId.of("America/New_York")
    fun window(day: String, start: Int) = PlanningWindow.at(Instant.parse(day + "T12:00:00Z").toEpochMilli(), zone, start, 1439)
    val spring = window("2026-03-08", 0)
    val fall = window("2026-11-01", 0)
    assertEquals(23 * hour, spring.next - spring.start)
    assertEquals(25 * hour, fall.next - fall.start)
    assertEquals(12 * hour, fall.end - fall.start)
    assertEquals(Instant.parse("2026-03-08T07:00:00Z").toEpochMilli(), window("2026-03-08", 2).start)
    assertEquals(Instant.parse("2026-11-01T05:00:00Z").toEpochMilli(), window("2026-11-01", 1).start)
    val afterGap = Instant.parse("2026-03-08T07:10:00Z").toEpochMilli()
    assertFalse(PlanningWindow.at(afterGap, zone, 3, 150).contains(afterGap))
  }

  @Test fun noGrantNoRuleOrNoExactAlarmsNeverMutes() {
    os.granted = false
    assertEquals(PlanningStatus.NO_ACCESS, step())
    os.granted = true
    os.valid = false
    assertEquals(PlanningStatus.RULE_UNAVAILABLE, step())
    os.valid = true
    os.endWorks = false
    assertEquals(PlanningStatus.NO_ALARM, step())
    assertFalse(os.events.contains("on"))
    assertNull(os.state.active)
  }

  @Test fun durableClaimAndEndBeforeActivationAndNoDuplicateTrue() {
    assertEquals(PlanningStatus.ACTIVE, step())
    assertEquals(listOf("save", "schedule", "save", "on"), os.events)
    assertFalse(os.legacyStart)
    assertEquals(time + 3 * hour, os.alarm?.elapsed)
    step()
    assertEquals(1, os.events.count { it == "on" })
  }

  @Test fun sleepModeFirstThenItsOwnRelease() {
    os.otherDnd = true
    assertEquals(PlanningStatus.WAITING, step())
    assertTrue(os.events.isEmpty())
    os.otherDnd = false
    assertEquals(PlanningStatus.OFF, step(filter = true, foreground = false))
    assertTrue(os.events.isEmpty())
    assertEquals(PlanningStatus.ACTIVE, step(filter = true))
    os.otherDnd = true
    os.state = os.state.suppress(today.date)
    assertEquals(PlanningStatus.RELEASED, step())
    assertTrue(os.otherDnd)
    assertNull(os.alarm)
    assertEquals(1, os.events.count { it == "off" })
  }

  @Test fun completionDuringAnotherModeNeverArmsAfterItEnds() {
    os.otherDnd = true
    step()
    os.state = os.state.suppress(today.date)
    os.otherDnd = false
    assertEquals(PlanningStatus.RELEASED, step(filter = true))
    assertTrue(os.events.isEmpty())
  }

  @Test fun manualDismissalStaysOffThroughReboot() {
    step()
    assertEquals(PlanningStatus.RELEASED, step(filter = true))
    assertEquals(PlanningStatus.RELEASED, step(boot = 4))
    assertEquals(1, os.events.count { it == "on" })
  }

  @Test fun noAppOpenAndStaleAlarmCannotEndTheNewDay() {
    step()
    val old = os.alarm!!.token
    assertEquals(PlanningStatus.OUTSIDE_WINDOW, step(wall = today.end, token = old))
    assertNull(os.alarm)
    val tomorrow = PlanningWindow.at(today.next, seoul, 4, 720)
    assertEquals(PlanningStatus.ACTIVE, step(wall = today.next, window = tomorrow))
    assertEquals(PlanningStatus.ACTIVE, step(wall = today.next, window = tomorrow, token = old))
    assertNotEquals(old, os.alarm?.token)
  }

  @Test fun rebootRebuildsOnlyRemainingTime() {
    step()
    os.alarm = null
    assertEquals(PlanningStatus.OFF, step(wall = now + hour, uptime = 3000, boot = 4, foreground = false))
    assertEquals(1, os.events.count { it == "on" })
    assertTrue(os.state.active!!.needsResume)
    assertNull(os.state.contributingId(now + hour, 3000, 4))
    assertEquals(PlanningStatus.ACTIVE, step(wall = now + hour, uptime = 3000, boot = 4))
    assertEquals(2, os.events.count { it == "on" })
    assertEquals(3000 + 2 * hour, os.alarm?.elapsed)
    assertEquals(today.end, os.alarm?.deadline)
    assertEquals(PlanningStatus.OUTSIDE_WINDOW, step(wall = today.end, uptime = 4000, boot = 5))
    assertNull(os.alarm)
  }

  @Test fun clockRollbackAndCutoffEditsCannotExtendAnActiveLease() {
    step()
    val initial = os.alarm!!
    step(wall = now - hour, uptime = time + hour, window = PlanningWindow.at(now, seoul, 4, 900))
    assertEquals(initial.elapsed, os.alarm?.elapsed)
    assertEquals(initial.deadline, os.alarm?.deadline)
    assertEquals(PlanningStatus.RELEASED, step(wall = now, uptime = initial.elapsed))
  }

  @Test fun failedActivationIsCleanedUpAndDoesNotLoop() {
    os.allowActivation = false
    assertEquals(PlanningStatus.RULE_UNAVAILABLE, step())
    assertNull(os.alarm)
    assertEquals(PlanningStatus.RELEASED, step())
  }

  @Test fun accessLostKeepsClaimAndAlarmUntilReleaseSucceeds() {
    step()
    os.granted = false
    assertEquals(PlanningStatus.RELEASE_PENDING, step(wanted = false))
    assertTrue(os.state.releasePending)
    assertNotNull(os.alarm)
    os.granted = true
    os.allowRelease = false
    assertEquals(PlanningStatus.RELEASE_PENDING, step())
    os.allowRelease = true
    assertEquals(PlanningStatus.RELEASED, step())
    assertNull(os.alarm)
    assertNull(os.state.active)
  }

  @Test fun alarmRevocationAndDisableOnlyReleaseOwnedRule() {
    step()
    os.endWorks = false
    assertEquals(PlanningStatus.NO_ALARM, step())
    assertNull(os.alarm)
    assertEquals(PlanningStatus.OFF, step(wanted = false))
    assertFalse(os.legacyStart)
    assertEquals(1, os.events.count { it == "off" })
  }

  @Test fun staleAndReleasingClaimsCannotAuthorizeFocusOverlap() {
    step()
    val state = os.state
    assertEquals("owned", state.contributingId(now, time, 3))
    assertNull(state.contributingId(now, time, null))
    assertNull(state.contributingId(now, time, 4))
    assertNull(state.contributingId(today.end, time, 3))
    assertNull(state.contributingId(now, os.alarm!!.elapsed, 3))
    assertNull(state.suppress(today.date).contributingId(now, time, 3))
    assertNull(state.copy(releasePending = true).contributingId(now, time, 3))
  }

  @Test fun failedDiskWriteBlocksActivationButNeverBlocksSafetyOff() {
    os.writesWork = false
    assertThrows(IllegalStateException::class.java) { step() }
    assertFalse(os.events.contains("on"))
    os.writesWork = true
    step()
    val token = os.alarm!!.token
    os.writesWork = false
    assertThrows(IllegalStateException::class.java) { step(wall = today.end, token = token) }
    assertEquals("off", os.events.last())
    os.writesWork = true
    assertEquals(PlanningStatus.OUTSIDE_WINDOW, step(wall = today.end))
    assertNull(os.state.active)
  }

  @Test fun earlierCutoffShortensBothClocksAndKeepsTheOriginalToken() {
    step()
    val token = os.alarm!!.token
    val sooner = PlanningWindow.at(now, seoul, 4, 600)
    step(window = sooner)
    assertEquals(token, os.alarm?.token)
    assertEquals(now + hour, os.alarm?.deadline)
    assertEquals(time + hour, os.alarm?.elapsed)
    assertEquals(PlanningStatus.RELEASED, step(wall = now + hour))
    assertNull(os.state.active)
  }

  @Test fun disablingAndDeletingTheRuleCannotTriggerAnotherActivation() {
    step()
    os.valid = false
    assertEquals(PlanningStatus.RULE_UNAVAILABLE, step())
    assertEquals(PlanningStatus.OFF, step(wanted = false))
    assertFalse(os.legacyStart)
    assertNull(os.alarm)
    os.valid = true
    assertEquals(PlanningStatus.RELEASED, step())
    assertEquals(1, os.events.count { it == "on" })
    assertEquals(1, os.events.count { it == "off" })
  }
}
