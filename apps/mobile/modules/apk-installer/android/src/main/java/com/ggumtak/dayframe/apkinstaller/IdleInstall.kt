package com.ggumtak.dayframe.apkinstaller

import android.app.ActivityManager
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.PowerManager
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Installs a downloaded update once the app is out of use. Installing ends the process, so JavaScript arms this only
 * when nothing would be lost, and disarms it when the app comes back; here the screen has to be off and nothing of
 * the app may be running. Never opens a screen: when Android wants a tap, the update stays for the app to offer.
 */
internal object IdleInstall {
  private const val JOB = 0x44614170
  private const val RETRY_MS = 30 * 60_000L
  private const val ANSWER_MINUTES = 2L

  /** Held from the last look at the phone until Android has the session, so that [disarm] is never half late. */
  private val lock = Any()
  @Volatile private var done: CountDownLatch? = null

  /** Returns "armed", or why nothing will be installed. */
  fun arm(context: Context, plan: IdlePlan, delayMs: Long): String {
    synchronized(lock) { return armLocked(context, plan, delayMs) }
  }

  private fun armLocked(context: Context, plan: IdlePlan, delayMs: Long): String {
    val reason = UpdateRules.idle(plan, facts(context, plan)).takeIf { it.step == IdleStep.STOP }?.reason
    if (reason != null) {
      disarm(context)
      return reason
    }
    val jobs = context.getSystemService(JobScheduler::class.java) ?: return "failed"
    save(context, plan)
    val job = JobInfo.Builder(JOB, ComponentName(context, IdleInstallJob::class.java))
      .setMinimumLatency(delayMs.coerceAtLeast(0L))
      // Each wait is half an hour longer than the last, so a phone in constant use costs a few short checks a day.
      .setBackoffCriteria(RETRY_MS, JobInfo.BACKOFF_POLICY_LINEAR)
    if (Build.VERSION.SDK_INT >= 26) job.setRequiresBatteryNotLow(true).setRequiresStorageNotLow(true)
    if (jobs.schedule(job.build()) == JobScheduler.RESULT_SUCCESS) return "armed"
    disarm(context)
    return "failed"
  }

  /** Also takes back an install that Android has been given but has not begun. */
  fun disarm(context: Context) {
    synchronized(lock) {
      val session = prefs(context).getInt("session", -1)
      if (session == -1 && plan(context) == null) return
      prefs(context).edit().remove("path").remove("session").commit()
      context.getSystemService(JobScheduler::class.java)?.cancel(JOB)
      if (session != -1) SessionInstaller.abandon(context, session)
    }
  }

  fun armed(context: Context): Boolean = plan(context) != null

  /** Runs on the job's own thread. Returns whether to try again later. */
  fun run(context: Context, stopped: () -> Boolean): Boolean {
    val plan = plan(context) ?: return false
    if (!ready(context, plan)) return armed(context)
    val file = File(plan.path)
    val refusal = ApkReader.refusal(context, file, plan.versionCode)
    if (refusal != null) {
      file.delete()
      note(context, refusal)
      disarm(context)
      return false
    }
    val answered = CountDownLatch(1)
    val sent = SessionInstaller.alone {
      val session = SessionInstaller.stage(context, file)
      synchronized(lock) {
        // The copy took a few seconds. Look again, with the answer to a comeback held off until Android has it.
        if (stopped() || plan(context) != plan || !ready(context, plan)) {
          SessionInstaller.abandon(context, session)
          return@alone false
        }
        done = answered
        prefs(context).edit().putInt("session", session)
          .putLong("triedVersion", plan.versionCode).putInt("tries", tries(context, plan) + 1).commit()
        SessionInstaller.commit(context, session, quiet = true)
        true
      }
    }
    // The process normally ends here.
    if (sent) answered.await(ANSWER_MINUTES, TimeUnit.MINUTES)
    return armed(context)
  }

