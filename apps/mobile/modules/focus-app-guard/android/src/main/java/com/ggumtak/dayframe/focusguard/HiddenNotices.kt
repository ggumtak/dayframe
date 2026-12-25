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
import android.util.AtomicFile
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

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
 * bounded, and deleted as soon as it is posted back (`HiddenStore`). The tap actions live in memory only, so a restart
 * of the process keeps the list but falls back to opening the app.
 *
 * What does not fit in the list (`ReturnRoom`) waits in the store and follows when Dayframe's own have been cleared.
 * Everything that touches the file runs on `worker`.
 */
internal object HiddenNotices {
  private const val FILE = "quiet-hidden.json"
  private const val MAX_KEPT = 200
  private const val CHANNEL = "dayframe-quiet-restored"
  private const val TAG_ITEM = "dayframe-restored"
  private const val TAG_SUMMARY = "dayframe-restored-summary"
  private const val ID = 42420
  private const val ICON_PX = 128

  private val taps = ConcurrentHashMap<String, PendingIntent>()

  /** One thread, gone again after a few idle seconds. */
  val worker: Executor = ThreadPoolExecutor(1, 1, 5, TimeUnit.SECONDS, LinkedBlockingQueue()) { task ->
    Thread(task, "dayframe-hidden")
  }.apply { allowCoreThreadTimeOut(true) }

  @Volatile private var opened: HiddenStore? = null

  private val tries = ReturnTries()

  /** What waits does so until one of Dayframe's is cleared or the next sync. */
  val resting: Boolean get() = tries.resting

  @Synchronized
  private fun store(context: Context): HiddenStore = opened ?: run {
    val file = AtomicFile(File(context.applicationContext.noBackupFilesDir, FILE))
    HiddenStore(MAX_KEPT, { read(file) }, { write(file, it) }).also { opened = it }
  }

  private fun read(file: AtomicFile): ByteArray? = try {
    file.readFully()
  } catch (missing: FileNotFoundException) {
    if (file.baseFile.exists()) throw missing
    null
  }

  private fun write(file: AtomicFile, bytes: ByteArray?) {
    if (bytes == null) {
      file.delete()
      check(!file.baseFile.exists())
      return
    }
    val out = file.startWrite()
    try {
      out.write(bytes)
      file.finishWrite(out)
    } catch (error: Throwable) {
      file.failWrite(out)
      throw error
    }
    // Android only logs a failed sync or rename.
    check(file.readFully().contentEquals(bytes))
  }

  /** Whether Android would show what is put back: with Dayframe's notifications or 숨겼던 알림 off it drops them. */
  fun canReturn(context: Context): Boolean {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return false
    return manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  /** How many wait, as last seen on `worker`; never reads the file. */
  fun count(): Int = opened?.count ?: 0

  /** Forgets a kept entry (its notification could not be removed after all). */
  fun undo(context: Context, kept: HiddenStore.Kept) {
    store(context).undo(kept)
    kept.ids.forEach { taps.remove(it) }
  }

  /**
   * Keeps what is needed to bring `sbn` back (called just before it is removed). Null when the store is full (unless
   * `always`), and it throws when it could not be saved (a full phone): the notification must then stay where it is.
   */
  fun keep(
    context: Context, sbn: StatusBarNotification, label: String, source: String, now: Long, always: Boolean,
  ): HiddenStore.Kept? {
    val notification = sbn.notification ?: return null
    val extras = notification.extras ?: Bundle()
    val entry = JSONObject()
      .put("p", sbn.packageName).put("l", label)
      .put("t", (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) ?: extras.getCharSequence(Notification.EXTRA_TITLE))
        ?.toString().orEmpty().take(120))
      .put("w", notification.`when`.takeIf { it > 0L } ?: sbn.postTime)
      .put("s", source)
    val kept = store(context).keep(sbn.key, now, entry, messages(extras), always) ?: return null
    notification.contentIntent?.let { tap -> kept.ids.forEach { taps[it] = tap } }
    kept.replaced?.let { taps.remove(it.optString("id")) }
    return kept
  }

  /** Every unread message of a conversation, else the text. */
  @Suppress("DEPRECATION")
  private fun messages(extras: Bundle): List<HiddenMessage> {
    val saved: Array<Parcelable>? = runCatching { extras.getParcelableArray(Notification.EXTRA_MESSAGES) }.getOrNull()
    val items = saved.orEmpty().mapNotNull { it as? Bundle }.map { message ->
      ChatItem(
        at = message.getLong("time"), sender = message.getCharSequence("sender")?.toString().orEmpty(),
        person = message.containsKey("sender_person"), text = message.getCharSequence("text")?.toString().orEmpty(),
        type = message.getString("type").orEmpty(),
      )
    }
    return HiddenText.chat(items, text(extras)).ifEmpty { listOf(HiddenMessage(0, "", text(extras))) }
  }

