package com.ggumtak.dayframe.meditation

import java.io.RandomAccessFile

internal const val KEEP_MS = 2400000L // The first 40 minutes of a long file.

/**
 * Follows a sound file while it is copied and says at which byte its first minutes end. The copy is then cut there
 * without decoding it. Input is untrusted: every length is checked against what has arrived, at most one page or frame
 * is held in memory, and a file that makes no sense is simply not cut (`end` stays -1).
 */
internal class Cutter(private val keepMs: Long) {
  private enum class Kind { START, OGG, MP3, ADTS, WAV, FLAC, LOST }
  private var kind = Kind.START
  /** The index of an MP4 file may stand at its end, so it cannot be followed. */
  var mp4 = false
    private set
  /** This file cannot be cut. It can still be kept whole. */
  val lost get() = kind == Kind.LOST
  var ms = 0L
    private set
  var end = -1L
    private set
  private var patch: (RandomAccessFile) -> Unit = {}

  private val buf = ByteArray(196608)
  private var size = 0
  private var at = 0L // The place of buf[0] in the file.
  private var skip = 0L

  /** True once the rest of the file is not needed. */
  fun feed(bytes: ByteArray, count: Int): Boolean {
    var from = 0
    while (from < count && end < 0 && kind != Kind.LOST) {
      if (skip > 0) {
        val n = minOf(skip,(count-from).toLong())
        from += n.toInt(); skip -= n; at += n
        continue
      }
      val n = minOf(count-from,buf.size-size)
      System.arraycopy(bytes,from,buf,size,n)
      size += n; from += n
      consume()
    }
    return end >= 0
  }
  private fun consume() {
    var p = 0
    while (end < 0 && kind != Kind.LOST) {
      val used = step(p)
      if (used <= 0) break
      if (used > size-p) { skip = used-(size-p); p = size; break }
      p += used.toInt()
    }
    if (p == 0 && size == buf.size) kind = Kind.LOST
    System.arraycopy(buf,p,buf,0,size-p)
    at += p
    size -= p
  }
  /** Shortens the copied file and corrects the lengths written inside it. */
  fun finish(file: RandomAccessFile) { file.setLength(end); patch(file) }

  private fun u8(i: Int) = buf[i].toInt() and 255
  private fun be32(i: Int) = (u8(i).toLong() shl 24) or (u8(i+1).toLong() shl 16) or (u8(i+2).toLong() shl 8) or u8(i+3).toLong()
  private fun le32(i: Int) = u8(i).toLong() or (u8(i+1).toLong() shl 8) or (u8(i+2).toLong() shl 16) or (u8(i+3).toLong() shl 24)
  private fun text(i: Int, s: String) = i+s.length <= size && s.indices.all { u8(i+it) == s[it].code }

  // Bytes used from p. More than there are means: skip them. 0 means: wait for more.
  private fun step(p: Int): Long = when (kind) {
    Kind.START -> start(p)
    Kind.OGG -> ogg(p)
    Kind.MP3 -> mp3(p)
    Kind.ADTS -> adts(p)
    Kind.WAV -> wav(p)
    Kind.FLAC -> flac(p)
    Kind.LOST -> 0
  }
  private fun lose(): Long { kind = Kind.LOST; return 0 }
  private fun start(p: Int): Long {
    if (size-p < 12) return 0
    if (text(p,"ID3")) return 10L + ((u8(p+6) and 127) shl 21) + ((u8(p+7) and 127) shl 14) +
      ((u8(p+8) and 127) shl 7) + (u8(p+9) and 127) + if (u8(p+5) and 16 != 0) 10 else 0
    kind = when {
      text(p,"OggS") -> Kind.OGG
      text(p,"RIFF") && text(p+8,"WAVE") -> Kind.WAV
      text(p,"fLaC") -> Kind.FLAC
      text(p+4,"ftyp") -> { mp4 = true; Kind.LOST }
      u8(p) == 255 && u8(p+1) and 0xf6 == 0xf0 -> Kind.ADTS
      else -> Kind.MP3
    }
    return when (kind) { Kind.WAV -> 12; Kind.FLAC -> 4; else -> step(p) }
  }

