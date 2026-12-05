package com.ggumtak.dayframe.focusguard

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.InputMethodManager
import androidx.core.content.ContextCompat

internal fun guardPrefs(context: Context): SharedPreferences =
  context.getSharedPreferences("focus-app-guard", Context.MODE_PRIVATE)

/**
 * Sends the owner home when an app that is closed right now comes to the front (`GuardRules` has the whole table).
 * Leaves the phone alone while the screen is off or locked and while it settles after being turned on or unlocked,
 * then looks once at the app that settled in front, so turning the screen off and on or switching apps through
 * the lock screen, a lock-screen app or the recents view never sends an allowed app home on its own.
 */
class FocusGuardService : AccessibilityService(), SharedPreferences.OnSharedPreferenceChangeListener {
  companion object {
    // The habit runner's routine; it belongs to the open runner and is discarded if its process ends.
    @Volatile internal var routine = ""
      private set
    @Volatile internal var routineUntil = 0L
      private set

    /** The connected service, which may open an app while Dayframe is not in front. */
    @Volatile internal var instance: FocusGuardService? = null

    /** The habit runner shows a routine (`""`: none). Kept for a few hours at most, should it never say it ended. */
    internal fun showRoutine(group: String) {
      routine = group
      routineUntil = if (group.isEmpty()) 0L else System.currentTimeMillis() + GuardRules.ROUTINE_SCOPE_MS
    }

    /** A routine run began, moved on or ended: listen to every app during one, to the chosen few otherwise. */
    internal fun refresh() {
      instance?.updateFilter()
      dismissBlock()
    }

    /** Takes the block screen away (a run moved on, ended, or stopped being armed). Any thread. */
    internal fun dismissBlock() {
      val service = instance ?: return
      service.main.post { service.overlay.dismiss() }
    }

    private const val EXEMPT_TTL_MS = 10 * 60_000L
    private const val SYSTEM_UI = "com.android.systemui"

    // Installer and permission screens, should resolving them below find nothing (never launchable anyway).
    private val INSTALLERS = setOf(
      "com.android.packageinstaller", "com.google.android.packageinstaller",
      "com.android.permissioncontroller", "com.google.android.permissioncontroller",
    )
  }

  private val prefs by lazy { guardPrefs(this) }
  private fun selected() = prefs.getStringSet("apps", emptySet()).orEmpty()

  // Window events, the screen receiver and the settle check all run on the main thread.
  private val main = Handler(Looper.getMainLooper())
  private val overlay by lazy { BlockOverlay(this) }
  private var settleUntil = 0L
  private var lastSeen: String? = null
  private var lastSeenClass: String? = null
  private var lastBlocked: String? = null
  private var lastBlockedAt = 0L
  private var exempt: Set<String> = emptySet()
  private var exemptAt = 0L
  private val activities = HashMap<String, Boolean>()
  private var helpers = Helpers()
  private var helpersAt = 0L
  private var lastApp: String? = null
  private var listening = false

  private val settled = Runnable { lastSeen?.let { judge(it, lastSeenClass) } }

