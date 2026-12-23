package com.ggumtak.dayframe.meditation

import android.content.Context
import android.media.*
import android.net.Uri
import android.os.CancellationSignal
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.math.*

internal fun label(raw: String) = raw.replace(Regex("[\\p{C}/\\\\]"), "").trim().take(80).ifBlank { "♪" }

/** What the app says about a file that was not added. Anything else is a file that cannot be played. */
internal class Refused(val code: String) : Exception(code)
internal const val TOO_LONG = "E_LONG"
internal const val FULL = "E_FULL"
private const val FILE_MAX = 500000000L
private const val ALL_MAX = 2000000000L
private const val PHONE_MIN = 100000000L

// A length the cutter followed to the end is real. Any other one is only what the file says.
internal fun tooLong(cutter: Cutter, statedMs: Long) =
  cutter.end < 0 && (cutter.lost || cutter.ms == 0L) && statedMs > KEEP_MS+1000

internal class ImportJob(val journal: Journal, private val progress: () -> Unit) {
  private val id = UUID.randomUUID().toString()
  private val part = File(journal.tracks, "$id.part")
  private val short = File(journal.tracks, "$id.short")
  private val opening = CancellationSignal()
  @Volatile private var cancelled = false
  @Volatile private var input: Closeable? = null
  /** Of the whole file, so a long song is done well before 100. */
  @Volatile var percent = 0
    private set
  /** Only the first part of the song was kept. */
  @Volatile var trimmed = false
    private set

  fun cancel() {
    cancelled = true
    // A slow provider must hold up neither the player nor the app.
    kotlin.concurrent.thread { runCatching { opening.cancel() }; runCatching { input?.close() } }
  }

  // Only ever reads the owner's file. The copy is what gets shortened.
  fun copy(ctx: Context, uri: Uri) {
    require(uri.scheme == "content")
    val files = journal.tracks.listFiles() ?: error("directory")
    if (files.size >= 30) throw Refused(FULL)
    val room = ALL_MAX - files.sumOf { it.length() }
    val cutter = Cutter(KEEP_MS)
    var total = 0L
    ctx.contentResolver.openAssetFileDescriptor(uri,"r",opening)!!.use { source ->
      val size = source.length
      source.createInputStream().use { stream ->
        input = stream
        part.outputStream().use { out ->
          val block = ByteArray(65536)
          while (!cancelled) {
            val n = stream.read(block)
            if (n < 0) break
            check(n > 0)
            total += n
            if (total > FILE_MAX) throw Refused(TOO_LONG)
            if (total > room || part.usableSpace < PHONE_MIN) throw Refused(FULL)
            out.write(block,0,n)
            if (cutter.feed(block,n)) break
            if (size > 0) (total*100/size).toInt().coerceAtMost(99).let { if (it >= percent+5) { percent = it; progress() } }
          }
          out.fd.sync()
        }
      }
    }
    check(!cancelled)
    if (cutter.end >= 0) {
      RandomAccessFile(part,"rw").use { cutter.finish(it); it.fd.sync() }
      trimmed = true
    }
    var info = inspect(part)
    if (tooLong(cutter,info.frames*1000/info.rate)) {
      if (!cutter.mp4) throw Refused(TOO_LONG)
      shorten()
      info = inspect(part)
      trimmed = true
    }
    probe(info,0)
    // The stated length is a guess for a variable-bitrate MP3 without a length header. If nothing plays there, read to
    // the real end. Playback finds that end by itself and repeats from there.
    if (runCatching { probe(info,info.frames-info.rate) }.isFailure)
      probe(info,checkNotNull(lateStart(info.frames,realFrames(info.rate),info.rate)))
  }
  // An MP4 file keeps its index in one place, so its first packets are written into a new file, unchanged.
  private fun shorten() {
    val ex = open(part)
    var out: MediaMuxer? = null
    try {
      ex.selectTrack(0)
      val format = ex.getTrackFormat(0)
      if (part.usableSpace < PHONE_MIN) throw Refused(FULL)
      val muxer = runCatching { MediaMuxer(short.path,MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).also { out = it } }.getOrThrow()
      val track = runCatching { muxer.addTrack(format) }.getOrElse { throw Refused(TOO_LONG) }
      muxer.start()
      val packet = ByteBuffer.allocateDirect(262144)
      val about = MediaCodec.BufferInfo()
      while (true) {
        check(!cancelled)
        val size = ex.readSampleData(packet,0)
        if (size < 0 || ex.sampleTime >= KEEP_MS*1000) break
        about.set(0,size,max(0L,ex.sampleTime),MediaCodec.BUFFER_FLAG_KEY_FRAME)
        muxer.writeSampleData(track,packet,about)
        if (!ex.advance()) break
      }
      muxer.stop()
    } finally { runCatching { out?.release() }; ex.release() }
    RandomAccessFile(short,"rw").use { it.fd.sync() }
    check(short.renameTo(part))
  }
  private fun probe(info: AudioInfo, start: Long) {
    var frames = 0
    decode(part,info,start,{ cancelled || frames >= info.rate/2 }) { frames++ }
    check(frames >= info.rate/3 && !cancelled)
  }
  // Reads the packets without decoding them.
  private fun realFrames(rate: Int): Long {
    val ex = open(part)
    try {
      ex.selectTrack(0)
      var last = 0L
      while (ex.sampleTime >= 0) {
        check(!cancelled)
        last = ex.sampleTime
        if (!ex.advance()) break
      }
      return last*rate/1000000
    } finally { ex.release() }
  }