  /** The new version is running. */
  fun finished(context: Context) {
    val prefs = prefs(context)
    prefs.getString("path", null)?.let { File(it).delete() }
    prefs.edit().clear().commit()
    done?.countDown()
  }

  fun failed(context: Context, reason: String) {
    val edit = prefs(context).edit().remove("session").putString("last", reason)
    if (reason == "needs-tap") edit.putLong("refusedVersion", prefs(context).getLong("version", 0L)).remove("path")
    edit.commit()
    done?.countDown()
  }

  fun last(context: Context): String? = prefs(context).getString("last", null)

  private fun ready(context: Context, plan: IdlePlan): Boolean {
    val verdict = UpdateRules.idle(plan, facts(context, plan))
    if (verdict.step != IdleStep.INSTALL) note(context, verdict.reason)
    if (verdict.step == IdleStep.STOP) disarm(context)
    return verdict.step == IdleStep.INSTALL
  }

  private fun facts(context: Context, plan: IdlePlan) = IdleFacts(
    now = System.currentTimeMillis(),
    installedVersion = ApkReader.installed(context).versionCode,
    fileExists = File(plan.path).isFile,
    silent = SessionInstaller.silent(context),
    refusedVersion = prefs(context).getLong("refusedVersion", 0L),
    tries = tries(context, plan),
    screenOn = screenOn(context),
    inFront = inFront(context),
    working = working(context),
    notices = notices(context),
    screenOpen = OpenScreens.any(context, System.currentTimeMillis()),
  )

  fun screenOn(context: Context): Boolean =
    context.getSystemService(PowerManager::class.java)?.isInteractive ?: true

  /**
   * Whether a screen of the app is showing. The process's importance alone would not do: the accessibility service
   * keeps it raised for as long as the focus guard is on.
   */
  fun inFront(context: Context): Boolean {
    val state = ActivityManager.RunningAppProcessInfo()
    ActivityManager.getMyMemoryState(state)
    if (state.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND) return true
    if (Build.VERSION.SDK_INT < 32) return false
    val tasks = context.getSystemService(ActivityManager::class.java)?.appTasks.orEmpty()
    return tasks.any { task -> runCatching { task.taskInfo?.isVisible == true }.getOrDefault(false) }
  }

  /** Whether an install would cut off work or typed text, also one the user asked for. */
  fun holding(context: Context): Boolean = working(context) || OpenScreens.any(context, System.currentTimeMillis())

  // What cannot be read counts as there.
  @Suppress("DEPRECATION") // Still lists the caller's own services, which is all this needs.
  private fun working(context: Context): Boolean = runCatching {
    context.getSystemService(ActivityManager::class.java).getRunningServices(Int.MAX_VALUE)
      .any { it.service.packageName == context.packageName && (it.started || it.foreground) }
  }.getOrDefault(true)

  private fun notices(context: Context): Boolean = runCatching {
    context.getSystemService(NotificationManager::class.java).activeNotifications.isNotEmpty()
  }.getOrDefault(true)

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("dayframe-apk-idle", Context.MODE_PRIVATE)

  private fun note(context: Context, reason: String) {
    prefs(context).edit().putString("last", reason).commit()
  }

  private fun tries(context: Context, plan: IdlePlan): Int =
    prefs(context).run { if (getLong("triedVersion", 0L) == plan.versionCode) getInt("tries", 0) else 0 }

  private fun save(context: Context, plan: IdlePlan) {
    prefs(context).edit().putString("path", plan.path).putLong("version", plan.versionCode)
      .putLong("expiresAt", plan.expiresAt).putString("quietTimes", plan.quietTimes.joinToString(",")).commit()
  }

  private fun plan(context: Context): IdlePlan? = prefs(context).run {
    val path = getString("path", null) ?: return null
    IdlePlan(path, getLong("version", 0L), getLong("expiresAt", 0L),
      getString("quietTimes", "").orEmpty().split(',').mapNotNull { it.toLongOrNull() })
  }
}
