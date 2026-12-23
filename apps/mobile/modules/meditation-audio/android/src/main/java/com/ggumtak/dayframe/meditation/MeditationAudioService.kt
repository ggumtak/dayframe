package com.ggumtak.dayframe.meditation

import android.app.*
import android.content.*
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject

internal const val CHANNEL = "meditation-playback-v1"
// Vibrates, without a sound. Android decides whether it may: silent mode, Do Not Disturb and the owner's own settings count.
internal const val ALERT = "meditation-paused-v1"
internal const val SLOT = 42370
/** `alert`: the session has just paused by itself. Any later update of the same notification stays quiet. */
internal fun notification(c: Context, row: JSONObject? = null, alert: Boolean = false): Notification {
  val title = c.getString(R.string.meditation_name)
  val manager = c.getSystemService(NotificationManager::class.java)
  if (Build.VERSION.SDK_INT >= 26) {
    val channel = NotificationChannel(CHANNEL,title,NotificationManager.IMPORTANCE_LOW)
    channel.setSound(null,null)
    channel.enableVibration(false)
    manager.createNotificationChannel(channel)
    val paused = NotificationChannel(ALERT,c.getString(R.string.meditation_paused),NotificationManager.IMPORTANCE_DEFAULT)
    paused.setSound(null,null)
    paused.vibrationPattern = longArrayOf(0,300)
    paused.enableVibration(true)
    manager.createNotificationChannel(paused)
  }
  val why = when (row?.optString("cause")) {
    "focus" -> R.string.meditation_paused_focus
    "route" -> R.string.meditation_paused_route
    "stalled" -> R.string.meditation_paused_stalled
    else -> 0
  }
  val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
  val link = Intent(Intent.ACTION_VIEW,Uri.parse("dayframe://focus")).setPackage(c.packageName)
    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
  val open = PendingIntent.getActivity(c,SLOT,link,flags)
  val b = NotificationCompat.Builder(c,if (why == 0) CHANNEL else ALERT).setContentTitle(title).setSilent(!alert)
    .setSmallIcon(android.R.drawable.ic_media_play).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
    .setOnlyAlertOnce(!alert).setOngoing(true).setContentIntent(open)
  if (row != null) {
    val paused = row.getString("phase") == "paused"
    val total = row.getLong("total")
    val sound = when (row.getString("source")) {
      "amb_rain" -> R.string.meditation_rain
      "amb_waves" -> R.string.meditation_waves
      "amb_drone" -> R.string.meditation_drone
      "bgm_dawn" -> R.string.meditation_dawn
      else -> R.string.meditation_private
    }
    val active = row.getLong("active") + if (paused) 0L else now()-row.getLong("anchor")
    b.setContentText(if (why != 0) c.getString(why) else c.getString(R.string.meditation_title,
      c.getString(if (active >= silentAfter(fade(row))) R.string.meditation_silent else sound),total/60000))
    if (paused) b.setOngoing(false).setShowWhen(false).setTimeoutAfter(maxOf(1L,row.getLong("expires")-now()))
      .setContentTitle(c.getString(R.string.meditation_pause))
    else b.setUsesChronometer(true).setChronometerCountDown(true)
      .setWhen(System.currentTimeMillis()+total-active)
    fun action(name: String, label: Int) {
      val intent = Intent(c,MeditationActionReceiver::class.java).setAction(name)
        .setData(Uri.parse("meditation://action/"+row.getString("id")+"/"+row.getLong("generation")+"/"+name))
      b.addAction(0,c.getString(label),PendingIntent.getBroadcast(c,0,intent,flags))
    }
    if (!paused) action("pause",R.string.meditation_pause)
    else if (row.optString("reason") == "route") b.addAction(0,c.getString(R.string.meditation_resume),open)
    else action("resume",R.string.meditation_resume)
    action("save",R.string.meditation_stop)
  }
  return b.build()
}

class MeditationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val parts = intent.data?.pathSegments ?: return
    if (parts.size != 3) return
    val result = goAsync()
    Transport.submit {
      try { Transport.shade(context.applicationContext,parts[0],parts[1].toLong(),parts[2]) }
      finally { result.finish() }
    }
  }
}

class MeditationAudioService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val promoted = runCatching {
      ServiceCompat.startForeground(this,SLOT,notification(this),
        if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0)
    }.isSuccess
    Transport.submit { Transport.ready(this,startId,intent?.getStringExtra("token"),promoted) }
    return START_NOT_STICKY
  }
  override fun onDestroy() {
    Transport.submit { Transport.destroyed(this) }
    super.onDestroy()
  }
}
