package com.ggumtak.dayframe.focusdnd

import android.app.AutomaticZenRule
import android.app.NotificationManager
import android.app.NotificationManager.Policy
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.service.notification.Condition
import android.service.notification.ZenPolicy
import androidx.annotation.RequiresApi

/** API 29+. The platform also checks the calling package. Never identify a rule by its editable display name. */
@RequiresApi(29)
class DayframeZenRule(private val context: Context, private val manager: NotificationManager, private val kind: Kind) {
  enum class Kind(val path: String) { PLANNING("planning"), FOCUS("focus"), TIMER("timer") }

  private val activity = ComponentName(context, ZenSettingsActivity::class.java)
  private val uri = Condition.newId(context).appendPath(kind.path).appendPath("v1").build()

  fun owns(rule: AutomaticZenRule) = rule.configurationActivity == activity && rule.conditionId == uri

  /** A stored lease alone cannot prove that the priority filter belongs to planning. */
  fun contributing(id: String): Boolean = runCatching {
    val rule = manager.getAutomaticZenRule(id) ?: return false
    owns(rule) && rule.isEnabled && rule.interruptionFilter == NotificationManager.INTERRUPTION_FILTER_PRIORITY &&
      (Build.VERSION.SDK_INT < 35 || manager.getAutomaticZenRuleState(id) == Condition.STATE_TRUE)
  }.getOrDefault(false)

  /** Only a new enrollment may pass a null id. Disabled/deleted rules stay disabled/deleted. */
  fun resolve(saved: String?, name: String): String? = runCatching {
    if (!manager.isNotificationPolicyAccessGranted) return null
    val id = saved ?: run {
      // Recover a rule created immediately before a process death, without making a duplicate.
      val existing = manager.automaticZenRules.filterValues(::owns)
      when (existing.size) {
        0 -> create(name)
        1 -> existing.keys.first()
        else -> null
      }
    } ?: return null
    val rule = manager.getAutomaticZenRule(id) ?: return null
    if (!owns(rule) || !rule.isEnabled || rule.interruptionFilter != NotificationManager.INTERRUPTION_FILTER_PRIORITY) return null
    if (kind == Kind.FOCUS && Build.VERSION.SDK_INT < 35) {
      // Re-read the owner's exceptions for every Focus stretch, just as the old global path did.
      val expected = policy(manager.notificationPolicy, focus = true)
      if (rule.zenPolicy != expected) {
        rule.zenPolicy = expected
        if (!manager.updateAutomaticZenRule(id, rule)) return null
      }
    }
    // Android 15+ can materialize a new rule-specific default. Fail closed on a mismatch
    // instead of silently silencing configured alarms, repeat callers or starred callers.
    if (kind == Kind.PLANNING && Build.VERSION.SDK_INT >= 35 &&
      manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL) {
      val expected = policy(manager.consolidatedNotificationPolicy, focus = false)
      val actual = rule.zenPolicy ?: return null
      if (actual.priorityCategoryAlarms != expected.priorityCategoryAlarms ||
        actual.priorityCategoryRepeatCallers != expected.priorityCategoryRepeatCallers ||
        actual.priorityCategoryCalls != expected.priorityCategoryCalls ||
        (expected.priorityCategoryCalls == ZenPolicy.STATE_ALLOW &&
          actual.priorityCallSenders != expected.priorityCallSenders)) return null
    }
    id
  }.getOrNull()

  companion object {
    private const val RULE = "focusRuleId.v1"

    // Target 36 gets a separate implicit rule on Android 15+. Finish an existing
    // explicit stretch across an OS upgrade before returning to the implicit path.
    fun requiresOwnedFocus(prefs: SharedPreferences, engaged: Boolean) =
      Build.VERSION.SDK_INT in 29..34 || (Build.VERSION.SDK_INT >= 35 && engaged && prefs.contains(RULE))
  }

  /** Only for the two old Focus controllers. Keep their deadlines and engagement flags separate. */
  fun syncFocus(prefs: SharedPreferences, flag: String, name: String, wanted: Boolean, allowStart: Boolean) {
    val id = prefs.getString(RULE, null)
    val engaged = prefs.getBoolean(flag, false)
    if (engaged && id == null) {
      // A pre-upgrade global "engaged" flag cannot prove ownership of today's manual DND.
      prefs.edit().putBoolean(flag, false).apply()
    }
    if (wanted) {
      if ((engaged && id != null) || !allowStart) return
      val owned = resolve(id, name) ?: return
      if (!prefs.edit().putString(RULE, owned).putBoolean(flag, true).commit()) return
      // A failed binder call can leave the result uncertain. Retain ownership until FALSE
      // succeeds, so an OS upgrade cannot confuse the old ID with a new implicit stretch.
      if (!signal(owned, true) && signal(owned, false)) prefs.edit().remove(RULE).putBoolean(flag, false).apply()
    } else if (engaged && id != null && signal(id, false)) {
      prefs.edit().remove(RULE).putBoolean(flag, false).apply()
    }
  }