  // --- MP3 and ADTS: frames with their own length. The next header must agree before a frame counts.
  private var units = 0L // Samples so far.
  private var frames = 0L
  private var first = -1L
  private var rate = 0
  private var agreed = false
  private var tag = -1L
  private var tagFlags = 0
  private val seconds = ArrayList<Long>() // Where each second starts, for the seek table.

  private fun count(p: Int, length: Int, samples: Int): Long {
    if (first < 0) first = at+p
    ms = units*1000/rate
    if (units*1000 >= keepMs*rate) { end = at+p; return 0 }
    while (seconds.size <= units/rate) seconds.add(at+p)
    units += samples
    frames++
    return length.toLong()
  }
  private fun mp3(p: Int): Long {
    if (size-p < 4) return 0
    val version = (u8(p+1) shr 3) and 3
    val bits = u8(p+2) shr 4
    val rates = (u8(p+2) shr 2) and 3
    if (u8(p) != 255 || u8(p+1) and 0xe0 != 0xe0 || version == 1 || (u8(p+1) shr 1) and 3 != 1 || bits !in 1..14 || rates == 3) {
      agreed = false
      return 1
    }
    val one = version == 3
    val kbps = (if (one) MP3_1 else MP3_2)[bits]
    val hz = intArrayOf(44100,48000,32000)[rates] / when (version) { 3 -> 1; 2 -> 2; else -> 4 }
    val length = (if (one) 144000 else 72000)*kbps/hz + ((u8(p+2) shr 1) and 1)
    if (size-p < length+4) return 0
    val next = p+length
    val same = u8(next) == 255 && u8(next+1) and 0xfe == u8(p+1) and 0xfe && u8(next+2) and 12 == u8(p+2) and 12
    if (!same && !agreed) return 1
    agreed = same
    if (first < 0) {
      rate = hz
      first = at+p
      val x = p + 4 + if (u8(p+3) shr 6 == 3) (if (one) 17 else 9) else (if (one) 32 else 17)
      if (length >= x-p+120 && (text(x,"Xing") || text(x,"Info"))) {
        tag = at+x
        tagFlags = u8(x+7)
        patch = ::patchXing
        return length.toLong()
      }
      // Its table cannot be shortened in place. Without the mark it is one silent frame.
      if (length >= 58 && text(p+36,"VBRI")) { val v = at+p+36; patch = { it.seek(v); it.write(ByteArray(4)) }; return length.toLong() }
    }
    if (hz != rate) return lose()
    return count(p,length,if (one) 1152 else 576)
  }
  private fun patchXing(f: RandomAccessFile) {
    f.seek(tag+8)
    if (tagFlags and 1 != 0) f.writeInt(frames.toInt())
    if (tagFlags and 2 != 0) f.writeInt((end-first).toInt())
    if (tagFlags and 4 != 0) f.write(ByteArray(100) {
      ((seconds[(it*seconds.size/100).coerceAtMost(seconds.size-1)]-first)*256/(end-first)).coerceIn(0,255).toByte()
    })
  }
  private fun adts(p: Int): Long {
    if (size-p < 7) return 0
    val rates = (u8(p+2) shr 2) and 15
    val length = ((u8(p+3) and 3) shl 11) or (u8(p+4) shl 3) or (u8(p+5) shr 5)
    if (u8(p) != 255 || u8(p+1) and 0xf6 != 0xf0 || rates > 11 || length < 8) { agreed = false; return 1 }
    if (size-p < length+4) return 0
    val next = p+length
    val same = u8(next) == 255 && u8(next+1) == u8(p+1) && u8(next+2) == u8(p+2)
    if (!same && !agreed) return 1
    agreed = same
    if (rate == 0) rate = ADTS_RATES[rates]
    if (ADTS_RATES[rates] != rate) return lose()
    return count(p,length,1024*((u8(p+6) and 3)+1))
  }

