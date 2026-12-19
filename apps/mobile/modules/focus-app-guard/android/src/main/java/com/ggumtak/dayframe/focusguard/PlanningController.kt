package com.ggumtak.dayframe.focusguard

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.annotation.RequiresApi
import com.ggumtak.dayframe.focusdnd.DayframeZenRule
import java.time.Instant
import java.time.ZoneId
import org.json.JSONObject

/** The only writer of the non-backed-up snapshot. Receivers never need React, SQLite or the network. */
internal object PlanningController {
  // Lifecycle callbacks must not block on the controller lock. A pause immediately invalidates
  // the opening, even while an asynchronous sync is arming its safety alarm.
  @Volatile internal var opening: PlanningOpening? = null

  private fun boot(app: Context) = runCatching {
    Settings.Global.getInt(app.contentResolver, Settings.Global.BOOT_COUNT).takeIf { it >= 0 }
  }.getOrNull()

  @RequiresApi(29)
  private fun window(store: PlanningStore, now: Long) = PlanningWindow.at(
    now, ZoneId.systemDefault(), store.config?.getInt("hour") ?: 0, store.config?.getInt("cutoff") ?: 0,
  )

  private fun reconcile(app: Context, store: PlanningStore, event: Intent? = null, request: PlanningOpening? = null): PlanningStatus {
    if (Build.VERSION.SDK_INT < 29) return PlanningStatus.OFF
    val now = System.currentTimeMillis()
    val config = store.config
    val wanted = config?.optBoolean("quietEnrolled") == true && config.getBoolean("quiet")
    if (!wanted && store.quiet.active == null && config == null) return PlanningStatus.OFF
    val token = if (event?.action == PlanningAlarms.END) event.getStringExtra(PlanningAlarms.TOKEN) else null
    val filterChanged = event?.action == NotificationManager.ACTION_INTERRUPTION_FILTER_CHANGED
    val foreground = if (filterChanged) opening else request
    val window = window(store, now)
    return PlanningCycle(PlanningAlarms(app, store)).reconcile(
      store.quiet, wanted, window, now, SystemClock.elapsedRealtime(), boot(app), token, filterChanged,
    ) {
      foreground != null && opening === foreground && BootLauncher.visible &&
        config?.optString("authorizedDate") == window.date && foreground.approved(config.getString("owner"), window.date) &&
        window.contains(System.currentTimeMillis())
    }
  }

  private fun response(app: Context, store: PlanningStore, owner: String, status: PlanningStatus): String {
    val device = PlanningAlarms(app, store)
    val config = store.config?.takeIf { it.getString("owner") == owner }
    return JSONObject()
      .put("status", status.name)
      .put("quietSupported", Build.VERSION.SDK_INT >= 29)
      .put("policyAccess", device.allowed())
      .put("exactAlarms", device.exact())
      .put("overlay", BootLauncher.overlay(app))
      .put("bootEnrolled", config?.optBoolean("bootEnrolled") == true)
      .put("quietEnrolled", config?.optBoolean("quietEnrolled") == true)
      .put("pending", store.pending(owner))
      .toString()
  }

  /** A replica update alone can never enroll a phone. Enrollment is a separate, local UI action. */
  @Synchronized
  fun sync(app: Context, raw: String): String {
    val input = JSONObject(raw)
    val owner = input.getString("owner")
    val consent = input.optString("consent")
    require(owner.isNotBlank() && consent in listOf("", "boot", "quiet", "removeBoot", "removeQuiet"))
    val store = PlanningStore(app)
    val before = store.config
    check(before == null || before.getString("owner") == owner)
    if (before == null && consent != "boot" && consent != "quiet") {
      return response(app, store, owner, reconcile(app, store))
    }
    // A previous account's failed release must keep its claim, but cannot block boot-only setup.
    if (before == null && reconcile(app, store) != PlanningStatus.RELEASE_PENDING) {
      store.quiet = PlanningQuiet(ruleId = store.quiet.ruleId)
    }
    fun enrolled(key: String, optIn: String, optOut: String) = when (consent) {
      optIn -> true
      optOut -> false
      else -> before?.optBoolean(key) == true
    }
    val config = JSONObject()
      .put("owner", owner)
      .put("bootEnrolled", enrolled("bootEnrolled", "boot", "removeBoot"))
      .put("quietEnrolled", enrolled("quietEnrolled", "quiet", "removeQuiet"))
      .put("open", input.getBoolean("openOnBoot"))
      .put("quiet", input.getBoolean("enabled") && input.getBoolean("quietUntilDone"))
      .put("hour", input.getInt("hour").also { require(it in 0..5) })
      .put("cutoff", input.getInt("cutoffMinutes").also { require(it in 0..1439) })
    for (key in listOf("bootTitle", "bootMessage", "bootChannel", "ruleName")) {
      config.put(key, input.getString(key).also { require(it.isNotBlank()) })
    }
    if (consent == "boot" || before?.optBoolean("open") != true) store.lastBoot = boot(app)
    if (!config.getBoolean("open") || !config.getBoolean("bootEnrolled")) BootLauncher.cancel(app)
    if (consent == "quiet" && store.quiet.active == null) {
      // Resolve the matching rule again on deliberate re-enrollment after deletion.
      store.quiet = store.quiet.copy(ruleId = null)
    }
    store.config = config
    var request: PlanningOpening? = null
    if (Build.VERSION.SDK_INT >= 29) {
      val foreground = opening
      val date = input.getString("date")
      val now = System.currentTimeMillis()
      val window = window(store, now)
      check(date == window.date)
      // Wait for a fresh signed-in snapshot. A later OTA can supply a habit log as settled
      // and omit requestStart until its history is ready. Resume alone never assumes "unfinished".
      if (input.getBoolean("settled")) {
        store.quiet = store.quiet.suppress(date)
      } else if (config.getBoolean("quietEnrolled") && config.getBoolean("quiet") && window.contains(now) && BootLauncher.visible &&
        foreground?.approve(owner, window, input.optBoolean("requestStart"), consent == "quiet") == true) {
        config.put("authorizedDate", date)
        request = foreground
      }
    }
    store.commit()
    return response(app, store, owner, reconcile(app, store, request = request))
  }