  /** The newest message of a conversation, else the expanded text, else the text. */
  @Suppress("DEPRECATION")
  internal fun text(extras: Bundle): String {
    val messages: Array<Parcelable>? = runCatching { extras.getParcelableArray(Notification.EXTRA_MESSAGES) }.getOrNull()
    val last = (messages?.lastOrNull() as? Bundle)?.getCharSequence("text")
    return (last ?: extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))
      ?.toString().orEmpty()
  }

  /**
   * Puts what is kept back into the notification list, silently, under one summary: the newest first, as many as there
   * is room for. The rest wait, and so does everything when Android would not show them now. On `worker` only.
   */
  fun restore(context: Context): Int {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return 0
    val store = store(context)
    if (!canReturn(context)) {
      // Counted all the same, so the next notification tries again.
      store.pending()
      return 0
    }
    var waiting = 0
    var room = 0
    var shown = 0
    try {
      return store.giveBack { entries ->
        waiting = entries.size
        // Until it is known: a count that fails is a try that failed.
        room = 1
        room = ReturnRoom.of(waiting, manager.activeNotifications.size, Build.VERSION.SDK_INT)
        (if (room > 0) post(context, manager, entries, room) else emptySet()).also { shown = it.size }
      }
    } finally {
      tries.tried(waiting, room, shown)
    }
  }

  /** Those of `ids` that are in the list. Android takes a moment to add them, and drops one without a word. */
  private fun inList(manager: NotificationManager, ids: Set<String>): Set<String> {
    var found = emptySet<String>()
    for (wait in longArrayOf(100, 200, 400, 800)) {
      Thread.sleep(wait)
      runCatching { manager.activeNotifications }.getOrNull()?.let { active ->
        val tags = active.mapNotNullTo(HashSet()) { it.tag }
        found = found + ids.filter { "$TAG_ITEM:$it" in tags }
      }
      if (found.size == ids.size) break
    }
    return found
  }

  /** Posts the newest `room` of `entries` and returns the ids of those that are in the list. */
  private fun post(context: Context, manager: NotificationManager, entries: List<JSONObject>, room: Int): Set<String> {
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
    val newest = entries.sortedByDescending { it.optLong("w") }
    val shown = newest.take(room)
    val later = newest.drop(room)
    // The same for the same entries: put back a second time, they replace themselves and their summary.
    val group = "dayframe-quiet-" + shown.first().optString("id")
    val icons = HashMap<String, Bitmap?>()

    shown.forEachIndexed { index, entry ->
      val pkg = entry.optString("p")
      val id = entry.optString("id")
      val label = entry.optString("l").ifEmpty { pkg }
      val title = entry.optString("t").ifEmpty { label }
      val lines = HiddenText.of(entry).map { HiddenText.line(it, title) }
      // Closed, the newest message; opened, all of them in the order they came.
      val text = lines.last()
      val tap = taps[id] ?: runCatching {
        pm.getLaunchIntentForPackage(pkg)?.let {
          PendingIntent.getActivity(context, ID + 1 + index, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
      }.getOrNull()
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
      if (lines.size > 1 || text.length > 40) {
        builder.setStyle(NotificationCompat.BigTextStyle().bigText(lines.joinToString("\n")))
      }
      runCatching { manager.notify("$TAG_ITEM:$id", ID, builder.build()) }
    }
    val back = inList(manager, shown.mapTo(HashSet()) { it.optString("id") }).onEach { taps.remove(it) }
    // No heading with nothing under it.
    if (back.isEmpty()) return back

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
    shown.take(5).forEach { style.addLine(it.optString("l") + " · " + it.optString("t").ifEmpty { HiddenText.of(it).last().text }) }
    if (later.isNotEmpty()) style.setSummaryText("이전 ${later.size}개: " + counts(later))
    val open = runCatching {
      pm.getLaunchIntentForPackage(context.packageName)?.let {
        PendingIntent.getActivity(context, ID, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      }
    }.getOrNull()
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
    return back
  }

  internal fun appIcon(context: Context, pkg: String): Bitmap? = runCatching {
    val drawable = context.packageManager.getApplicationIcon(pkg)
    Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888).also { bitmap ->
      drawable.setBounds(0, 0, ICON_PX, ICON_PX)
      drawable.draw(Canvas(bitmap))
    }
  }.getOrNull()
}