  private fun create(name: String): String? {
    val priority = NotificationManager.INTERRUPTION_FILTER_PRIORITY
    val rule = if (Build.VERSION.SDK_INT >= 35) {
      AutomaticZenRule.Builder(name, uri)
        .setConfigurationActivity(activity)
        .setInterruptionFilter(priority)
        .setZenPolicy(policy(manager.consolidatedNotificationPolicy, focus = false))
        .setManualInvocationAllowed(false)
        .setEnabled(true)
        .build()
    } else {
      // Before Android 15 a null rule policy follows the phone's priority exceptions.
      val local = if (kind == Kind.FOCUS) policy(manager.notificationPolicy, focus = true) else null
      AutomaticZenRule(name, null, activity, uri, local, priority, true)
    }
    return manager.addAutomaticZenRule(rule)
  }

  /** Never use SOURCE_USER_ACTION to override a manual snooze, including on early completion. */
  fun signal(id: String, active: Boolean): Boolean = runCatching {
    if (!manager.isNotificationPolicyAccessGranted) return false
    val rule = manager.getAutomaticZenRule(id) ?: return !active // removal already ends our contribution
    if (!owns(rule)) return false
    if (active && (!rule.isEnabled || rule.interruptionFilter != NotificationManager.INTERRUPTION_FILTER_PRIORITY)) return false
    val state = if (active) Condition.STATE_TRUE else Condition.STATE_FALSE
    val condition = if (Build.VERSION.SDK_INT >= 35) {
      Condition(uri, rule.name, state, Condition.SOURCE_SCHEDULE)
    } else Condition(uri, rule.name, state)
    manager.setAutomaticZenRuleState(id, condition)
    Build.VERSION.SDK_INT < 35 || manager.getAutomaticZenRuleState(id) == state
  }.getOrDefault(false)

  private fun policy(p: Policy, focus: Boolean): ZenPolicy {
    fun allowed(flag: Int) = p.priorityCategories and flag != 0
    fun shown(flag: Int) = p.suppressedVisualEffects and flag == 0
    fun audience(enabled: Boolean, senders: Int) = if (!enabled) ZenPolicy.PEOPLE_TYPE_NONE else when (senders) {
      Policy.PRIORITY_SENDERS_ANY -> ZenPolicy.PEOPLE_TYPE_ANYONE
      Policy.PRIORITY_SENDERS_CONTACTS -> ZenPolicy.PEOPLE_TYPE_CONTACTS
      Policy.PRIORITY_SENDERS_STARRED -> ZenPolicy.PEOPLE_TYPE_STARRED
      else -> error("Unknown priority audience")
    }
    val builder = ZenPolicy.Builder()
      .allowAlarms(allowed(Policy.PRIORITY_CATEGORY_ALARMS))
      .allowCalls(audience(allowed(Policy.PRIORITY_CATEGORY_CALLS), p.priorityCallSenders))
      .allowRepeatCallers(allowed(Policy.PRIORITY_CATEGORY_REPEAT_CALLERS))
      .allowSystem(allowed(Policy.PRIORITY_CATEGORY_SYSTEM))
      .allowMedia(focus || allowed(Policy.PRIORITY_CATEGORY_MEDIA))
      .allowReminders(!focus && allowed(Policy.PRIORITY_CATEGORY_REMINDERS))
      .allowEvents(!focus && allowed(Policy.PRIORITY_CATEGORY_EVENTS))
      .allowMessages(audience(!focus && allowed(Policy.PRIORITY_CATEGORY_MESSAGES), p.priorityMessageSenders))
    if (Build.VERSION.SDK_INT >= 30) {
      builder.allowConversations(if (focus || !allowed(Policy.PRIORITY_CATEGORY_CONVERSATIONS)) {
        ZenPolicy.CONVERSATION_SENDERS_NONE
      } else p.priorityConversationSenders)
    }
    if (focus) return builder.hideAllVisualEffects().build()
    return builder
      .showFullScreenIntent(shown(Policy.SUPPRESSED_EFFECT_FULL_SCREEN_INTENT))
      .showLights(shown(Policy.SUPPRESSED_EFFECT_LIGHTS))
      .showPeeking(shown(Policy.SUPPRESSED_EFFECT_PEEK))
      .showStatusBarIcons(shown(Policy.SUPPRESSED_EFFECT_STATUS_BAR))
      .showBadges(shown(Policy.SUPPRESSED_EFFECT_BADGE))
      .showInAmbientDisplay(shown(Policy.SUPPRESSED_EFFECT_AMBIENT))
      .showInNotificationList(shown(Policy.SUPPRESSED_EFFECT_NOTIFICATION_LIST))
      .build()
  }
}