  // --- WAV: a header and then even bytes.
  private var perSecond = 0L
  private var align = 0
  private var data = -1L
  private var stop = 0L
  private fun wav(p: Int): Long {
    if (data >= 0) {
      ms = (minOf(at+size,stop)-data)*1000/perSecond
      if (at+size < stop) return (size-p).toLong()
      end = stop
      patch = {
        fun put(where: Long, n: Long) { it.seek(where); it.writeInt(Integer.reverseBytes(n.toInt())) }
        put(4,end-8); put(data-4,end-data)
      }
      return 0
    }
    if (size-p < 24) return 0
    val length = le32(p+4)
    if (text(p,"fmt ")) { perSecond = le32(p+16); align = u8(p+20) or (u8(p+21) shl 8) }
    if (text(p,"data")) {
      if (perSecond !in 1000..2000000 || align !in 1..64) return lose()
      data = at+p+8
      val wanted = (keepMs*perSecond/1000).let { it - it%align }
      // 0 and the largest number stand for an unknown length. A shorter sound has nothing to cut.
      if (length in 1L..wanted) return lose()
      stop = data+wanted
      return 8
    }
    return 8 + length + (length and 1)
  }

  // --- FLAC: frames without a length, but with a numbered and checked header.
  private var info = -1L
  private var blocks = 0
  private var inFrames = false
  private val tables = ArrayList<Pair<Long,Int>>()
  private var expected = -1L
  private var origin = 0L
  private fun flac(p: Int): Long {
    if (!inFrames) {
      if (size-p < 38) return 0
      val type = u8(p) and 127
      if (type == 0) {
        info = at+p+4
        blocks = (u8(p+4) shl 8) or u8(p+5)
        rate = (be32(p+14) shr 12).toInt()
      }
      if (type == 3 && tables.size < 8) tables.add(at+p to (u8(p) and 128))
      if (info < 0 || rate !in 1000..400000 || blocks < 16) return lose()
      inFrames = u8(p) and 128 != 0
      return 4 + (be32(p) and 0xffffff)
    }
    var q = p
    while (q+16 <= size) {
      if (u8(q) == 255 && u8(q+1) and 254 == 248) {
        val head = flacHead(q)
        if (head != null && (expected < 0 || head.first == expected)) {
          if (expected < 0) origin = head.first
          units = head.first-origin
          ms = units*1000/rate
          if (units*1000 >= keepMs*rate) { end = at+q; patch = ::patchFlac; return 0 }
          expected = head.first+head.second
        }
      }
      q++
    }
    return (q-p).toLong()
  }
  // First sample and number of samples, or null when this is not a frame header.
  private fun flacHead(q: Int): Pair<Long,Int>? {
    val code = u8(q+2) shr 4
    if (code == 0 || u8(q+2) and 15 == 15 || u8(q+3) shr 4 > 10 || u8(q+3) and 1 != 0) return null
    val lead = u8(q+4)
    val more = when { lead < 128 -> 0; lead < 192 -> return null; else -> Integer.numberOfLeadingZeros(lead.inv() shl 24)-1 }
    if (more > 6) return null
    var number = if (more == 0) lead.toLong() else (lead and (63 shr more)).toLong()
    for (i in 1..more) { val b = u8(q+4+i); if (b and 192 != 128) return null; number = (number shl 6) or (b and 63).toLong() }
    var i = q+5+more
    val count = when (code) {
      1 -> 192
      in 2..5 -> 576 shl (code-2)
      6 -> u8(i++)+1
      7 -> { i += 2; ((u8(i-2) shl 8) or u8(i-1))+1 }
      else -> 256 shl (code-8)
    }
    when (u8(q+2) and 15) { 12 -> i++; 13, 14 -> i += 2 }
    if (i >= size) return null
    var crc = 0
    for (k in q until i) { crc = crc xor u8(k); repeat(8) { crc = (if (crc and 128 != 0) (crc shl 1) xor 7 else crc shl 1) and 255 } }
    if (crc != u8(i)) return null
    return (if (u8(q+1) and 1 == 1) number else number*blocks) to count
  }
  private fun patchFlac(f: RandomAccessFile) {
    f.seek(info+13)
    val high = f.read()
    f.seek(info+13)
    f.write((high and 0xf0) or ((units shr 32).toInt() and 15))
    f.writeInt(units.toInt())
    f.write(ByteArray(16)) // No checksum of the whole sound.
    for ((where,last) in tables) { f.seek(where); f.write(last or 1) } // The seek table points past the cut: padding.
  }

