package com.ggumtak.dayframe.apkinstaller

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File
import java.io.IOException

/**
 * Installs an update through a PackageInstaller session, which from Android 12 lets an app update itself without a
 * tap. Android decides at commit; [InstallStatusReceiver] hears what it wants.
 */
internal object SessionInstaller {
  const val ACTION_STATUS = "com.ggumtak.dayframe.apkinstaller.STATUS"
  const val EXTRA_QUIET = "quiet"

  /** Called once with the first answer to a tapped install. A successful one ends the process instead. */
  @Volatile private var waiting: Pair<Int, (String) -> Unit>? = null

  /** One session at a time: whatever starts later leaves the file and the session of the first alone. */
  private val busy = Any()
  private var staging = false

  fun <T> alone(work: () -> T): T {
    synchronized(busy) {
      if (staging) throw IOException("An install is already under way")
      staging = true
    }
    try {
      return work()
    } finally {
      synchronized(busy) { staging = false }
    }
  }

  fun silent(context: Context): String {
    val packages = context.packageManager
    val owner = if (Build.VERSION.SDK_INT >= 34) {
      runCatching { packages.getInstallSourceInfo(context.packageName).updateOwnerPackageName }.getOrNull()
    } else {
      null
    }
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packages.canRequestPackageInstalls()
    return UpdateRules.silent(Build.VERSION.SDK_INT, allowed, owner, context.packageName)
  }

  /** Copies [file] into a new session. Nothing is installed before [commit]. */
  fun stage(context: Context, file: File): Int {
    val installer = context.packageManager.packageInstaller
    val size = file.length()
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      // Android refuses the session when the APK inside is another app's.
      setAppPackageName(context.packageName)
      setSize(size)
      if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    }
    val id = installer.createSession(params)
    try {
      installer.openSession(id).use { session ->
        session.openWrite("base.apk", 0, size).use { out ->
          val copied = file.inputStream().use { it.copyTo(out, 64 * 1024) }
          if (copied != size) throw IOException("The APK changed while it was read")
          session.fsync(out)
        }
      }
      return id
    } catch (error: Throwable) {
      abandon(context, id)
      throw error
    }
  }

  fun commit(context: Context, id: Int, quiet: Boolean, answer: ((String) -> Unit)? = null) {
    try {
      if (answer != null) waiting = id to answer
      val intent = Intent(context, InstallStatusReceiver::class.java).setAction(ACTION_STATUS).putExtra(EXTRA_QUIET, quiet)
      // Mutable: Android writes the result into it.
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
      val receiver = PendingIntent.getBroadcast(context, id, intent, flags).intentSender
      context.packageManager.packageInstaller.openSession(id).use { it.commit(receiver) }
    } catch (error: Throwable) {
      waiting = null
      abandon(context, id)
      throw error
    }
  }

  fun answer(id: Int, status: String) {
    val (session, tell) = waiting ?: return
    if (session != id) return
    waiting = null
    tell(status)
  }

  fun abandon(context: Context, id: Int) {
    runCatching { context.packageManager.packageInstaller.abandonSession(id) }
  }

  /**
   * Lets go of the sessions an earlier process left half written; each holds a copy of the APK. One that waits for
   * the user's answer is kept.
   */
  fun abandonLeftovers(context: Context) {
    runCatching {
      alone {
        context.packageManager.packageInstaller.mySessions
          .filter { Build.VERSION.SDK_INT >= 29 && !it.isCommitted }
          .forEach { abandon(context, it.sessionId) }
      }
    }
  }
}
