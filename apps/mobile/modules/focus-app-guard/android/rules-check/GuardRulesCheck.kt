package com.ggumtak.dayframe.focusguard

// The rule table of GuardRules.kt, case by case. Outside Gradle's source sets on purpose (no build or CI runs it);
// GuardRules has no Android in it, so plain kotlinc runs it from apps/mobile/modules/focus-app-guard/android:
//   kotlinc src/main/java/com/ggumtak/dayframe/focusguard/GuardRules.kt rules-check/GuardRulesCheck.kt \
//     -include-runtime -d /tmp/rules.jar && java -cp /tmp/rules.jar com.ggumtak.dayframe.focusguard.GuardRulesCheckKt

private var failures = 0
private fun check(name: String, actual: Any?, expected: Any?) {
  if (actual != expected) { failures++; println("FAIL $name: expected $expected, got $actual") } else println("ok   $name")
}

fun main() {
  val now = 1_000_000_000L
  val launcher = "com.sec.android.app.launcher"
  val exempt = setOf("com.ggumtak.dayframe", "android", "com.android.systemui", launcher, "com.samsung.android.honeyboard")
  val launchable = setOf(launcher, "com.anthropic.claude", "com.workout", "com.instagram.android", "com.android.chrome", "com.ggumtak.dayframe")
  val run = RunGuard(GuardRules.runArmedUntil(now - 60_000, now + 600_000), setOf("com.anthropic.claude") + exempt, "com.workout", launchable)
  val noRun = RunGuard(0L, emptySet(), null, emptySet())
  val idle = BlockList(setOf("com.instagram.android"), setOf("pomodoro", "morning"), 0L, "", 0L)
  fun input(pkg: String?, r: RunGuard = run, b: BlockList = idle, interactive: Boolean = true, locked: Boolean = false,
            settle: Long = 0L, last: String? = null, lastAt: Long = 0L, at: Long = now) =
    GuardInput(pkg, at, interactive, locked, settle, exempt, r, b, last, lastAt)

  // During a run.
  check("run: step app", GuardRules.decide(input("com.workout")), GuardDecision.ALLOW)
  check("run: allowed app (recents tap)", GuardRules.decide(input("com.anthropic.claude")), GuardDecision.ALLOW)
  check("run: disallowed app", GuardRules.decide(input("com.android.chrome")), GuardDecision.BLOCK)
  check("run: disallowed app, dialog not activity", GuardRules.decide(input("com.android.chrome")) { false }, GuardDecision.ALLOW)
  check("run: not launchable", GuardRules.decide(input("com.samsung.android.app.aodservice")), GuardDecision.ALLOW)
  check("run: launcher / recents", GuardRules.decide(input(launcher)), GuardDecision.ALLOW)
  check("run: systemui", GuardRules.decide(input("com.android.systemui")), GuardDecision.ALLOW)
  check("run: dayframe", GuardRules.decide(input("com.ggumtak.dayframe")), GuardDecision.ALLOW)
  check("run: keyguard up", GuardRules.decide(input("com.android.chrome", locked = true)), GuardDecision.IGNORE)
  check("run: screen off / AOD", GuardRules.decide(input("com.android.chrome", interactive = false)), GuardDecision.IGNORE)
  check("run: settling after unlock", GuardRules.decide(input("com.android.chrome", settle = now + 1)), GuardDecision.IGNORE)
  check("run: settled", GuardRules.decide(input("com.android.chrome", settle = now)), GuardDecision.BLOCK)
  check("run: repeat within debounce", GuardRules.decide(input("com.android.chrome", last = "com.android.chrome", lastAt = now - 200)), GuardDecision.IGNORE)
  check("run: repeat after debounce", GuardRules.decide(input("com.android.chrome", last = "com.android.chrome", lastAt = now - 1500)), GuardDecision.BLOCK)
  check("run: null package", GuardRules.decide(input(null)), GuardDecision.IGNORE)
  // A run left behind.
  check("run: timed step, alarm lost", GuardRules.decide(input("com.android.chrome", at = now + 600_000 + GuardRules.ALARM_GRACE_MS)), GuardDecision.ALLOW)
  check("run: timed step, alarm late but within grace", GuardRules.decide(input("com.android.chrome", at = now + 600_000 + 60_000)), GuardDecision.BLOCK)
  val untimed = run.copy(armedUntil = GuardRules.runArmedUntil(now, 0L))
  check("run: untimed step within cap", GuardRules.decide(input("com.android.chrome", r = untimed, at = now + 60_000)), GuardDecision.BLOCK)
  check("run: untimed step past cap", GuardRules.decide(input("com.android.chrome", r = untimed, at = now + GuardRules.UNTIMED_STEP_MS)), GuardDecision.ALLOW)
  check("runArmedUntil: no start", GuardRules.runArmedUntil(0L, 0L), 0L)
  // No run.
  check("idle: chosen app, nothing running", GuardRules.decide(input("com.instagram.android", r = noRun)), GuardDecision.ALLOW)
  check("idle: other app", GuardRules.decide(input("com.android.chrome", r = noRun)), GuardDecision.ALLOW)
  val pomodoro = idle.copy(focusUntil = now + 60_000)
  check("pomodoro: chosen app", GuardRules.decide(input("com.instagram.android", r = noRun, b = pomodoro)), GuardDecision.BLOCK)
  check("pomodoro: other app", GuardRules.decide(input("com.android.chrome", r = noRun, b = pomodoro)), GuardDecision.ALLOW)
  check("pomodoro: ended", GuardRules.decide(input("com.instagram.android", r = noRun, b = idle.copy(focusUntil = now - 1))), GuardDecision.ALLOW)
  check("pomodoro: scope off", GuardRules.decide(input("com.instagram.android", r = noRun, b = pomodoro.copy(scopes = setOf("morning")))), GuardDecision.ALLOW)
  val runner = idle.copy(routine = "morning", routineUntil = now + 60_000)
  check("runner routine: chosen app", GuardRules.decide(input("com.instagram.android", r = noRun, b = runner)), GuardDecision.BLOCK)
  check("runner routine: expired", GuardRules.decide(input("com.instagram.android", r = noRun, b = runner.copy(routineUntil = now))), GuardDecision.ALLOW)
  check("runner routine: scope not chosen", GuardRules.decide(input("com.instagram.android", r = noRun, b = runner.copy(routine = "evening"))), GuardDecision.ALLOW)
  // A run that is no longer armed falls back to the pomodoro list, as before when no run was active.
  check("stale run + pomodoro", GuardRules.decide(input("com.instagram.android", r = run.copy(armedUntil = now), b = pomodoro)), GuardDecision.BLOCK)
  // Day-long routine lock (오늘 루틴 완료까지 선택한 앱 차단 유지).
  val dayLock = idle.copy(scopes = emptySet(), dayBlockUntil = now + 60_000)
  check("day lock: chosen app blocked", GuardRules.judge(input("com.instagram.android", r = noRun, b = dayLock)), GuardVerdict(GuardDecision.BLOCK, "routines-pending"))
  check("day lock: non-chosen app allowed", GuardRules.decide(input("com.android.chrome", r = noRun, b = dayLock)), GuardDecision.ALLOW)
  check("day lock: expired allowed", GuardRules.decide(input("com.instagram.android", r = noRun, b = dayLock.copy(dayBlockUntil = now))), GuardDecision.ALLOW)
  check("day lock: active run takes precedence (disallowed)", GuardRules.judge(input("com.instagram.android", r = run, b = dayLock)), GuardVerdict(GuardDecision.BLOCK, "run-not-allowed"))
  check("day lock: active run takes precedence (allowed)", GuardRules.decide(input("com.anthropic.claude", r = run, b = dayLock.copy(apps = setOf("com.anthropic.claude")))), GuardDecision.ALLOW)
  check("day lock: pomodoro takes precedence", GuardRules.judge(input("com.instagram.android", r = noRun, b = pomodoro.copy(dayBlockUntil = now + 60_000))).reason, "pomodoro")
  // isActivity is only asked when the answer would be BLOCK.
  var asked = false
  GuardRules.decide(input("com.anthropic.claude")) { asked = true; true }
  check("isActivity not asked for allowed", asked, false)

  // Every routine app of the run is allowed for the whole run.
  val run2 = run.copy(stepApps = setOf("com.workout", "com.reading"), userAllowed = setOf("com.anthropic.claude"),
    launchable = launchable + setOf("com.reading", "com.sec.android.app.camera", "com.sec.android.gallery3d", "com.google.android.apps.drive"))
  check("run: later step's app", GuardRules.judge(input("com.reading", r = run2)).reason, "run-step-app")
  // Helpers.
  val helpers = Helpers(setOf("com.sec.android.app.camera", "com.sec.android.gallery3d"), setOf("com.android.chrome"))
  fun hin(pkg: String, last: String?, cls: String? = null) =
    input(pkg, r = run2).copy(helpers = helpers, lastApp = last, cls = cls, own = "com.ggumtak.dayframe")
  check("helper: camera from allowed app", GuardRules.judge(hin("com.sec.android.app.camera", "com.anthropic.claude")).reason, "run-helper")
  check("helper: camera from step app", GuardRules.judge(hin("com.sec.android.app.camera", "com.reading")).reason, "run-helper")
  check("helper: camera from Dayframe", GuardRules.judge(hin("com.sec.android.app.camera", "com.ggumtak.dayframe")).reason, "run-helper")
  check("helper: camera from launcher", GuardRules.decide(hin("com.sec.android.app.camera", launcher)), GuardDecision.BLOCK)
  check("helper: gallery with no app before", GuardRules.decide(hin("com.sec.android.gallery3d", null)), GuardDecision.BLOCK)
  check("custom tab from anywhere", GuardRules.judge(hin("com.android.chrome", launcher, "org.chromium.chrome.browser.customtabs.CustomTabActivity")).reason, "run-custom-tab")
  check("browser itself from allowed app", GuardRules.decide(hin("com.android.chrome", "com.anthropic.claude", "com.google.android.apps.chrome.Main")), GuardDecision.BLOCK)
  check("browser itself from launcher", GuardRules.decide(hin("com.android.chrome", launcher, "org.chromium.chrome.browser.ChromeTabbedActivity")), GuardDecision.BLOCK)
  check("not a helper from allowed app", GuardRules.decide(hin("com.google.android.apps.drive", "com.anthropic.claude")), GuardDecision.BLOCK)
  check("helpers outside a run: nothing", GuardRules.decide(hin("com.sec.android.app.camera", launcher).copy(run = noRun)), GuardDecision.ALLOW)

  // Notifications.
  val allowedN = setOf("com.anthropic.claude", "com.workout", "com.android.dialer")
  fun n(pkg: String, mode: QuietMode = QuietMode.HIDE, until: Long = now + 60_000, preexisting: Boolean = false,
        alertOnce: Boolean = false, ongoing: Boolean = false, clearable: Boolean = true, fgs: Boolean = false,
        category: String? = null, media: Boolean = false) =
    GuardRules.notice(NoticeInput(pkg, now, mode, until, preexisting, alertOnce, allowedN, "com.ggumtak.dayframe",
      ongoing, clearable, fgs, category, media))
  check("notice: disallowed app, routine or focus", n("com.kakao.talk").action, NoticeAction.REMOVE)
  check("notice: allowed app", n("com.anthropic.claude").reason, "allowed")
  check("notice: Dayframe", n("com.ggumtak.dayframe").reason, "system")
  check("notice: call", n("com.kakao.talk", category = "call").reason, "call-alarm")
  check("notice: alarm", n("com.kakao.talk", category = "alarm").reason, "call-alarm")
  check("notice: ongoing", n("com.kakao.talk", ongoing = true).reason, "ongoing")
  check("notice: not clearable", n("com.kakao.talk", clearable = false).reason, "ongoing")
  check("notice: foreground service", n("com.kakao.talk", fgs = true).reason, "ongoing")
  check("notice: media controls", n("com.spotify.music", media = true).reason, "media")
  check("notice: transport category", n("com.spotify.music", category = "transport").reason, "media")
  // An app that updates one notification per conversation: a new message in a conversation that was already in the
  // list when the stretch began alerts again, so it is removed; only a silent (alert-once) update is left.
  check("notice: alerting update of an older one", n("com.instagram.android", preexisting = true).action, NoticeAction.REMOVE)
  check("notice: silent update of an older one", n("com.instagram.android", preexisting = true, alertOnce = true).reason, "silent-update")
  check("notice: new one asking to alert once", n("com.instagram.android", alertOnce = true).action, NoticeAction.REMOVE)
  check("notice: nothing running", n("com.kakao.talk", until = now).reason, "not-quiet")
  check("notice: setting off", n("com.kakao.talk", mode = QuietMode.OFF).reason, "off")
  check("notice: dnd mode leaves it", n("com.kakao.talk", mode = QuietMode.DND).reason, "dnd")
  // Mirrors (허용 앱 알림만 받기 through Do Not Disturb).
  fun m(pkg: String, isMirror: Boolean = false, intercepted: Boolean = true, ongoing: Boolean = false, clearable: Boolean = true,
        fgs: Boolean = false, category: String? = null, media: Boolean = false, summary: Boolean = false, importance: Int = 4,
        alertOnce: Boolean = false, seen: Boolean = false) =
    GuardRules.mirror(MirrorInput(pkg, "com.ggumtak.dayframe", isMirror, allowedN + "com.ggumtak.dayframe", intercepted,
      ongoing, clearable, fgs, category, media, summary, importance, alertOnce, seen))
  check("mirror: allowed app, pop-up channel", m("com.anthropic.claude").action, MirrorAction.HIGH)
  check("mirror: allowed app, sound-only channel", m("com.anthropic.claude", importance = 3).action, MirrorAction.SOUND)
  check("mirror: allowed app, silent channel", m("com.anthropic.claude", importance = 2).reason, "quiet-channel")
  check("mirror: disallowed app stays silent", m("com.instagram.android").reason, "silenced")
  check("mirror: Dayframe's own alert is not mirrored", m("com.ggumtak.dayframe", isMirror = true).reason, "mirror")
  check("mirror: Dayframe reminder is mirrored", m("com.ggumtak.dayframe").action, MirrorAction.HIGH)
  check("mirror: not held back by DND", m("com.anthropic.claude", intercepted = false).reason, "not-held")
  check("mirror: group summary", m("com.anthropic.claude", summary = true).reason, "summary")
  check("mirror: ongoing", m("com.anthropic.claude", ongoing = true).reason, "ongoing")
  check("mirror: media", m("com.anthropic.claude", media = true).reason, "media")
  check("mirror: call", m("com.anthropic.claude", category = "call").reason, "call-alarm")
  check("mirror: alert-once update already alerted", m("com.anthropic.claude", alertOnce = true, seen = true).reason, "alert-once")
  check("mirror: alert-once first post", m("com.anthropic.claude", alertOnce = true).action, MirrorAction.HIGH)
  check("mirror: alerting update", m("com.anthropic.claude", seen = true).action, MirrorAction.HIGH)

  // 뽀모도로 phases, without alarms: walk the state machine phase by phase.
  fun walk(rounds: Int, rest: Long, phases: Int): List<String> {
    var resting = false
    var round = 1
    val seen = mutableListOf("focus1")
    repeat(phases) {
      val next = GuardRules.pomodoroNext(resting, round, rounds, rest, 0L)
      if (next.done) { seen += "done"; return seen }
      resting = next.resting
      round = next.round
      seen += (if (resting) "rest" else "focus") + round
    }
    return seen
  }
  check("pomodoro: 2 rounds", walk(2, 300, 10), listOf("focus1", "rest1", "focus2", "done"))
  check("pomodoro: 1 round", walk(1, 300, 10), listOf("focus1", "done"))
  check("pomodoro: 계속 keeps going", walk(0, 300, 4), listOf("focus1", "rest1", "focus2", "rest2", "focus3"))
  check("pomodoro: no break", walk(3, 0, 10), listOf("focus1", "focus2", "focus3", "done"))
  check("pomodoro: break to focus keeps no round", GuardRules.pomodoroNext(true, 1, 2, 300, 0L).keepRound, false)
  check("pomodoro: focus round kept", GuardRules.pomodoroNext(false, 1, 2, 300, 0L).keepRound, true)
  check("pomodoro: 계속 ends after the cap", GuardRules.pomodoroNext(false, 9, 0, 300, GuardRules.POMODORO_STEP_MS).done, true)
  check("pomodoro: a break never ends it", GuardRules.pomodoroNext(true, 9, 0, 300, GuardRules.POMODORO_STEP_MS).done, false)

  // A posted notification: through Do Not Disturb only when Dayframe turned it on.
  val hide = QuietMode.HIDE
  check("posted: Dayframe's DND, alerts may pass", GuardRules.posted(true, hide, dndOn = true, ours = true, mirrorReady = true), PostedRoute.MIRROR)
  check("posted: owner's own DND is left alone", GuardRules.posted(true, hide, dndOn = true, ours = false, mirrorReady = true), PostedRoute.OWNER_DND)
  check("posted: owner's DND, no alert channel", GuardRules.posted(true, hide, dndOn = true, ours = false, mirrorReady = false), PostedRoute.OWNER_DND)
  check("posted: Dayframe's DND, alerts may not pass", GuardRules.posted(true, hide, dndOn = true, ours = true, mirrorReady = false), PostedRoute.HIDE_RULES)
  check("posted: no DND (fallback)", GuardRules.posted(true, hide, dndOn = false, ours = false, mirrorReady = false), PostedRoute.HIDE_RULES)
  check("posted: not quiet", GuardRules.posted(false, hide, dndOn = true, ours = true, mirrorReady = true), PostedRoute.HIDE_RULES)
  check("posted: 전부 조용히", GuardRules.posted(true, QuietMode.DND, dndOn = true, ours = true, mirrorReady = false), PostedRoute.HIDE_RULES)
  check("posted: 끄기", GuardRules.posted(true, QuietMode.OFF, dndOn = true, ours = true, mirrorReady = true), PostedRoute.HIDE_RULES)
  // Switched mid-session.
  check("switch: to 전부 조용히", GuardRules.midSession(QuietMode.DND, mirror = false), MidSession(clearAlerts = true, restoreHidden = true))
  check("switch: to 허용 앱만, alerts pass", GuardRules.midSession(hide, mirror = true), MidSession(clearAlerts = false, restoreHidden = false))
  check("switch: to 허용 앱만, fallback", GuardRules.midSession(hide, mirror = false), MidSession(clearAlerts = true, restoreHidden = false))

  check("mode: unknown id is hide", QuietMode.of("x"), QuietMode.HIDE)
  check("mode: dnd id", QuietMode.of("dnd"), QuietMode.DND)
  println(if (failures == 0) "ALL OK" else "$failures FAILED")
  if (failures > 0) kotlin.system.exitProcess(1)
}
