package com.ggumtak.dayframe.focuslive

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

/**
 * A soft two-note chime when a focus round or a break ends, played at media volume and only while earphones
 * (wired, USB or Bluetooth) are connected, so a quiet room never hears it. The moments are set by JavaScript and
 * kept here with an exact alarm, so the chime is on time even while the app sleeps.
 */
internal object FocusChime {
  private const val REQ_CHIME = 42108
  private const val SAMPLE_RATE = 44_100
  // Share of the media volume: "살짝" next to music.
  private const val LOUDNESS = 0.22
  // A chime more than this late (the phone was off) is skipped rather than played out of place.
  private const val STALE_MS = 90_000L

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences("focus-chime", Context.MODE_PRIVATE)

  private data class Chime(val at: Long, val rising: Boolean)

  private fun read(context: Context): List<Chime> = runCatching {
    val array = JSONArray(prefs(context).getString("chimes", "[]"))
    (0 until array.length()).map { array.getJSONObject(it) }.map { Chime(it.getLong("at"), it.optBoolean("rising")) }
  }.getOrDefault(emptyList())

  private fun write(context: Context, chimes: List<Chime>) {
    val array = JSONArray()
    chimes.forEach { array.put(JSONObject().put("at", it.at).put("rising", it.rising)) }
    prefs(context).edit().putString("chimes", array.toString()).apply()
  }

  /** `json`: `[{ at, rising }]`; an empty list cancels. Replaces what was set before. */
  @Synchronized
  fun set(context: Context, json: String) {
    val app = context.applicationContext
    val now = System.currentTimeMillis()
    val chimes = runCatching {
      val array = JSONArray(json)
      (0 until array.length()).map { array.getJSONObject(it) }
        .map { Chime(it.getLong("at"), it.optBoolean("rising")) }
    }.getOrDefault(emptyList()).filter { it.at > now }.sortedBy { it.at }
    write(app, chimes)
    schedule(app, chimes.firstOrNull()?.at)
  }

  /** The alarm went off: play what is due (once, even if two moments fell together) and set the next alarm. */
  @Synchronized
  fun onAlarm(context: Context) {
    val app = context.applicationContext
    val now = System.currentTimeMillis()
    val all = read(app)
    val due = all.filter { it.at <= now + 1500 }
    val rest = all.filter { it.at > now + 1500 }
    write(app, rest)
    schedule(app, rest.firstOrNull()?.at)
    val last = due.lastOrNull() ?: return
    if (now - last.at <= STALE_MS) play(app, last.rising)
  }

  /** Earphones of any kind: wired, USB, Bluetooth audio, hearing aids. A Bluetooth car or speaker counts too. */
  fun earphonesConnected(context: Context): Boolean {
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
    val kinds = mutableSetOf(
      AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_USB_HEADSET,
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) kinds += AudioDeviceInfo.TYPE_HEARING_AID
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) kinds += AudioDeviceInfo.TYPE_BLE_HEADSET
    return runCatching { audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in kinds } }.getOrDefault(false)
  }

  /** Plays the chime if earphones are connected. Returns whether it played. */
  fun play(context: Context, rising: Boolean): Boolean {
    if (!earphonesConnected(context)) return false
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    val pcm = synthesize(rising)
    return runCatching {
      val track = AudioTrack.Builder()
        .setAudioAttributes(attributes)
        .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(SAMPLE_RATE)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
        .setTransferMode(AudioTrack.MODE_STATIC)
        .setBufferSizeInBytes(pcm.size * 2)
        .build()
      track.write(pcm, 0, pcm.size)
      // Music playing in the earphones dips for the moment instead of pausing.
      val focus = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attributes).build()
          .also { audio.requestAudioFocus(it) }
      } else null
      track.play()
      val lengthMs = pcm.size * 1000L / SAMPLE_RATE
      Handler(Looper.getMainLooper()).postDelayed({
        runCatching { track.stop() }
        runCatching { track.release() }
        if (focus != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) runCatching { audio.abandonAudioFocusRequest(focus) }
      }, lengthMs + 250)
      true
    }.getOrDefault(false)
  }

  /** Two bell-like notes: rising (E5 to A5) as focus begins, falling (A5 to E5) as it ends. */
  private fun synthesize(rising: Boolean): ShortArray {
    val low = 659.25
    val high = 880.0
    val notes = if (rising) listOf(low, high) else listOf(high, low)
    val noteSamples = (SAMPLE_RATE * 0.32).toInt()
    val gap = (SAMPLE_RATE * 0.09).toInt()
    val out = ShortArray(noteSamples * 2 + gap)
    notes.forEachIndexed { n, freq ->
      val offset = n * (noteSamples + gap)
      for (i in 0 until noteSamples) {
        val t = i.toDouble() / SAMPLE_RATE
        val attack = min(1.0, t / 0.008)
        val envelope = attack * exp(-t * 7.5)
        val wave = sin(2 * PI * freq * t) + 0.25 * sin(4 * PI * freq * t)
        val index = offset + i
        if (index in out.indices) {
          val mixed = out[index] + (wave / 1.25 * envelope * LOUDNESS * Short.MAX_VALUE)
          out[index] = mixed.coerceIn(Short.MIN_VALUE.toDouble(), Short.MAX_VALUE.toDouble()).toInt().toShort()
        }
      }
    }
    return out
  }

  private fun alarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context, REQ_CHIME,
    Intent(context, FocusLiveActionReceiver::class.java).setAction(FocusLiveActionReceiver.ACTION_CHIME),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  private fun schedule(context: Context, at: Long?) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = alarmIntent(context)
    runCatching { alarms.cancel(intent) }
    if (at == null) return
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    runCatching {
      if (exact) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
    }.onFailure { runCatching { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent) } }
  }
}