  fun publish(name: String) {
    check(!cancelled && part.renameTo(File(journal.tracks,id)))
    journal.edit { it.getJSONObject("tracks").put(id,label(name)); it.put("local",id) }
  }
  fun cleanup() { part.delete(); short.delete() }
}

/** Android's media service now and then refuses a good file, however often it is asked for it in the same way. So every
 * further attempt opens it in another way. A file that no way opens cannot be played. */
internal fun <T> insist(ways: List<() -> T>, waits: List<Long> = listOf(0,100,300,600)): T {
  for ((i,wait) in waits.withIndex()) {
    try { return ways[i % ways.size]() } catch (e: java.io.IOException) { Thread.sleep(wait) }
  }
  return ways[waits.size % ways.size]()
}
private class Reader(file: File) : MediaDataSource() {
  private val source = RandomAccessFile(file,"r")
  override fun getSize() = source.length()
  @Synchronized override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
    if (size == 0) return 0
    source.seek(position)
    return source.read(buffer,offset,size)
  }
  override fun close() = source.close()
}
private fun open(file: File): MediaExtractor {
  var tries = 0
  fun way(name: String, set: (MediaExtractor) -> Unit): () -> MediaExtractor = {
    val ex = MediaExtractor()
    try { set(ex) } catch (e: Throwable) {
      ex.release()
      tries++
      Log.w("DayframeMeditation","refused by $name, ${file.length()} bytes")
      throw e
    }
    if (tries > 0) Log.w("DayframeMeditation","opened after $tries refusals by $name")
    ex
  }
  return insist(listOf(
    way("path") { it.setDataSource(file.path) },
    way("descriptor") { ex -> file.inputStream().use { ex.setDataSource(it.fd,0,file.length()) } },
    way("reader") { ex ->
      val reader = Reader(file)
      try { ex.setDataSource(reader) } catch (e: Throwable) { reader.close(); throw e }
    },
  ))
}

internal val RATES = listOf(22050,24000,32000,44100,48000) // Speech is often recorded at the first two.
internal data class AudioInfo(val rate: Int, val frames: Long)
internal fun inspect(file: File): AudioInfo {
  val ex = open(file)
  try {
    require(ex.trackCount == 1 && ex.drmInitData == null)
    val f = ex.getTrackFormat(0)
    require(f.getString(MediaFormat.KEY_MIME) in listOf("audio/mpeg","audio/mp4a-latm","audio/raw","audio/flac","audio/vorbis","audio/opus"))
    val rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
    val duration = f.getLong(MediaFormat.KEY_DURATION)
    require(rate in RATES && duration in 5000000L..10800000000L)
    require(f.getInteger(MediaFormat.KEY_CHANNEL_COUNT) in 1..2)
    return AudioInfo(rate,duration*rate/1000000L)
  } finally { ex.release() }
}

// Where to check a file whose stated end is silent. Null when the file is too short or its length was not the problem.
internal fun lateStart(stated: Long, real: Long, rate: Int) =
  if (real >= 5L*rate && real < stated) real-rate else null

// The length read at import is an estimate for some variable-bitrate files. Loop where the sound really ends,
// but refuse a file that decodes to almost nothing. Null means the stream is broken.
internal fun loopEnd(frame: Long, start: Long, end: Long, rate: Int): Long? = when {
  frame >= end -> end
  frame - start < rate -> null
  else -> frame
}

// A song that was cut stops in the middle of the music. Let it die away and come back instead of jumping.
private fun cutFade(rate: Int) = rate*Tuning.CUT_FADE_MS/1000
private fun cutReturn(rate: Int) = rate*Tuning.CUT_RETURN_MS/1000
internal fun seam(frame: Long, end: Long, rate: Int, again: Long): Double = when {
  end < (KEEP_MS-1000)*rate/1000 -> 1.0
  end-frame < cutFade(rate) -> (end-frame).toDouble()/cutFade(rate)
  again >= 0 && frame-again < cutReturn(rate) -> (frame-again).toDouble()/cutReturn(rate)
  else -> 1.0
}

private fun interface SampleSink { fun emit(sample: Int) }

