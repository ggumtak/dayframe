package com.ggumtak.dayframe.focusguard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Bundle
import android.os.Parcelable
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * The notifications 허용하지 않은 앱만 숨기기 took away, and their return when the quiet stretch ends.
 *
 * Android has no way for an app to put another app's notification back: a removed one is gone, and a snoozed one
 * can only come back by itself, at its time, as a new alert (no public un-snooze). So each is posted again as
 * Dayframe's own, silent: the original app's name, icon, title, text and time, and a tap opens what the original
 * would have (its own tap action while Dayframe still holds it, else the app). What differs: it is Dayframe's
 * notification (Dayframe's small icon and channel), without the original's buttons, replies, pictures or group.
 *
 * The text is kept on the phone only: in the app's no-backup folder (never in a backup or the copied error log),
 * bounded, and deleted as soon as it is posted back. The tap actions live in memory only, so a restart of the
 * process keeps the list but falls back to opening the app.
 */
internal object HiddenNotices {
  private const val FILE = "quiet-hidden.json"
  private const val MAX_KEPT = 100
  /** Posted one by one, newest first; the rest are counted per app in the summary. */
  const val MAX_SHOWN = 20
  private const val CHANNEL = "dayframe-quiet-restored"
  private const val TAG_ITEM = "dayframe-restored"
  private const val TAG_SUMMARY = "dayframe-restored-summary"
  private const val ID = 42420
  private const val ICON_PX = 128

  private val taps = ConcurrentHashMap<String, PendingIntent>()

  private fun file(context: Context) = File(context.noBackupFilesDir, FILE)

  @Synchronized
  private fun read(context: Context): List<JSONObject> = runCatching {
    val file = file(context)
    if (!file.exists()) return emptyList()
    val array = JSONArray(file.readText())
    (0 until array.length()).mapNotNull { array.optJSONObject(it) }
  }.getOrDefault(emptyList())

  @Synchronized
  private fun write(context: Context, entries: List<JSONObject>) {
    runCatching {
      val file = file(context)
      if (entries.isEmpty()) file.delete() else file.writeText(JSONArray(entries).toString())
    }
  }

  fun count(context: Context): Int = read(context).size

  /** Drops a kept entry (its notification could not be removed after all). */
  @Synchronized
  fun forget(context: Context, id: String) {
    write(context, read(context).filter { it.optString("id") != id })
    taps.remove(id)
  }

  /** Keeps what is needed to bring `sbn` back (called just before it is removed); returns the entry's id. */
  @Synchronized
  fun keep(context: Context, sbn: StatusBarNotification, label: String, source: String, now: Long): String? {
    val notification = sbn.notification ?: return null
    val extras = notification.extras ?: Bundle()
    val id = sbn.key + "|" + now
    val entry = JSONObject()
      .put("id", id).put("p", sbn.packageName).put("l", label)
      .put("t", (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) ?: extras.getCharSequence(Notification.EXTRA_TITLE))
        ?.toString().orEmpty().take(120))
      .put("x", text(extras).take(500))
      .put("w", notification.`when`.takeIf { it > 0L } ?: sbn.postTime)
      .put("s", source)
    val entries = (read(context) + entry).takeLast(MAX_KEPT)
    write(context, entries)
    notification.contentIntent?.let { taps[id] = it }
    // Tap actions of entries no longer kept are let go.
    val ids = entries.mapTo(HashSet()) { it.optString("id") }
    taps.keys.retainAll(ids)
    return id
  }

  /** The newest message of a conversation, else the expanded text, else the text. */
  @Suppress("DEPRECATION")
  internal fun text(extras: Bundle): String {
    val messages: Array<Parcelable>? = runCatching { extras.getParcelableArray(Notification.EXTRA_MESSAGES) }.getOrNull()
    val last = (messages?.lastOrNull() as? Bundle)?.getCharSequence("text")
    return (last ?: extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))
      ?.toString().orEmpty()
  }

  /** Puts everything kept back into the notification list, silently, under one summary. Empties the store. */
  fun restore(context: Context): Int {
    val entries = synchronized(this) { read(context).also { write(context, emptyList()) } }
    if (entries.isEmpty()) return 0
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return 0
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      runCatching {
        manager.createNotificationChannel(
          NotificationChannel(CHANNEL, "숨겼던 알림", NotificationManager.IMPORTANCE_LOW).apply {
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
          },
        )
      }
    }
    val pm = context.packageManager
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName).takeIf { it != 0 }
      ?: context.applicationInfo.icon
    val group = "dayframe-quiet-" + System.currentTimeMillis()
    val newest = entries.sortedByDescending { it.optLong("w") }
    val shown = newest.take(MAX_SHOWN)
    val folded = newest.drop(MAX_SHOWN)
    val icons = HashMap<String, Bitmap?>()

    shown.forEachIndexed { index, entry ->
      val pkg = entry.optString("p")
      val id = entry.optString("id")
      val label = entry.optString("l").ifEmpty { pkg }
      val title = entry.optString("t").ifEmpty { label }
      val text = entry.optString("x")
      val tap = taps.remove(id) ?: pm.getLaunchIntentForPackage(pkg)?.let {
        PendingIntent.getActivity(context, ID + 1 + index, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      }
      val builder = NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(icon)
        .setLargeIcon(icons.getOrPut(pkg) { appIcon(context, pkg) })
        .setContentTitle(title)
        .setContentText(text)
        .setSubText(label)
        .setWhen(entry.optLong("w"))
        .setShowWhen(true)
        .setGroup(group)
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
        .setSilent(true)
        .setOnlyAlertOnce(true)
        .setAutoCancel(true)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setContentIntent(tap)
      if (text.length > 40) builder.setStyle(NotificationCompat.BigTextStyle().bigText(text))
      runCatching { manager.notify("$TAG_ITEM:$id", ID, builder.build()) }
    }
    taps.clear()

    val sources = entries.map { it.optString("s") }.toSet()
    val who = when (sources) {
      setOf("routine") -> "루틴"
      setOf("focus") -> "집중"
      else -> "집중 · 루틴"
    }
    val title = "$who 중 숨긴 알림 ${entries.size}개"
    val counts = { list: List<JSONObject> ->
      list.groupingBy { it.optString("l").ifEmpty { it.optString("p") } }.eachCount().entries
        .sortedByDescending { it.value }.joinToString(" · ") { "${it.key} ${it.value}" }
    }
    val style = NotificationCompat.InboxStyle().setBigContentTitle(title)
    shown.take(5).forEach { style.addLine(it.optString("l") + " · " + it.optString("t").ifEmpty { it.optString("x") }) }
    if (folded.isNotEmpty()) style.setSummaryText("이전 ${folded.size}개: " + counts(folded))
    val open = pm.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, ID, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val summary = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(icon)
      .setContentTitle(title)
      .setContentText(counts(entries))
      .setStyle(style)
      .setGroup(group)
      .setGroupSummary(true)
      .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_SUMMARY)
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(open)
      .build()
    runCatching { manager.notify("$TAG_SUMMARY:$group", ID, summary) }
    return entries.size
  }

  internal fun appIcon(context: Context, pkg: String): Bitmap? = runCatching {
    val drawable = context.packageManager.getApplicationIcon(pkg)
    Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888).also { bitmap ->
      drawable.setBounds(0, 0, ICON_PX, ICON_PX)
      drawable.draw(Canvas(bitmap))
    }
  }.getOrNull()
}
