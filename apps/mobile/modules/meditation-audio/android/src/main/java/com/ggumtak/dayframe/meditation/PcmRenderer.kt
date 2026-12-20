package com.ggumtak.dayframe.meditation

import android.content.Context
import android.media.*
import android.os.*
import androidx.core.content.ContextCompat
import android.content.BroadcastReceiver
import android.content.Intent
import android.content.IntentFilter
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.*

internal fun now() = SystemClock.elapsedRealtimeNanos()/1000000L

// Exactly one finite queue. The guard can silence it without waiting for the writer or decoder.
internal class PcmRenderer(
  private val ctx: Context, private val source: String, file: File?, private val saved: Long,
  @Volatile var total: Long, interval: Int, ending: Boolean, bed: Double, bell: Double,
  private val event: (String) -> Unit
) {
  private val manager = ctx.getSystemService(AudioManager::class.java)
  private val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
  private val lost = AudioManager.OnAudioFocusChangeListener { if (it < 0) finish("focus") }
  private val request = if (Build.VERSION.SDK_INT >= 26) AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
    .setAudioAttributes(attrs).setWillPauseWhenDucked(true).setOnAudioFocusChangeListener(lost).build() else null
  private val noisy = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) { if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) finish("route") }
  }
  private var device = -1
  private val routing = AudioRouting.OnRoutingChangedListener { r ->
    val id = r.routedDevice?.id ?: return@OnRoutingChangedListener
    if (device != -1 && device != id) finish("route")
    device = id
  }
  private val info = file?.let { inspect(it) }
  private val rate = info?.rate ?: RATE
  private val imported = file
  private fun samples(id: Int): ShortArray {
    val bytes = ctx.resources.openRawResource(id).use { it.readBytes() }
    val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
    return ShortArray(outputFrames(buf.limit(), rate)) { buf.get((it.toLong()*RATE/rate).toInt()) }
  }
  private val loop = when (source) {
    "amb_rain" -> samples(R.raw.amb_rain)
    "amb_waves" -> samples(R.raw.amb_waves)
    "amb_drone" -> samples(R.raw.amb_drone)
    "bgm_dawn" -> samples(R.raw.bgm_dawn)
    "bell" -> samples(R.raw.bell_interval)
    else -> null
  }
  val timeline = Timeline(rate,interval,ending,samples(R.raw.bell_interval),samples(R.raw.bell_end),bed,bell)
  private val size = max(rate*3/10, AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)/2)
  val queuedMs = size*1000L/rate
  private val block = ShortArray(rate/20)
  private val guard = Executors.newSingleThreadScheduledExecutor()
  private val stopped = AtomicBoolean()
  private var track: AudioTrack? = null
  private var song: Song? = null
  @Volatile var anchor = 0L
  @Volatile var frozen = -1L
  @Volatile private var cursor = saved*rate/1000
  @Volatile private var heartbeat = 0L
  private var writer: Thread? = null
  private val stamp = AudioTimestamp()
  private var previousUnderruns = 0
  @Volatile private var driftFrames = 0L
  private var correction = 0L
  fun active() = if (frozen >= 0) frozen else if (anchor == 0L) saved else min(total,saved+now()-anchor)

  @Suppress("DEPRECATION")
  fun start() {
    val focus = if (Build.VERSION.SDK_INT >= 26) manager.requestAudioFocus(request!!)
      else manager.requestAudioFocus(lost,AudioManager.STREAM_MUSIC,AudioManager.AUDIOFOCUS_GAIN)
    check(focus == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
    ContextCompat.registerReceiver(ctx,noisy,IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),ContextCompat.RECEIVER_NOT_EXPORTED)
    if (imported != null) {
      song = Song(imported,info!!,saved)
      song!!.prime()
    }
    val output = AudioTrack.Builder().setAudioAttributes(attrs).setAudioFormat(AudioFormat.Builder()
      .setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
      .setBufferSizeInBytes(size*2).setTransferMode(AudioTrack.MODE_STREAM).build()
    track = output
    output.addOnRoutingChangedListener(routing,Handler(Looper.getMainLooper()))
    while (cursor-saved*rate/1000 < size && cursor < total*rate/1000) {
      if (!write(output, min(block.size,size-(cursor-saved*rate/1000).toInt()),true)) break
    }
    synchronized(this) {
      check(!stopped.get())
      output.play()
      anchor = now()
      heartbeat = anchor
    }
    writer = kotlin.concurrent.thread(name="meditation-pcm") {
      Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
      try {
        while (!stopped.get()) {
          heartbeat = now()
          val remaining = total*rate/1000-cursor
          if (remaining <= 0) { Thread.sleep(10); continue }
          val lag = active()*rate/1000-cursor
          if (lag > rate/5) error("underrun")
          if (lag > 0) {
            repeat(lag.toInt()) { song?.next() }
            cursor += lag
          }
          write(output,block.size,false)
        }
      } catch (_: Throwable) { finish("interrupted") }
    }
    guard.scheduleWithFixedDelay({
      try {
        val elapsed = active()
        val presented = if (output.getTimestamp(stamp)) {
          val age = (System.nanoTime()-stamp.nanoTime).coerceIn(-200000000L,200000000L)
          stamp.framePosition + age*rate/1000000000
        } else output.playbackHeadPosition.toLong()
        val lag = elapsed - saved - presented*1000/rate
        if (elapsed-saved > 500 && elapsed < total-1000) {
          val underruns = output.underrunCount
          if (underruns-previousUnderruns > 2) finish("interrupted")
          previousUnderruns = underruns
          driftFrames = lag.coerceIn(-100L,100L)*rate/1000
        }
        if (now()-heartbeat > 500 || abs(lag) > 450) finish("interrupted")
        else if (elapsed >= total) finish(if (cursor >= total*rate/1000 && lag <= 200) "natural" else "interrupted")
      } catch (_: Throwable) { finish("interrupted") }
    },10,10,TimeUnit.MILLISECONDS)
  }

  private fun write(out: AudioTrack, maxFrames: Int, prime: Boolean): Boolean {
    val end = total*rate/1000
    // Slew the future mix position by up to two frames per block, preserving the finite queue.
    val adjustment = (driftFrames-correction).coerceIn(-2L,2L)
    correction += adjustment
    val count = min(maxFrames.toLong(),end-cursor).toInt()
    for (i in 0 until count) {
      val f = cursor+i
      val sample = song?.next() ?: loop!![(f%loop.size).toInt()].toInt()
      block[i] = timeline.mix(f + (correction * min(end-f, rate.toLong()) / rate),end,sample)
    }
    var offset = 0
    while (offset < count && !stopped.get()) {
      val n = out.write(block,offset,count-offset,AudioTrack.WRITE_NON_BLOCKING)
      check(n >= 0)
      if (n == 0) {
        if (prime) return false
        Thread.sleep(8)
      }
      offset += n
      cursor += n
    }
    return true
  }

  private fun finish(reason: String) { if (silence()) event(reason) }

  @Synchronized fun silence(): Boolean {
    if (!stopped.compareAndSet(false,true)) return false
    frozen = active()
    runCatching { track?.pause(); track?.flush() }
    guard.shutdownNow()
    song?.close()
    return true
  }

  @Suppress("DEPRECATION")
  fun close() {
    silence()
    runCatching { writer?.join(200) }
    runCatching { track?.removeOnRoutingChangedListener(routing); track?.release() }
    runCatching { ctx.unregisterReceiver(noisy) }
    if (Build.VERSION.SDK_INT >= 26) manager.abandonAudioFocusRequest(request!!)
    else manager.abandonAudioFocus(lost)
  }
}
