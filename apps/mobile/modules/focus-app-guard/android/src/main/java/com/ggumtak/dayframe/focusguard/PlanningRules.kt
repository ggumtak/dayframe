package com.ggumtak.dayframe.focusguard

import androidx.annotation.RequiresApi
import java.time.Instant
import java.time.ZoneId

/** Only the planning rule uses this clock. No dependency on habits, Focus or the React process. */
internal data class PlanningWindow(val date: String, val start: Long, val end: Long, val next: Long) {
  fun contains(now: Long) = now >= start && now < end

  companion object {
    const val MAX_MS = 12 * 60 * 60 * 1000L

    // Mirrors packages/shared/planning.ts and dayMath.ts, including gaps and overlaps.
    @RequiresApi(26)
    fun at(now: Long, zone: ZoneId, hour: Int, cutoff: Int): PlanningWindow {
      require(hour in 0..5 && cutoff in 0..1439)
      val local = Instant.ofEpochMilli(now).atZone(zone)
      val day = local.toLocalDate().minusDays(if (local.hour < hour) 1 else 0)
      val start = day.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()
      val next = day.plusDays(1).atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()
      val end = if (cutoff <= hour * 60) start
        else day.atTime(cutoff / 60, cutoff % 60).atZone(zone).toInstant().toEpochMilli()
      return PlanningWindow(day.toString(), start, minOf(end, start + MAX_MS, next).coerceAtLeast(start), next)
    }
  }
}

internal enum class BootAction { IGNORE, CLAIM_ONLY, NOTIFY, OPEN }

internal fun bootAction(
  enabled: Boolean, lastBoot: Int?, boot: Int?, recovering: Boolean, visible: Boolean, unlocked: Boolean, overlay: Boolean,
): BootAction = when {
  !enabled || boot == null || boot == lastBoot -> BootAction.IGNORE
  lastBoot == null || boot < lastBoot || recovering || visible -> BootAction.CLAIM_ONLY
  !unlocked || !overlay -> BootAction.NOTIFY
  else -> BootAction.OPEN
}

/** One actual Activity resume. Neither a saved authorization nor a broadcast can recreate it. */
internal class PlanningOpening(private val at: Long) {
  private var waiting: Pair<String, String>? = null

  fun approve(owner: String, window: PlanningWindow, requested: Boolean, enrolling: Boolean): Boolean {
    if (!requested || (!enrolling && !window.contains(at))) return false
    waiting = owner to window.date
    return true
  }

  fun approved(owner: String, date: String) = waiting == (owner to date)
}

/** The elapsed deadline prevents a wall-clock rollback extending quiet. Elapsed time resets at boot. */
internal data class PlanningLease(
  val date: String, val deadline: Long, val elapsed: Long, val boot: Int?,
  // Correlation only, for an immutable alarm to a private receiver. No entropy dependency during boot.
  val token: String = "$date:$boot:${System.nanoTime()}",
  // After reboot the alarm must be restored even if Android dropped the condition.
  val needsResume: Boolean = false,
)

internal data class PlanningQuiet(
  val ruleId: String? = null,
  val releasedThrough: String = "",
  val active: PlanningLease? = null,
  val releasePending: Boolean = false,
) {
  fun suppress(day: String) = copy(releasedThrough = maxOf(releasedThrough, day))

  /** Focus must also check the rule's actual identity and state with NotificationManager. */
  fun contributingId(now: Long, elapsed: Long, boot: Int?): String? {
    val lease = active ?: return null
    return ruleId?.takeIf {
      !releasePending && !lease.needsResume && lease.date > releasedThrough && boot != null && lease.boot == boot &&
        now < lease.deadline && elapsed < lease.elapsed
    }
  }
}

internal enum class PlanningStatus {
  OFF, OUTSIDE_WINDOW, RELEASED, WAITING, ACTIVE, NO_ACCESS, NO_ALARM, RULE_UNAVAILABLE, RELEASE_PENDING
}

/** All system calls are made while holding the controller's lock. A failed write must throw. */
internal interface PlanningDevice {
  fun save(state: PlanningQuiet)
  fun cancelStart()
  fun endAt(lease: PlanningLease): Boolean
  fun cancelEnd()
  fun allowed(): Boolean
  fun dndOff(): Boolean
  fun resolveRule(previous: String?): String?
  fun setActive(id: String, active: Boolean): Boolean
}

