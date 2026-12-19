package com.ggumtak.dayframe.focusdnd

import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle

/** Android requires an enabled configuration activity for a rule without a condition provider. */
class ZenSettingsActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    runCatching {
      if (intent.action != NotificationManager.ACTION_AUTOMATIC_ZEN_RULE || Build.VERSION.SDK_INT < 29) return@runCatching
      val manager = getSystemService(NotificationManager::class.java) ?: return@runCatching
      val id = intent.getStringExtra(NotificationManager.EXTRA_AUTOMATIC_RULE_ID)
      val rule = id?.let(manager::getAutomaticZenRule)
      val planning = rule == null || DayframeZenRule(this, manager, DayframeZenRule.Kind.PLANNING).owns(rule)
      val target = if (planning) "dayframe:///?planningSettings=1" else "dayframe:///settings/focus"
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target)).setPackage(packageName))
    }
    finish()
  }
}
