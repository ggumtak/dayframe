package com.ggumtak.dayframe.apkinstaller

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.provider.Settings

/** Android's answer to an install session. After a successful update it reaches the new version's process. */
class InstallStatusReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != SessionInstaller.ACTION_STATUS) return
    val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val quiet = intent.getBooleanExtra(SessionInstaller.EXTRA_QUIET, false)
    when {
      status == PackageInstaller.STATUS_SUCCESS -> {
        IdleInstall.finished(context)
        if (!quiet) reopen(context)
      }
      status == PackageInstaller.STATUS_PENDING_USER_ACTION && quiet -> {
        // Nobody is there to answer, and nothing may pop up on its own: the update waits for a tap in the app.
        SessionInstaller.abandon(context, id)
        IdleInstall.failed(context, "needs-tap")
      }
      status == PackageInstaller.STATUS_PENDING_USER_ACTION -> SessionInstaller.answer(id, confirm(context, intent, id))
      quiet -> IdleInstall.failed(context, name(status))
      else -> SessionInstaller.answer(id, name(status))
    }
  }

  /** Shows Android's own confirmation. Works only while the app is on screen, as it is right after a tap. */
  @Suppress("DEPRECATION")
  private fun confirm(context: Context, intent: Intent, id: Int): String {
    val screen = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
    if (screen != null && IdleInstall.inFront(context)) {
      val shown = runCatching { context.startActivity(screen.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
      if (shown.isSuccess) return "prompted"
    }
    SessionInstaller.abandon(context, id)
    return if (screen == null) "failed" else "aborted"
  }

  /**
   * A tapped update closes the app under the user's eyes. Android lets it come back by itself only with the
   * display-over-other-apps permission; without it the start would be dropped silently, so it is not tried.
   */
  private fun reopen(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) return
    if (!IdleInstall.screenOn(context)) return
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    runCatching { context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
  }

  private fun name(status: Int): String = when (status) {
    PackageInstaller.STATUS_FAILURE_ABORTED -> "aborted"
    PackageInstaller.STATUS_FAILURE_BLOCKED -> "blocked"
    PackageInstaller.STATUS_FAILURE_CONFLICT -> "conflict"
    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "incompatible"
    PackageInstaller.STATUS_FAILURE_INVALID -> "invalid"
    PackageInstaller.STATUS_FAILURE_STORAGE -> "storage"
    else -> "failed"
  }
}