  // --- Ogg with Opus or Vorbis: pages that state the time at their end.
  private var main = 0L
  private var found = false
  private var before = 0L // Samples that are decoded and never played.
  private var last = 0L
  private fun ogg(p: Int): Long {
    if (size-p < 27) return 0
    if (!text(p,"OggS") || u8(p+4) != 0) return 1
    val segments = u8(p+26)
    if (size-p < 27+segments) return 0
    val body = (0 until segments).sumOf { u8(p+27+it) }
    val length = 27+segments+body
    if (size-p < length) return 0
    if (oggCrc(buf,p,length) != le32(p+22)) return 4
    val b = p+27+segments
    val serial = le32(p+14)
    if (u8(p+5) and 2 != 0) {
      if (last > 0) return lose() // Another recording after this one, with its own clock.
      if (!found && body >= 19 && text(b,"OpusHead")) { found = true; main = serial; rate = 48000; before = (u8(b+10) or (u8(b+11) shl 8)).toLong() }
      else if (!found && body >= 30 && u8(b) == 1 && text(b+1,"vorbis")) { found = true; main = serial; rate = le32(b+12).coerceAtMost(1000000).toInt() }
      if (found && rate !in 8000..192000) return lose()
      return length.toLong()
    }
    val granule = le32(p+6) or (le32(p+10) shl 32)
    if (!found || serial != main || granule <= 0) return length.toLong()
    // One page holds far less than a minute. A clock that starts late, runs back or leaps says nothing about the length.
    if (granule < last || granule-last > 60L*rate) return lose()
    last = granule
    val wanted = keepMs*rate/1000
    units = granule-before
    ms = maxOf(0,units*1000/rate)
    if (units < wanted) return length.toLong()
    // The last page ends with a whole packet, is marked as the last one and states the exact time.
    val whole = (segments-1 downTo 0).firstOrNull { u8(p+27+it) < 255 }?.plus(1) ?: return lose()
    val page = ByteArray(27+whole+(0 until whole).sumOf { u8(p+27+it) })
    System.arraycopy(buf,p,page,0,27+whole)
    System.arraycopy(buf,b,page,27+whole,page.size-27-whole)
    fun put(i: Int, bytes: Int, n: Long) = repeat(bytes) { page[i+it] = (n shr (8*it)).toByte() }
    page[5] = (page[5].toInt() or 4).toByte()
    put(6,8,wanted+before)
    page[26] = whole.toByte()
    put(22,4,oggCrc(page,0,page.size))
    val start = at+p
    end = start+page.size
    ms = keepMs
    patch = { it.seek(start); it.write(page) }
    return 0
  }
}

private val MP3_1 = intArrayOf(0,32,40,48,56,64,80,96,112,128,160,192,224,256,320)
private val MP3_2 = intArrayOf(0,8,16,24,32,40,48,56,64,80,96,112,128,144,160)
private val ADTS_RATES = intArrayOf(96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000)
private val OGG_CRC = IntArray(256) { n -> var r = n shl 24; repeat(8) { r = if (r < 0) (r shl 1) xor 0x04c11db7 else r shl 1 }; r }

/** The page's checksum, counting its own field as zero. */
internal fun oggCrc(b: ByteArray, from: Int, length: Int): Long {
  var crc = 0
  for (i in 0 until length) crc = (crc shl 8) xor OGG_CRC[(crc ushr 24) xor if (i in 22..25) 0 else b[from+i].toInt() and 255]
  return crc.toLong() and 0xffffffffL
}
