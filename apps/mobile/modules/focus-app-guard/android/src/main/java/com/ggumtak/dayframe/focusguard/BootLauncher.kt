package com.ggumtak.dayframe.focusguard

import android.Manifest
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.os.UserManager
import android.provider.Settings
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

internal data class BootTicket(val owner: String, val boot: Int, val action: BootAction, val generation: Long = BootLauncher.resumes.get())

internal object BootLauncher {
  private const val CHANNEL = "planning-boot"
  private const val NOTICE = 42603
  val resumes = AtomicLong()
  @Volatile var visible = false
    private set
  @Volatile private var acknowledgement: CountDownLatch? = null

  fun resumed() {
    visible = true
    resumes.incrementAndGet()
    acknowledgement?.countDown()
  }

  fun paused() { visible = false }

  fun unlocked(app: Context) = runCatching {
    app.getSystemService(UserManager::class.java)?.isUserUnlocked == true &&
      app.getSystemService(PowerManager::class.java)?.isInteractive == true &&
      app.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == false
  }.getOrDefault(false)

  fun overlay(app: Context) = runCatching { Settings.canDrawOverlays(app) }.getOrDefault(false)

  fun forceStopRecovery(app: Context): Boolean {
    if (Build.VERSION.SDK_INT < 35) return false
    return runCatching {
      app.getSystemService(ActivityManager::class.java)?.getHistoricalProcessStartReasons(5)
        ?.firstOrNull { it.pid == Process.myPid() }?.wasForceStopped() == true
    }.getOrDefault(false)
  }

  // A navigation hint only. Auth, the logical date and current completion are resolved by the app.
  private fun target(app: Context, ticket: BootTicket) =
    Intent(Intent.ACTION_VIEW, Uri.parse("dayframe:///?planningBoot=" + ticket.boot))
      .setClassName(app.packageName, app.packageName + ".MainActivity")
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

  /** Runs on the receiver worker, outside the controller lock. No delayed or permanent unlock listener. */
  fun dispatch(app: Context, ticket: BootTicket) {
    fun consumed() = visible || ticket.generation != resumes.get()
    if (consumed()) return
    if (ticket.action == BootAction.OPEN) {
      val latch = CountDownLatch(1)
      acknowledgement = latch
      try {
        // Give One UI Home time to settle, but abandon the attempt if the owner opens Dayframe first.
        if (latch.await(1500, TimeUnit.MILLISECONDS) || consumed()) return
        if (PlanningController.bootConfig(app, ticket) == null) return
        if (unlocked(app) && overlay(app) && runCatching { app.startActivity(target(app, ticket)) }.isSuccess) {
          // A blocked background Activity start can return successfully without launching anything.
          if (latch.await(3, TimeUnit.SECONDS) || consumed()) return
        }
      } finally {
        acknowledgement = null
      }
    }
    if (consumed()) return
    val config = PlanningController.bootConfig(app, ticket) ?: return
    if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val manager = app.getSystemService(NotificationManager::class.java) ?: return
    if (!manager.areNotificationsEnabled()) return
    val notification = if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, config.getString("bootChannel"), NotificationManager.IMPORTANCE_HIGH))
      if (manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return
      Notification.Builder(app, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(app).setPriority(Notification.PRIORITY_HIGH)
    }
    val tap = PendingIntent.getActivity(app, NOTICE, target(app, ticket),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val icon = app.resources.getIdentifier("notification_icon", "drawable", app.packageName)
    val notice = notification.setSmallIcon(icon.takeIf { it != 0 } ?: app.applicationInfo.icon)
      .setVisibility(Notification.VISIBILITY_PRIVATE).setOnlyAlertOnce(true)
      .setContentTitle(config.getString("bootTitle")).setContentText(config.getString("bootMessage"))
      .setContentIntent(tap).setAutoCancel(true).build()
    if (!consumed()) manager.notify(NOTICE, notice)
  }

  fun cancel(app: Context) {
    runCatching { app.getSystemService(NotificationManager::class.java)?.cancel(NOTICE) }
  }
}
