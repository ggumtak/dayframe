package com.ggumtak.dayframe.meditation

import android.content.Context
import android.media.*
import android.os.*
import android.util.Log
import androidx.core.content.ContextCompat
import android.content.BroadcastReceiver
import android.content.Intent
import android.content.IntentFilter
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.*

internal fun now() = SystemClock.elapsedRealtimeNanos()/1000000L

// Exactly one finite queue. The guard can silence it without waiting for the writer or decoder.
internal class PcmRenderer(
  private val ctx: Context, private val source: String, file: File?, private val saved: Long,
  @Volatile var total: Long, interval: Int, ending: Boolean, bed: Double, bell: Double, fade: Int,
  brief: Boolean, private val event: (String) -> Unit
) {
  private val manager = ctx.getSystemService(AudioManager::class.java)
  private val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
  private val lost = AudioManager.OnAudioFocusChangeListener { focusChanged(it,::finish) }
  // Music the user was playing comes back after a short preview.
  private val gain = if (brief) AudioManager.AUDIOFOCUS_GAIN_TRANSIENT else AudioManager.AUDIOFOCUS_GAIN
  private val request = if (Build.VERSION.SDK_INT >= 26) AudioFocusRequest.Builder(gain)
    .setAudioAttributes(attrs).setWillPauseWhenDucked(false).setOnAudioFocusChangeListener(lost).build() else null
  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) { if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) finish("route") }
  }
  @Volatile var route = -1
    private set
  private fun outputRoute(output: AudioRouting): Int {
    val device = if (Build.VERSION.SDK_INT >= 36) output.routedDevices.singleOrNull() else output.routedDevice
    return when (device?.type) {
      null -> -1
      AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> 0
      else -> device.id.takeIf { it > 0 } ?: -1
    }
  }
  private val routing = AudioRouting.OnRoutingChangedListener { r ->
    synchronized(this) {
      if (!playback.running() || !settled) return@synchronized
      val id = runCatching { outputRoute(r) }.getOrDefault(-1)
      if (route >= 0 && route != id) finish("route") else route = id
    }
  }
  // The four backgrounds are recordings that come with the app. They play and repeat as the owner's own music does.
  private val input = file?.let(::added) ?: when (source) {
    "amb_rain" -> builtIn(ctx,R.raw.amb_rain)
    "amb_waves" -> builtIn(ctx,R.raw.amb_waves)
    "amb_drone" -> builtIn(ctx,R.raw.amb_drone)
    "bgm_dawn" -> builtIn(ctx,R.raw.bgm_dawn)
    else -> null
  }
  private val imported = file != null
  private val info = input?.let { inspect(it) }
  private val rate = info?.rate ?: RATE
  private fun samples(id: Int): ShortArray {
    val bytes = ctx.resources.openRawResource(id).use { it.readBytes() }
    return converted(ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer(),rate)
  }
  private val silent = silentAfter(fade)
  // Nothing is loaded or decoded for a background that is already over.
  private val loop = if (source == "bell" && saved < silent) samples(R.raw.bell_interval) else null
  val timeline = Timeline(rate,interval,ending,samples(R.raw.bell_interval),samples(R.raw.bell_end),bed,bell,fade,saved*rate/1000)
  private val size = max(rate*3/10, AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)/2)
  val queuedMs = size*1000L/rate
  private val block = ShortArray(rate/20)
  private val guard = Executors.newSingleThreadScheduledExecutor()
  private val playback = Playback(saved*rate/1000)
  private var track: AudioTrack? = null
  private var song: Song? = null
  @Volatile var anchor = 0L
  @Volatile var frozen = -1L
  private val cursor get() = playback.cursor
  @Volatile private var heartbeat = 0L
  private var writer: Thread? = null
  private val stamp = AudioTimestamp()
  private var previousUnderruns = 0
  private val stall = Stall()
  // Frames left out to catch up after a gap. They are never presented, and the sound is not late by them.
  @Volatile private var skipped = 0L
  private var minute = saved+60000
  private var hushed = saved >= silent
  @Volatile private var settled = false
  @Volatile private var driftFrames = 0L
  private var correction = 0L
  fun active() = if (frozen >= 0) frozen else if (anchor == 0L) saved else min(total,saved+now()-anchor)

  @Suppress("DEPRECATION")
  fun start(requiredRoute: Int = 0, visible: () -> Boolean = { true }) {
    val focus = if (Build.VERSION.SDK_INT >= 26) manager.requestAudioFocus(request!!)
      else manager.requestAudioFocus(lost,AudioManager.STREAM_MUSIC,gain)
    check(focus == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
    ContextCompat.registerReceiver(ctx,noisy,IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),ContextCompat.RECEIVER_NOT_EXPORTED)
    if (input != null && saved < silent) {
      synchronized(this) {
        check(playback.running())
        // After a pause the app's own sounds begin again: Android places an Ogg file a few milliseconds off after a jump
        // into it, and then its end would no longer meet its beginning.
        song = Song(input,info!!,if (imported) saved else 0,if (imported) Tuning.IMPORTED else 1.0)
      }
      song!!.prime()
    }
    check(playback.running())
    val output = AudioTrack.Builder().setAudioAttributes(attrs).setAudioFormat(AudioFormat.Builder()
      .setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
      .setBufferSizeInBytes(size*2).setTransferMode(AudioTrack.MODE_STREAM).build()
    track = output
    output.addOnRoutingChangedListener(routing,Handler(Looper.getMainLooper()))
    playback.prime(min(size.toLong(),total*rate/1000-cursor)) { remaining ->
      write(output,min(block.size,remaining),true)
    }
    synchronized(this) {
      check(playback.running() && visible())
      // Available devices aren't necessarily the active route. Never probe with audible audio.
      if (requiredRoute > 0) check(output.setVolume(0f) == AudioTrack.SUCCESS)
      output.play()
      heartbeat = now()
    }
    writer = kotlin.concurrent.thread(name="meditation-pcm") {
      Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
      try {
        while (playback.running()) {
          heartbeat = now()
          val remaining = total*rate/1000-cursor
          if (remaining <= 0) { Thread.sleep(10); continue }
          val lag = active()*rate/1000-cursor
          // Half a second, as for the heartbeat: earlier gaps may have used up the lead that hides a new one.
          if (lag > rate/2) error("underrun")
          if (lag > 0) {
            repeat(lag.toInt()) { check(playback.running()); song?.next() }
            playback.cursor += lag
            skipped += lag
          }
          if (song != null && cursor >= timeline.silentFrom) synchronized(this) { song?.close(); song = null }
          write(output,block.size,false)
        }
      } catch (_: Throwable) { finish("stalled") }
    }
    anchor = heard(output)
    settle(output,requiredRoute)
    guard.scheduleWithFixedDelay({
      try {
        val elapsed = active()
        val lag = elapsed - saved - ((presented(output) ?: output.playbackHeadPosition.toLong())+skipped)*1000/rate
        val written = cursor >= total*rate/1000
        val underruns = output.underrunCount
        if (elapsed-saved > 500 && elapsed < total-1000 && !written) {
          if (underruns-previousUnderruns > 2) finish("stalled")
          driftFrames = lag.coerceIn(-100L,100L)*rate/1000
        }
        previousUnderruns = underruns
        if (route < 0 && elapsed-saved < 5000) synchronized(this) { if (playback.running()) route = outputRoute(output) }
        if (now()-heartbeat > 500 || stall.check(lag,written)) finish("stalled")
        else when (tail(saved+now()-anchor-total,written,lag)) {
          Tick.NATURAL -> finish("natural")
          Tick.STALLED -> finish("stalled")
          // Uses this running check, so nothing extra wakes the phone and it ends with the sound.
          Tick.WAIT -> {
            if (elapsed >= minute && elapsed < total) { minute = elapsed+60000; event("minute") }
            if (!hushed && elapsed >= silent) { hushed = true; event("silent") }
          }
        }
      } catch (_: Throwable) { finish("stalled") }
    },50,50,TimeUnit.MILLISECONDS)
  }

  private fun presented(output: AudioTrack): Long? {
    if (!output.getTimestamp(stamp) || stamp.framePosition <= 0) return null
    val age = (System.nanoTime()-stamp.nanoTime).coerceIn(-200000000L,200000000L)
    return stamp.framePosition + age*rate/1000000000
  }

  // Session time starts with the first frame that reaches the output, however long the output takes to wake.
  private fun heard(output: AudioTrack): Long {
    val from = now()
    while (true) {
      check(playback.running() && now()-from < 3000)
      val frames = presented(output) ?: output.playbackHeadPosition.toLong().takeIf { it > 0 && now()-from > 1000 }
      if (frames != null) return now() - frames*1000/rate
      Thread.sleep(10)
    }
  }

  // Resuming on private output stays muted until Android reports that same device.
  private fun settle(output: AudioTrack, required: Int) {
    val until = now()+500
    var device = outputRoute(output)
    while (required > 0 && device != required && now() < until) {
      check(playback.running())
      Thread.sleep(10)
      device = outputRoute(output)
    }
    synchronized(this) {
      check(playback.running())
      if (required > 0) {
        if (device != required) throw RouteChanged()
        check(output.setVolume(1f) == AudioTrack.SUCCESS)
      }
      route = device
      settled = true
    }
  }

  private fun write(out: AudioTrack, maxFrames: Int, prime: Boolean) {
    check(playback.running())
    val end = total*rate/1000
    // Slew the future mix position by up to two frames per block, preserving the finite queue.
    val adjustment = (driftFrames-correction).coerceIn(-2L,2L)
    correction += adjustment
    val count = min(maxFrames.toLong(),end-cursor).toInt()
    for (i in 0 until count) {
      check(playback.running())
      val f = cursor+i
      val sample = if (f >= timeline.silentFrom) 0 else song?.next() ?: loop!![(f%loop.size).toInt()].toInt()
      block[i] = timeline.mix(f + (correction * min(end-f, rate.toLong()) / rate),end,sample)
      if (traced) trace(f,block[i])
    }
    // After play(), use backpressure. The independent guard pauses and flushes a stalled track.
    playback.submit(count) { offset, remaining ->
      out.write(block,offset,remaining,if (prime) AudioTrack.WRITE_NON_BLOCKING else AudioTrack.WRITE_BLOCKING)
    }
  }

  // The loudest sample of each second, for the emulator test: adb shell setprop log.tag.DayframeMeditation DEBUG
  private val traced = Log.isLoggable("DayframeMeditation",Log.DEBUG)
  private var second = -1L
  private var peak = 0
  private fun trace(frame: Long, sample: Short) {
    if (frame/rate != second) {
      if (second >= 0) Log.d("DayframeMeditation","second $second peak $peak")
      second = frame/rate
      peak = 0
    }
    peak = max(peak,abs(sample.toInt()))
  }

  private fun finish(reason: String) { if (silence(reason == "stalled")) event(reason) }

  @Synchronized fun silence(stalled: Boolean = false): Boolean {
    if (!playback.stop()) return false
    frozen = if (stalled) stalledAt(saved,anchor,heartbeat,active()) else active()
    route = pausedRoute(route,runCatching { track?.let(::outputRoute) ?: -1 }.getOrDefault(-1))
    runCatching { track?.pause() }
    runCatching { track?.flush() }
    guard.shutdownNow()
    song?.close()
    return true
  }

  @Suppress("DEPRECATION")
  fun close() {
    silence()
    runCatching { writer?.join(200) }
    runCatching { track?.removeOnRoutingChangedListener(routing) }
    runCatching { track?.release() }
    runCatching { ctx.unregisterReceiver(noisy) }
    runCatching {
      if (Build.VERSION.SDK_INT >= 26) manager.abandonAudioFocusRequest(request!!)
      else manager.abandonAudioFocus(lost)
    }
  }
}

internal class RouteChanged : IllegalStateException()