  private val screen = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
      val action = intent?.action ?: return
      runCatching { GuardLog.mark(context, System.currentTimeMillis(), action.substringAfterLast('.')) }
      when (action) {
        // What was in front before the screen went off says nothing about what will be after.
        Intent.ACTION_SCREEN_OFF -> {
          main.removeCallbacks(settled)
          overlay.dismiss()
          lastSeen = null
          lastSeenClass = null
        }
        Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
          if (action == Intent.ACTION_USER_PRESENT) {
            // A keyboard, launcher, browser or camera may have changed.
            exemptAt = 0L
            helpersAt = 0L
          }
          settleUntil = System.currentTimeMillis() + GuardRules.SETTLE_MS
          main.removeCallbacks(settled)
          main.postDelayed(settled, GuardRules.SETTLE_MS + 50)
        }
      }
    }
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
    prefs.registerOnSharedPreferenceChangeListener(this)
    if (!listening) {
      val filter = IntentFilter().apply {
        addAction(Intent.ACTION_SCREEN_ON)
        addAction(Intent.ACTION_SCREEN_OFF)
        addAction(Intent.ACTION_USER_PRESENT)
      }
      // System broadcasts still reach a receiver that is not exported.
      listening = runCatching { ContextCompat.registerReceiver(this, screen, filter, ContextCompat.RECEIVER_NOT_EXPORTED) }.isSuccess
    }
    updateFilter()
    // Back after an app update or a restart of the service: Do Not Disturb follows the run as it is now.
    runCatching { RoutineEngine.syncQuiet(this) }
  }

  private fun updateFilter() {
    val info = serviceInfo ?: return
    // During a routine run every app but the allowed ones is closed, so every window change is needed.
    // Otherwise an empty packageNames would also mean every package; our own is the idle filter.
    info.packageNames = if (RoutineEngine.isActive(this)) null else selected().ifEmpty { setOf(packageName) }.toTypedArray()
    serviceInfo = info
  }

  override fun onSharedPreferenceChanged(shared: SharedPreferences, key: String?) {
    if (key == "apps") updateFilter()
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
    val pkg = event.packageName?.toString() ?: return
    judge(pkg, event.className?.toString())
  }

  private fun judge(pkg: String, cls: String?) {
    val now = System.currentTimeMillis()
    val interactive = runCatching { (getSystemService(Context.POWER_SERVICE) as? PowerManager)?.isInteractive }.getOrNull() ?: true
    val locked = runCatching { (getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager)?.isKeyguardLocked }.getOrNull() ?: false
    if (interactive && !locked) {
      lastSeen = pkg
      lastSeenClass = cls
    }
    val scopes = prefs.getStringSet("scopes", emptySet()).orEmpty()
    val run = RoutineEngine.guard(this)
    val helpers = helpers(now)
    val input = GuardInput(
      pkg = pkg, now = now, interactive = interactive, locked = locked, settleUntil = settleUntil,
      exempt = exempt(now),
      run = run,
      block = BlockList(
        selected(), scopes, prefs.getLong("until", 0L), routine, routineUntil,
        dayBlockUntil = if (RoutineEngine.isOnLongBreak(this)) 0L else prefs.getLong("dayBlockUntil", 0L),
      ),
      lastBlocked = lastBlocked, lastBlockedAt = lastBlockedAt,
      cls = cls, helpers = helpers, lastApp = lastApp, own = packageName,
    )
    val verdict = GuardRules.judge(input) { isActivity(pkg, cls) }
    runCatching { GuardLog.decision(this, now, pkg, cls, verdict, run.allowed.size) }
    // The app in front, for the helper rule: an app's own screen (the launcher and its recents view included),
    // never a helper, and not one that is being sent home.
    if (interactive && !locked && verdict.decision != GuardDecision.BLOCK && !GuardRules.isHelper(pkg, helpers)
      && isActivity(pkg, cls)) {
      lastApp = pkg
    }
    if (verdict.decision != GuardDecision.BLOCK) {
      // Reaching Dayframe or an allowed app takes the cover away; the launcher, keyboards and dialogs do not, nor
      // does the cover's own window (Dayframe's package, but not one of its activities).
      val reached = verdict.decision == GuardDecision.ALLOW && verdict.reason != "not-activity"
        && (if (verdict.reason == "system") pkg == packageName && isActivity(pkg, cls) else true)
      if (reached) overlay.dismiss()
      return
    }
    lastBlocked = pkg
    lastBlockedAt = now
    // Cover first, in the same frame as the event, then home underneath so the app stops in the background.
    runCatching { overlay.show(pkg, run, reason = verdict.reason) }
    performGlobalAction(GLOBAL_ACTION_HOME)
  }

  /** Never closed: Dayframe, the system UI, every launcher (and so its recents view), keyboards, installer and permissions. */
  private fun exempt(now: Long): Set<String> {
    if (exempt.isNotEmpty() && now - exemptAt in 0 until EXEMPT_TTL_MS) return exempt
    val pm = packageManager
    val result = mutableSetOf(packageName, "android", SYSTEM_UI)
    result += INSTALLERS
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    runCatching { pm.queryIntentActivities(home, 0).mapNotNullTo(result) { it.activityInfo?.packageName } }
    runCatching { pm.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName?.let(result::add) }
    runCatching {
      (getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.enabledInputMethodList
        ?.mapNotNullTo(result) { it.packageName }
    }
    runCatching {
      Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
        ?.let { ComponentName.unflattenFromString(it)?.packageName }?.let(result::add)
    }
    runCatching {
      pm.resolveActivity(Intent("android.content.pm.action.REQUEST_PERMISSIONS"), 0)?.activityInfo?.packageName?.let(result::add)
    }
    runCatching {
      val apk = Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse("content://dayframe/app.apk"), "application/vnd.android.package-archive")
      pm.resolveActivity(apk, 0)?.activityInfo?.packageName?.let(result::add)
    }
    exempt = result
    exemptAt = now
    return result
  }

  /**
   * System helper screens an app opens for itself, found by what answers their intents on this phone (plus the few
   * in `GuardRules.HELPER_FALLBACKS`): camera capture, the file and photo pickers, galleries that pick images, the
   * share sheet, the autofill service; and the default browser, whose Custom Tabs are an app's in-app browser.
   */
  private fun helpers(now: Long): Helpers {
    if (helpersAt != 0L && now - helpersAt in 0 until EXEMPT_TTL_MS) return helpers
    val pm = packageManager
    val apps = HashSet(GuardRules.HELPER_FALLBACKS)
    fun answering(intent: Intent) {
      runCatching { pm.queryIntentActivities(intent, 0).mapNotNullTo(apps) { it.activityInfo?.packageName } }
    }
    answering(Intent(MediaStore.ACTION_IMAGE_CAPTURE))
    answering(Intent(MediaStore.ACTION_VIDEO_CAPTURE))
    answering(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"))
    answering(Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"))
    answering(Intent(Intent.ACTION_PICK).setType("image/*"))
    answering(Intent("android.provider.action.PICK_IMAGES"))
    answering(Intent(Intent.ACTION_CHOOSER))
    runCatching {
      Settings.Secure.getString(contentResolver, "autofill_service")
        ?.let { ComponentName.unflattenFromString(it)?.packageName }?.let(apps::add)
    }
    val browsers = HashSet<String>()
    runCatching {
      val web = Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).addCategory(Intent.CATEGORY_BROWSABLE)
      pm.resolveActivity(web, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        ?.takeIf { it != "android" }?.let(browsers::add)
    }
    // A browser is a helper only through its Custom Tab, never as a whole.
    apps.removeAll(browsers)
    helpers = Helpers(apps, browsers)
    helpersAt = now
    return helpers
  }

  /** Whether the window is one of the app's own screens rather than a dialog, pop-up or overlay it shows. */
  private fun isActivity(pkg: String, cls: String?): Boolean {
    if (cls.isNullOrBlank()) return true
    val key = "$pkg/$cls"
    activities[key]?.let { return it }
    val found = runCatching { packageManager.getActivityInfo(ComponentName(pkg, cls), 0); true }.getOrDefault(false)
    if (activities.size > 256) activities.clear()
    activities[key] = found
    return found
  }

  override fun onInterrupt() {}

  override fun onUnbind(intent: Intent?): Boolean {
    if (instance === this) instance = null
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    main.removeCallbacks(settled)
    overlay.dismiss()
    if (listening) runCatching { unregisterReceiver(screen) }
    listening = false
    prefs.unregisterOnSharedPreferenceChangeListener(this)
    super.onDestroy()
  }
}
