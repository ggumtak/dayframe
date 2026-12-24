package com.ggumtak.dayframe.apkinstaller

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlin.concurrent.thread

/**
 * The few package-installer calls the in-app updater needs and Expo's own modules do not expose:
 * whether this app may install packages, the settings page that grants it, a look inside a
 * downloaded APK before it is offered to the user, the install prompt, and installs without one where Android
 * allows them ([SessionInstaller], [IdleInstall]).
 */
class ApkInstallerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("DayframeApkInstaller")

    Function("canInstallPackages") {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()
    }

    Function("openInstallPermissionSettings") {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.packageName))
      } else {
        Intent(Settings.ACTION_SECURITY_SETTINGS)
      }
      appContext.throwingActivity.startActivity(intent)
    }

    Function("inspect") { fileUri: String ->
      val archive = ApkReader.archiveInfo(context, fileOf(fileUri))
      if (archive == null) {
        null
      } else {
        val facts = ApkReader.facts(archive)
        mapOf(
          "packageName" to facts.packageName,
          "versionCode" to facts.versionCode.toDouble(),
          "versionName" to archive.versionName,
          // Null when the platform could not read the archive's certificates; the installer still checks them.
          "signerMatches" to UpdateRules.sameKey(ApkReader.installed(context), facts)
        )
      }
    }

    // The same look off the JavaScript thread, with the verdict: why the file must not be installed, or null.
    AsyncFunction("refusal") { fileUri: String, versionCode: Double ->
      ApkReader.refusal(context, fileOf(fileUri), versionCode.toLong())
    }

    Function("silentInstall") { SessionInstaller.silent(context) }

    // Resolves with Android's first answer. An install that needs no tap ends the process instead.
    AsyncFunction("installSession") { fileUri: String, versionCode: Double, promise: Promise ->
      val app = context.applicationContext
      thread(name = "dayframe-install") {
        try {
          val file = fileOf(fileUri)
          IdleInstall.disarm(app)
          SessionInstaller.alone {
            val refusal = ApkReader.refusal(app, file, versionCode.toLong())
            if (refusal != null) {
              promise.resolve("refused:$refusal")
            } else {
              SessionInstaller.commit(app, SessionInstaller.stage(app, file), quiet = false) { promise.resolve(it) }
            }
          }
        } catch (error: Throwable) {
          promise.reject(CodedException("ERR_INSTALL_SESSION", error.message ?: "Install session failed", error))
        }
      }
    }

    // See IdleInstall. Times are in milliseconds since the epoch.
    AsyncFunction("armIdleInstall") {
      fileUri: String, versionCode: Double, delayMs: Double, expiresAt: Double, quietTimes: List<Double> ->
      IdleInstall.arm(context.applicationContext, IdlePlan(fileOf(fileUri).path, versionCode.toLong(), expiresAt.toLong(),
        quietTimes.map { it.toLong() }), delayMs.toLong())
    }

    Function("disarmIdleInstall") { IdleInstall.disarm(context.applicationContext) }

    Function("holdsInstall") { IdleInstall.holding(context) }

    Function("lastIdleInstall") { IdleInstall.last(context) }

    AsyncFunction("cleanUpSessions") { SessionInstaller.abandonLeftovers(context.applicationContext) }

    Function("install") { contentUri: String ->
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(Uri.parse(contentUri), "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      appContext.throwingActivity.startActivity(intent)
    }
  }

  private fun fileOf(fileUri: String) = File(Uri.parse(fileUri).path ?: fileUri)
}
