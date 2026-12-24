package com.ggumtak.dayframe.apkinstaller

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import java.io.File
import java.security.MessageDigest

/** Reads package name, version and certificates of the installed app and of a downloaded APK. */
internal object ApkReader {
  fun installed(context: Context): ApkFacts =
    facts(context.packageManager.getPackageInfo(context.packageName, signingFlags()))

  fun archiveInfo(context: Context, file: File): PackageInfo? =
    context.packageManager.getPackageArchiveInfo(file.path, signingFlags())

  @Suppress("DEPRECATION")
  fun facts(info: PackageInfo): ApkFacts {
    val signing = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.signingInfo else null
    val now: Array<Signature>?
    val past: Array<Signature>?
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      now = signing?.apkContentsSigners
      past = if (signing == null || signing.hasMultipleSigners()) null else signing.signingCertificateHistory
    } else {
      now = info.signatures
      past = null
    }
    val version = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
    return ApkFacts(info.packageName, version, digests(now), digests(past))
  }

  /** Why [file] must not be installed over this app, or null. Reads the whole file: never on the main thread. */
  fun refusal(context: Context, file: File, expected: Long): String? =
    UpdateRules.refusal(installed(context), archiveInfo(context, file)?.let(::facts), expected)

  @Suppress("DEPRECATION")
  private fun signingFlags(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      PackageManager.GET_SIGNATURES
    }

  private fun digests(signatures: Array<Signature>?): Set<String> =
    signatures.orEmpty().map { signature ->
      MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()).joinToString("") { "%02x".format(it) }
    }.toSet()
}