// Decode on a producer only. Seek before the resume cursor, then trim by output PTS.
// MediaCodec handles gapless delay/padding from the extractor format.
private fun decode(file: File, info: AudioInfo, start: Long, done: () -> Boolean, sink: SampleSink) {
  val ex = open(file)
  var codec: MediaCodec? = null
  try {
    ex.selectTrack(0)
    val f = ex.getTrackFormat(0)
    if (start > 0) ex.seekTo(max(0L,start-info.rate)*1000000/info.rate, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    val decoder = MediaCodec.createDecoderByType(f.getString(MediaFormat.KEY_MIME)!!)
    codec = decoder
    decoder.configure(f,null,null,0)
    decoder.start()
    val bi = MediaCodec.BufferInfo()
    var eof = false
    var channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
    var last = SystemClock.elapsedRealtime()
    var started = false
    while (!done()) {
      check(SystemClock.elapsedRealtime()-last < 5000)
      val i = if (eof) -1 else decoder.dequeueInputBuffer(1000)
      if (i >= 0) {
        val size = ex.readSampleData(decoder.getInputBuffer(i)!!,0)
        eof = size < 0
        decoder.queueInputBuffer(i,0,max(0,size),max(0L,ex.sampleTime),if (eof) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
        if (!eof) ex.advance()
      }
      val o = decoder.dequeueOutputBuffer(bi,2000)
      if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
        val fmt = decoder.outputFormat
        channels = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
        require(channels in 1..2 && fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) == info.rate)
        require(!fmt.containsKey(MediaFormat.KEY_PCM_ENCODING) || fmt.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_16BIT)
      }
      if (o < 0) continue
      if (bi.size > 0) {
        val buf = decoder.getOutputBuffer(o)!!.order(ByteOrder.LITTLE_ENDIAN)
        buf.position(bi.offset)
        var frame = (bi.presentationTimeUs*info.rate+500000)/1000000
        repeat(bi.size/(2*channels)) {
          if (done()) return
          val a = buf.short.toInt()
          val v = if (channels == 2) (a+buf.short.toInt())/2 else a
          if (started || frame >= start) {
            if (!started) require(frame - start < info.rate/4)
            started = true
            sink.emit(v)
          }
          frame++
        }
        last = SystemClock.elapsedRealtime()
      }
      decoder.releaseOutputBuffer(o,false)
      if (bi.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
    }
  } finally { try { codec?.release() } finally { ex.release() } }
}

internal class Song(file: File, val info: AudioInfo, startMs: Long) : Closeable {
  private val ready = ArrayBlockingQueue<ShortArray>(40)
  private val free = ArrayBlockingQueue<ShortArray>(42)
  private var block = ShortArray(0)
  private var index = 0
  @Volatile private var closed = false
  @Volatile private var failed = false
  private val worker = kotlin.concurrent.thread(name="meditation-decode") {
    try {
      val rate = info.rate
      repeat(42) { free.put(ShortArray(rate/20)) }
      val overlap = rate*Tuning.SEAM_MS/1000
      val head = ShortArray(overlap)
      var pos = 0
      decode(file,info,0,{ closed || pos == overlap }) { head[pos++] = it.toShort() }
      var start = startMs*rate/1000
      var end = info.frames
      if (start >= end) start = overlap + (start-overlap)%(end-overlap)
      var buf = free.take()
      var at = 0
      var again = -1L // Where this pass began, once the song repeats.
      while (!closed) {
        var frame = start
        decode(file,info,start,{ closed || frame >= end }) { value ->
          val j = (frame - (end-overlap)).toInt()
          val mixed = if (j < 0) value else (value*(overlap-j)+head[j]*j)/overlap
          buf[at++] = (mixed * Tuning.IMPORTED * seam(frame,end,rate,again)).toInt().toShort()
          if (at == buf.size) {
            ready.put(buf)
            buf = free.take()
            at = 0
          }
          frame++
        }
        if (closed) break
        val real = loopEnd(frame,start,end,rate)
        // A resume point can fall past the real end. Only the first pass may start anywhere but the beginning.
        if (real != null) end = real else check(start > overlap)
        start = overlap.toLong()
        again = start
      }
    } catch (_: Throwable) { failed = true }
  }
  fun prime() {
    val deadline = SystemClock.elapsedRealtime()+4000
    while (true) {
      check(!closed && !failed && SystemClock.elapsedRealtime() < deadline)
      block = ready.poll(25,TimeUnit.MILLISECONDS) ?: continue
      break
    }
    val until = SystemClock.elapsedRealtime()+3000
    while (ready.size < 10 && !closed && !failed && SystemClock.elapsedRealtime()<until) Thread.sleep(5)
    check(!closed && !failed)
  }
  fun next(): Int {
    if (index == block.size) {
      free.add(block)
      block = ready.poll() ?: error("decoder stalled")
      index = 0
    }
    return block[index++].toInt()
  }
  override fun close() { closed = true; worker.interrupt() }
}
