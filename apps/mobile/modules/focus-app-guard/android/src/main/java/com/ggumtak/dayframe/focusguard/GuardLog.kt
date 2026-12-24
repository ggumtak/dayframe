package com.ggumtak.dayframe.focusguard

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * The guard's last few decisions, so a wrong bounce can be told apart from a meant one on the phone itself
 * (설정 > 데이터 > 오류 기록 복사). Kept in memory and saved whenever an app is sent home, which is rare.
 * Package names only: nothing on screen is read.
 */
internal object GuardLog {
  private const val MAX = 80
  private const val KEY = "decisions"
  private const val REPEAT_MS = 2_000L

  private val entries = ArrayDeque<JSONObject>()
  private var loaded = false

  private fun load(context: Context) {
    if (loaded) return
    loaded = true
    runCatching {
      val saved = JSONArray(guardPrefs(context).getString(KEY, "[]") ?: "[]")
      for (i in 0 until saved.length()) entries.addLast(saved.getJSONObject(i))
    }
  }

  /** One window change and what was done with it. A burst of the same verdict for the same app is kept once. */
  @Synchronized
  fun decision(context: Context, now: Long, pkg: String, cls: String?, verdict: GuardVerdict, allowed: Int) {
    load(context)
    val last = entries.lastOrNull()
    if (last != null && last.optString("p") == pkg && last.optString("r") == verdict.reason
      && now - last.optLong("t") in 0 until REPEAT_MS) return
    val entry = JSONObject().put("t", now).put("p", pkg).put("d", verdict.decision.name).put("r", verdict.reason)
      .put("a", allowed)
    cls?.substringAfterLast('.')?.takeIf { it.isNotEmpty() }?.let { entry.put("c", it) }
    add(context, entry, persist = verdict.decision == GuardDecision.BLOCK)
  }

  /**
   * A notification was posted: what was done with it (removed / cancel-failed / keep-failed / dnd / kept) and why. Package, action
   * and rule only, never its content. Saved, so it outlives the app being stopped before the log is copied.
   */
  @Synchronized
  fun notification(
    context: Context, now: Long, pkg: String, action: String, reason: String,
    /** Held back by Do Not Disturb (`Ranking.matchesInterruptionFilter()` false); null: unknown. */
    intercepted: Boolean? = null,
    /** `Ranking.getSuppressedVisualEffects()`: what Android hides of it; null: unknown. */
    effects: Int? = null,
  ) {
    load(context)
    val last = entries.lastOrNull()
    if (last != null && last.optString("p") == pkg && last.optString("n") == action && last.optString("r") == reason
      && now - last.optLong("t") in 0 until REPEAT_MS) return
    val entry = JSONObject().put("t", now).put("p", pkg).put("n", action).put("r", reason)
    intercepted?.let { entry.put("i", it) }
    effects?.let { entry.put("v", it) }
    add(context, entry, persist = true)
  }

  /** Something happened: the screen, notification access, a quiet stretch beginning or ending. Saved. */
  @Synchronized
  fun mark(context: Context, now: Long, what: String) {
    load(context)
    add(context, JSONObject().put("t", now).put("m", what), persist = true)
  }

  private fun add(context: Context, entry: JSONObject, persist: Boolean) {
    entries.addLast(entry)
    while (entries.size > MAX) entries.removeFirst()
    if (persist) guardPrefs(context).edit().putString(KEY, JSONArray(entries.toList()).toString()).apply()
  }

  /**
   * `{ now, service, run: { active, armed, armedUntil, stepApp, allowed, launchable, stepApps },
   * quiet: { mode, until, focusUntil, dnd, hidden, common }, block, events }`.
   */
  @Synchronized
  fun json(context: Context): String {
    load(context)
    val now = System.currentTimeMillis()
    val prefs = guardPrefs(context)
    val run = RoutineEngine.guard(context)
    return JSONObject()
      .put("now", now)
      .put("service", FocusGuardService.instance != null)
      .put("listener", JSONObject()
        .put("enabled", runCatching {
          androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)
        }.getOrDefault(false))
        .put("connected", RoutineNotificationListener.connected()))
      .put("run", JSONObject()
        .put("active", RoutineEngine.isActive(context))
        .put("armed", now < run.armedUntil)
        .put("armedUntil", run.armedUntil)
        .put("stepApp", run.stepApp ?: "")
        .put("allowed", JSONArray(run.allowed.sorted()))
        .put("launchable", run.launchable.size)
        .put("stepApps", JSONArray(run.stepApps.sorted())))
      .put("quiet", JSONObject()
        .put("mode", QuietController.mode(context).id)
        .put("status", QuietController.status(context))
        .put("until", QuietController.quietUntil(context, now))
        .put("focusUntil", QuietController.focusUntil(context))
        .put("dnd", QuietController.dndEngaged(context))
        .put("hidden", QuietController.hiddenCount(context))
        .put("common", JSONArray(RoutineEngine.common(context).sorted())))
      .put("block", JSONObject()
        .put("apps", JSONArray(prefs.getStringSet("apps", emptySet()).orEmpty().sorted()))
        .put("scopes", JSONArray(prefs.getStringSet("scopes", emptySet()).orEmpty().sorted()))
        .put("focusUntil", prefs.getLong("until", 0L))
        .put("routine", FocusGuardService.routine)
        .put("routineUntil", FocusGuardService.routineUntil))
      .put("events", JSONArray(entries.toList()))
      .toString()
  }
}