internal class PlanningCycle(private val device: PlanningDevice) {
  // The durable claim precedes TRUE. Keep both the claim and its alarm until FALSE succeeds.
  private fun release(state: PlanningQuiet): PlanningQuiet {
    val active = state.active ?: return state
    val pending = state.suppress(active.date).copy(releasePending = true)
    // Full storage must never stop the cutoff from asking Android to release the rule.
    // The original active claim remains recoverable until the final save succeeds.
    val persisted = runCatching { if (pending != state) device.save(pending) }
    if (!device.allowed() || state.ruleId == null || !device.setActive(state.ruleId, false)) {
      persisted.getOrThrow()
      return pending
    }
    val released = pending.copy(active = null, releasePending = false)
    device.save(released)
    device.cancelEnd()
    return released
  }

  fun reconcile(
    prior: PlanningQuiet, wanted: Boolean, window: PlanningWindow, now: Long, elapsed: Long, boot: Int?,
    expiredToken: String? = null, filterChanged: Boolean = false, canStart: () -> Boolean = { false },
  ): PlanningStatus {
    device.cancelStart()
    var state = prior
    val active = state.active
    val permitted = wanted && device.allowed()
    val inWindow = window.contains(now)
    val sameBoot = active != null && active.boot == boot
    if (active != null) {
      val expired = expiredToken == active.token || now >= active.deadline || (sameBoot && elapsed >= active.elapsed)
      val overridden = filterChanged && sameBoot && !active.needsResume && permitted && device.dndOff()
      if (expired || overridden || !permitted || !inWindow || active.date != window.date ||
        state.releasePending || state.releasedThrough >= active.date) {
        state = release(state)
        if (state.releasePending) return PlanningStatus.RELEASE_PENDING
      }
    }
    if (!wanted) return PlanningStatus.OFF
    if (!permitted) return PlanningStatus.NO_ACCESS
    if (!inWindow) return PlanningStatus.OUTSIDE_WINDOW
    if (state.releasedThrough >= window.date) return PlanningStatus.RELEASED

    val running = state.active
    // Only the current foreground opening can start, including after another mode ends.
    if (running == null && !canStart()) return PlanningStatus.OFF
    if (running == null && !device.dndOff()) return PlanningStatus.WAITING
    val rule = device.resolveRule(state.ruleId)
    if (rule == null) {
      if (running != null && release(state).releasePending) return PlanningStatus.RELEASE_PENDING
      return PlanningStatus.RULE_UNAVAILABLE
    }
    if (rule != state.ruleId) {
      state = state.copy(ruleId = rule)
      device.save(state)
    }

    // Reconciliation may shorten an active window, never lengthen it.
    val until = minOf(window.end, running?.deadline ?: Long.MAX_VALUE)
    val limit = minOf(elapsed + (until - now), if (sameBoot && running != null) running.elapsed else Long.MAX_VALUE)
    val restore = running != null && (running.needsResume || (!sameBoot && device.dndOff()))
    val defer = restore && (!canStart() || !device.dndOff())
    val lease = running?.copy(deadline = until, elapsed = limit, boot = boot, needsResume = defer)
      ?: PlanningLease(window.date, until, limit, boot)
    if (!device.endAt(lease)) {
      if (running != null && release(state).releasePending) return PlanningStatus.RELEASE_PENDING
      return PlanningStatus.NO_ALARM
    }
    if (running != lease) {
      state = state.copy(active = lease)
      device.save(state)
    }
    if (defer) return if (canStart()) PlanningStatus.WAITING else PlanningStatus.OFF
    if (running == null || restore) {
      // Recheck after disk and alarm I/O. Never assert TRUE on a background recovery.
      if (!device.dndOff() || !canStart()) {
        device.save(state.copy(active = if (restore) lease.copy(needsResume = true) else null))
        if (!restore) device.cancelEnd()
        return if (canStart()) PlanningStatus.WAITING else PlanningStatus.OFF
      }
      if (!device.setActive(rule, true)) {
        if (release(state).releasePending) return PlanningStatus.RELEASE_PENDING
        return PlanningStatus.RULE_UNAVAILABLE
      }
    }
    return PlanningStatus.ACTIVE
  }
}
