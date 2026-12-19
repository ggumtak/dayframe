package com.ggumtak.dayframe.focusguard

import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Exercise the on-device format with the AtomicFile write replaced by a single byte-array swap. */
class PlanningStoreTest {
  private var disk: ByteArray? = null
  private fun open() = PlanningStore(disk) { disk = it }
  private val day = "2026-12-19"
  private val lease = PlanningLease(day, 1797649200000, 202000, 42, "alarm-42")
  private fun entry(status: String, at: String = "2026-12-18T20:01:00.000Z") =
    JSONObject().put("version", 1).put("date", day).put("at", at).put("status", status)

  @Test fun consentAndBootClaimAreAbsentUntilCommittedAndCanBeDetached() {
    val first = open()
    assertNull(first.config)
    assertNull(first.lastBoot)
    assertEquals(PlanningQuiet(), first.quiet)
    first.config = JSONObject().put("owner", "a").put("bootEnrolled", true)
    first.lastBoot = 42
    assertNull(open().config)
    first.commit()
    val loaded = open()
    assertEquals("a", loaded.config!!.getString("owner"))
    assertTrue(loaded.config!!.getBoolean("bootEnrolled"))
    assertEquals(BootAction.IGNORE, bootAction(true, loaded.lastBoot, 42, false, false, true, true))
    loaded.config = null
    loaded.lastBoot = null
    loaded.commit()
    assertNull(open().config)
    assertNull(open().lastBoot)
  }

  @Test fun authorizedDateSurvivesSameOwnerSyncOnlyWhileEnrolled() {
    fun config(owner: String, enabled: Boolean = true) = JSONObject().put("owner", owner)
      .put("quietEnrolled", enabled).put("quiet", true)
    val first = open()
    first.config = config("a").put("authorizedDate", day)
    first.quiet = PlanningQuiet(active = lease.copy(needsResume = true))
    first.commit()
    val loaded = open()
    assertTrue(loaded.quiet.active!!.needsResume)
    loaded.config = config("a")
    assertEquals(day, loaded.config!!.getString("authorizedDate"))
    loaded.config = config("b")
    assertFalse(loaded.config!!.has("authorizedDate"))
    loaded.config = config("a").put("authorizedDate", day)
    loaded.config = config("a", false)
    assertFalse(loaded.config!!.has("authorizedDate"))
  }

  @Test fun processDeathBetweenOutcomeAndFalsePreservesBothTheClaimAndSuppression() {
    val first = open()
    first.quiet = PlanningQuiet(ruleId = "mine", active = lease).suppress(day)
    first.record("a", entry("done"))
    first.commit()
    val resumed = open()
    assertEquals(first.quiet, resumed.quiet)
    assertEquals("done", resumed.pending("a").getJSONObject(day).getString("status"))
    assertEquals(0, resumed.pending("b").length())
    resumed.quiet = resumed.quiet.copy(active = null)
    resumed.commit()
    assertNull(open().quiet.active)
    assertEquals(day, open().quiet.releasedThrough)
    assertEquals(1, open().pending("a").length())
  }

  @Test fun staleAcknowledgementAndErasingAnotherOwnerNeverDiscardANewerCompletion() {
    val first = open()
    first.record("a", entry("skipped"))
    first.record("b", entry("done"))
    first.commit()
    val old = open().pending("a")
    val next = open()
    next.record("a", entry("done"))
    next.record("a", entry("skipped"))
    next.acknowledge("a", old)
    next.acknowledge("a", JSONObject().put(day, entry("done", "2026-12-18T20:02:00.000Z")))
    next.forget("b")
    next.commit()
    val loaded = open()
    assertEquals(0, loaded.pending("b").length())
    assertEquals("done", loaded.pending("a").getJSONObject(day).getString("status"))
    loaded.acknowledge("a", open().pending("a"))
    loaded.commit()
    assertEquals(0, open().pending("a").length())
  }

  @Test fun failedCommitAndUnknownVersionsCannotOverwritePreviousBytes() {
    val first = open()
    first.quiet = PlanningQuiet(ruleId = "mine", active = lease, releasePending = true)
    first.commit()
    val failed = PlanningStore(disk) { error("disk full") }
    failed.quiet = PlanningQuiet()
    assertThrows(IllegalStateException::class.java) { failed.commit() }
    assertEquals(first.quiet, open().quiet)
    disk = """{"version":2}""".toByteArray()
    assertThrows(IllegalArgumentException::class.java) { open() }
    assertEquals("""{"version":2}""", disk!!.toString(Charsets.UTF_8))
    disk = "{".toByteArray()
    assertThrows(JSONException::class.java) { open() }
  }
}