  @Synchronized
  fun finish(app: Context, owner: String, date: String, outcome: String, at: String): String {
    val store = PlanningStore(app)
    require(owner.isNotBlank() && outcome in listOf("done", "skipped", "release"))
    if (Build.VERSION.SDK_INT >= 29 && store.config != null) {
      check(store.config?.getString("owner") == owner)
      check(date == window(store, System.currentTimeMillis()).date)
      if (outcome != "release") {
        Instant.parse(at)
        store.record(owner, JSONObject().put("version", 1).put("date", date).put("status", outcome).put("at", at))
      }
      store.quiet = store.quiet.suppress(date)
      try {
        store.commit()
      } catch (failure: Throwable) {
        // Still honor the safety escape if storage is full. Do not report a saved outcome.
        runCatching { reconcile(app, store) }
        throw failure
      }
    }
    return response(app, store, owner, reconcile(app, store))
  }

  @Synchronized
  fun acknowledge(app: Context, owner: String, entries: String) {
    val store = PlanningStore(app)
    store.acknowledge(owner, JSONObject(entries))
    store.commit()
  }

  @Synchronized
  fun detach(app: Context, owner: String, erase: Boolean) {
    if (!PlanningStore.exists(app)) return
    val store = PlanningStore(app)
    val outgoing = store.config?.getString("owner") == owner
    if (erase) store.forget(owner)
    if (outgoing) {
      store.config = null
      store.lastBoot = null
      BootLauncher.cancel(app)
    }
    if (!outgoing && !erase) return
    store.commit()
    if (outgoing) {
      val alarms = PlanningAlarms(app, store)
      alarms.cancelStart()
      reconcile(app, store)
    }
  }

  /** No Activity is ever launched for an alarm, a package replacement, a resume or a filter change. */
  @Synchronized
  fun event(app: Context, event: Intent?): BootTicket? {
    val store = PlanningStore(app)
    val config = store.config
    if (config == null && store.quiet.active == null) return null
    var ticket: BootTicket? = null
    when (event?.action) {
      null -> { // a real foreground resume also consumes any delayed/replayed BOOT_COMPLETED
        BootLauncher.cancel(app)
        val current = boot(app)
        if (current != store.lastBoot) {
          store.lastBoot = current
          store.commit()
        }
      }
      Intent.ACTION_BOOT_COMPLETED -> {
        val current = boot(app)
        if (config != null && config.getBoolean("bootEnrolled") && config.getBoolean("open")) {
          val action = bootAction(true, store.lastBoot, current, BootLauncher.forceStopRecovery(app),
            BootLauncher.visible, BootLauncher.unlocked(app), BootLauncher.overlay(app))
          if (action != BootAction.IGNORE) {
            store.lastBoot = current
            store.commit()
            if (action != BootAction.CLAIM_ONLY) ticket = BootTicket(config.getString("owner"), checkNotNull(current), action)
          }
        }
      }
      NotificationManager.ACTION_AUTOMATIC_ZEN_RULE_STATUS_CHANGED -> {
        val id = event.getStringExtra(NotificationManager.EXTRA_AUTOMATIC_ZEN_RULE_ID) ?: return null
        if (id != store.quiet.ruleId) return null
        val status = event.getIntExtra(NotificationManager.EXTRA_AUTOMATIC_ZEN_RULE_STATUS, -1)
        val disabled = status == NotificationManager.AUTOMATIC_RULE_STATUS_DISABLED ||
          status == NotificationManager.AUTOMATIC_RULE_STATUS_REMOVED
        if (disabled || status == NotificationManager.AUTOMATIC_RULE_STATUS_DEACTIVATED) {
          if (disabled) config?.put("quietEnrolled", false)
          store.quiet.active?.let { store.quiet = store.quiet.suppress(it.date) }
          store.commit()
        }
      }
    }
    // A DND service failure must not prevent the independent boot action.
    runCatching { reconcile(app, store, event) }
      .onFailure { runCatching { GuardLog.mark(app, System.currentTimeMillis(), "PLANNING_RECONCILE_FAILED") } }
    return ticket
  }

  @Synchronized
  fun bootConfig(app: Context, ticket: BootTicket): JSONObject? {
    val store = PlanningStore(app)
    return store.config?.takeIf {
      store.lastBoot == ticket.boot && it.getString("owner") == ticket.owner && it.getBoolean("open") && it.getBoolean("bootEnrolled")
    }
  }

  @Synchronized
  fun planningActive(app: Context): Boolean = runCatching {
    if (Build.VERSION.SDK_INT < 29 || !PlanningStore.exists(app)) return false
    val id = PlanningStore(app).quiet.contributingId(
      System.currentTimeMillis(), SystemClock.elapsedRealtime(), boot(app),
    ) ?: return false
    val manager = app.getSystemService(NotificationManager::class.java) ?: return false
    DayframeZenRule(app, manager, DayframeZenRule.Kind.PLANNING).contributing(id)
  }.getOrDefault(false)
}
