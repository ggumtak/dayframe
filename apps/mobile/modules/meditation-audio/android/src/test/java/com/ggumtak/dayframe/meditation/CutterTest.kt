package com.ggumtak.dayframe.meditation

import org.junit.Assert.*
import org.junit.Test
import java.io.*
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Random

/** Files are made here, never stored: a multi-hour recording is written page by page into the cutter. */
class CutterTest {
  private val hour = 3600000L

  private fun page(serial: Int, sequence: Int, flags: Int, granule: Long, packets: List<ByteArray>): ByteArray {
    val lacing = packets.flatMap { p -> List(p.size/255) { 255 } + p.size%255 }
    val out = ByteBuffer.allocate(27+lacing.size+packets.sumOf { it.size }).order(ByteOrder.LITTLE_ENDIAN)
    out.put("OggS".toByteArray()).put(0).put(flags.toByte()).putLong(granule).putInt(serial).putInt(sequence).putInt(0).put(lacing.size.toByte())
    lacing.forEach { out.put(it.toByte()) }
    packets.forEach { out.put(it) }
    out.putInt(22,oggCrc(out.array(),0,out.capacity()).toInt())
    return out.array()
  }
  // 20 ms packets, 50 to a page: one second a page.
  private fun opus(ms: Long, bytes: Int = 160, skip: Int = 312, start: Long = 0, serial: Int = 7): Sequence<ByteArray> = sequence {
    val head = ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN).put("OpusHead".toByteArray()).put(1).put(2)
      .putShort(skip.toShort()).putInt(48000).putShort(0).put(0).array()
    yield(page(serial,0,2,0,listOf(head)))
    yield(page(serial,1,0,0,listOf("OpusTags".toByteArray()+ByteArray(70000)).map { it.copyOf(60000) }))
    val random = Random(1)
    val packets = List(50) { ByteArray(bytes).also { random.nextBytes(it); it[0] = 0xfc.toByte() } }
    val pages = ms/1000
    for (i in 1..pages) yield(page(serial,1+i.toInt(),if (i == pages) 4 else 0,start+skip+i*48000,packets))
  }
  private class Cut(val cutter: Cutter, val file: File, val read: Long)
  private fun cut(parts: Sequence<ByteArray>, keep: Long = KEEP_MS): Cut {
    val file = File.createTempFile("cut",null).apply { deleteOnExit() }
    val cutter = Cutter(keep)
    var read = 0L
    file.outputStream().buffered().use { out ->
      val source = parts.iterator()
      while (source.hasNext()) {
        val part = source.next()
        out.write(part)
        read += part.size
        if (cutter.feed(part,part.size)) break
      }
    }
    if (cutter.end >= 0) RandomAccessFile(file,"rw").use { cutter.finish(it) }
    return Cut(cutter,file,read)
  }
  private fun chunks(bytes: ByteArray, size: Int) = (bytes.indices step size).asSequence().map { bytes.copyOfRange(it,minOf(bytes.size,it+size)) }
  private fun join(parts: Sequence<ByteArray>) = ByteArrayOutputStream().also { o -> parts.forEach { o.write(it) } }.toByteArray()
  private fun File.take() = readBytes().also { delete() }
  // Reads the result as a strict player would: every page whole, right checksum, one marked end.
  private fun pages(file: ByteArray): List<Triple<Int,Long,Int>> {
    var p = 0
    val found = mutableListOf<Triple<Int,Long,Int>>()
    while (p < file.size) {
      val b = ByteBuffer.wrap(file).order(ByteOrder.LITTLE_ENDIAN)
      assertEquals("OggS",String(file,p,4))
      val n = file[p+26].toInt() and 255
      val length = 27+n+(0 until n).sumOf { file[p+27+it].toInt() and 255 }
      assertEquals(b.getInt(p+22).toLong() and 0xffffffffL,oggCrc(file,p,length))
      found.add(Triple(file[p+5].toInt(),b.getLong(p+6),b.getInt(p+18)))
      p += length
    }
    return found
  }

  @Test fun manyHoursOfOpusKeepExactlyTheirFirstFortyMinutes() {
    val cut = cut(opus(9*hour))
    assertEquals(KEEP_MS,cut.cutter.ms)
    val pages = pages(cut.file.take())
    assertEquals(2+2400,pages.size)
    assertEquals(Triple(4,312+2400*48000L,2401),pages.last())
    assertTrue(pages.dropLast(1).none { it.first and 4 != 0 })
    // Nothing after the cut was asked for.
    assertTrue(cut.read < 21000000)
  }
  @Test fun theCutIsExactInsideAPageAndInAnySliceOfTheStream() {
    val whole = join(opus(90000))
    for (size in listOf(1,1000,65536,whole.size)) {
      val cut = cut(chunks(whole,size),20500)
      val file = cut.file.take()
      assertEquals(Triple(4,312+20500*48L,22),pages(file).last())
      assertEquals(23,pages(file).size)
    }
    // Forty minutes to the page: kept as it is. One page more: cut.
    assertEquals(KEEP_MS,cut(opus(KEEP_MS)).cutter.ms)
    assertEquals(-1L,cut(opus(KEEP_MS-1000)).cutter.end)
    assertEquals(2402,pages(cut(opus(KEEP_MS+1000)).file.take()).size)
  }
  @Test fun aPacketThatRunsIntoTheNextPageIsLeftOut() {
    val open = page(7,3,0,312+2*48000L,listOf(ByteArray(300),ByteArray(255))).let { it.copyOf(it.size) }
    // Drop the closing 0 of the second packet, so that it goes on.
    val n = open[26].toInt()
    val going = (open.copyOf(26)+byteArrayOf((n-1).toByte())+open.copyOfRange(27,27+n-1)+open.copyOfRange(27+n,open.size))
    ByteBuffer.wrap(going).order(ByteOrder.LITTLE_ENDIAN).putInt(22,oggCrc(going,0,going.size).toInt())
    val file = cut(opus(1000).take(3)+sequenceOf(going)+opus(9000).drop(3),2000).file.take()
    assertEquals(4,pages(file).last().first)
    assertEquals(27+2+300,file.size-join(opus(1000)).size)
  }
  @Test fun brokenAndHostileOggIsNeverCutWrongly() {
    val whole = join(opus(60000))
    // Cut short in the middle of a page: kept as it came.
    assertEquals(-1L,cut(sequenceOf(whole.copyOf(whole.size/2)),40000).cutter.end)
    // One damaged page is passed over.
    val damaged = whole.copyOf().also { it[whole.size/4] = (it[whole.size/4]+1).toByte() }
    assertEquals(40000L,cut(sequenceOf(damaged),40000).cutter.ms)
    // A second recording has its own clock, and a clock that runs back or leaps is no clock.
    for (bad in listOf(opus(60000,start = 5*hour*48), opus(10000)+opus(60000,serial = 9), opus(10000)+opus(60000).drop(2), opus(5000)+opus(60000,start = 48000L*7200).drop(2)))
      assertTrue(cut(bad,40000).cutter.run { lost && end < 0 })
    val random = Random(3)
    for (head in listOf("OggS","ID3","RIFF....WAVE","fLaC","\u00ff\u00fb","\u00ff\u00f1","....ftyp",""))
      repeat(20) {
        val noise = ByteArray(300000).also { random.nextBytes(it) }
        head.forEachIndexed { i, c -> noise[i] = c.code.toByte() }
        cut(chunks(noise,7000),1000).file.delete()
      }
  }

  private fun mp3(seconds: Int, rates: List<Int>, xing: Boolean) = sequence {
    fun frame(index: Int, fill: (ByteArray) -> Unit = {}): ByteArray {
      val kbps = intArrayOf(0,32,40,48,56,64,80,96,112,128,160,192,224,256,320)[index]
      return ByteArray(144000*kbps/44100).also { it[0] = -1; it[1] = 0xfb.toByte(); it[2] = (index shl 4).toByte(); it[3] = 0xc0.toByte(); fill(it) }
    }
    yield("ID3".toByteArray()+byteArrayOf(3,0,0,0,0,2,0)+ByteArray(256) { -1 })
    if (xing) yield(frame(9) { "Xing".toByteArray().copyInto(it,21); it[28] = 7; it[29] = 99 })
    for (i in 0 until seconds*44100L/1152) yield(frame(rates[(i%rates.size).toInt()]))
  }
  @Test fun mp3StopsAtAFrameAndItsHeaderTellsTheNewLength() {
    for (rates in listOf(listOf(9),listOf(1,14,9))) {
      val cut = cut(mp3(100,rates,true),40000)
      val file = cut.file.take()
      val b = ByteBuffer.wrap(file)
      val frames = b.getInt(266+21+8)
      assertEquals(40000.0,frames*1152000/44100.0,27.0)
      assertEquals(file.size-266,b.getInt(266+21+12))
      // Half of the time is half of the bytes, whatever the table said before.
      assertEquals(128.0,(file[266+21+16+50].toInt() and 255).toDouble(),6.0)
      assertEquals(-1,file[file.size-(144000*intArrayOf(0,32,0,0,0,0,0,0,0,128,0,0,0,0,320)[rates[(frames-1)%rates.size]]/44100)].toInt())
      assertTrue(cut(mp3(30,rates,true),40000).run { cutter.end < 0 && this.file.length() == read })
    }
    assertTrue(cut(mp3(100,listOf(9),false),40000).cutter.ms in 40000..40027)
  }
  @Test fun aacWavAndFlacKeepTheirFirstMinutes() {
    val aac = generateSequence { ByteArray(300).also {
      it[0] = -1; it[1] = 0xf1.toByte(); it[2] = 0x50; it[3] = (0x80 or (300 shr 11)).toByte(); it[4] = (300 shr 3).toByte(); it[5] = ((300 and 7) shl 5).toByte(); it[6] = 0xfc.toByte()
    } }.take(4000)
    val a = cut(aac,40000)
    assertTrue(a.cutter.ms in 40000..40024 && a.file.length()%300 == 0L)

    fun wav(size: Int) = sequence {
      yield(ByteBuffer.allocate(54).order(ByteOrder.LITTLE_ENDIAN).put("RIFF".toByteArray()).putInt(size+46).put("WAVELIST".toByteArray()).putInt(2)
        .putShort(5).put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(2).putInt(48000).putInt(192000).putShort(4).putShort(16)
        .put("data".toByteArray()).putInt(size).array())
      repeat(if (size == 0) 60 else size/192000) { yield(ByteArray(192000)) }
    }
    for (size in listOf(60*192000,0)) {
      val file = cut(wav(size),40000).file.take()
      assertEquals(54+40*192000,file.size)
      val b = ByteBuffer.wrap(file).order(ByteOrder.LITTLE_ENDIAN)
      assertEquals(file.size-8,b.getInt(4))
      assertEquals(40*192000,b.getInt(50))
    }
    assertEquals(-1L,cut(wav(30*192000),40000).cutter.end)

    val flac = sequence {
      yield("fLaC".toByteArray()+byteArrayOf(0,0,0,34)+ByteBuffer.allocate(34).putShort(4096).putShort(4096).position(10).run { this as ByteBuffer }
        .putLong((44100L shl 44) or (1L shl 41) or (15L shl 36) or 4410000).put(ByteArray(16) { 9 }).array())
      yield(byteArrayOf(0x83.toByte(),0,0,18)+ByteArray(18) { 1 })
      for (i in 0 until 1000) {
        val number = if (i < 128) byteArrayOf(i.toByte()) else byteArrayOf((0xc0 or (i shr 6)).toByte(),(0x80 or (i and 63)).toByte())
        val head = byteArrayOf(-1,0xf8.toByte(),0xc9.toByte(),0x18)+number
        var crc = 0
        for (v in head) { crc = crc xor (v.toInt() and 255); repeat(8) { crc = (if (crc and 128 != 0) (crc shl 1) xor 7 else crc shl 1) and 255 } }
        yield(head+crc.toByte()+ByteArray(3000) { -1 })
      }
    }
    val f = cut(flac,40000)
    val file = f.file.take()
    val samples = ByteBuffer.wrap(file).getLong(18) and 0xfffffffffL
    assertEquals(431*4096L,samples)
    assertEquals(0xac4,(ByteBuffer.wrap(file).getInt(18) ushr 12) shr 4)
    assertTrue(file.copyOfRange(26,42).all { it.toInt() == 0 })
    assertEquals(0x81.toByte(),file[42])
    assertTrue(f.cutter.ms in 40000..40100)
  }

  @Test fun onlyALongFileThatNobodyFollowedToItsEndIsTooLong() {
    // An MP3 without a length header may claim ten hours. Its frames were counted.
    assertFalse(tooLong(cut(mp3(30,listOf(1,14),false)).cutter,10*hour))
    assertFalse(tooLong(cut(sequenceOf("....ftypM4A ".toByteArray())).cutter,KEEP_MS))
    assertTrue(tooLong(cut(sequenceOf("....ftypM4A ".toByteArray())).cutter,2*hour))
    // Not one of the formats that can be followed.
    assertTrue(tooLong(cut(sequenceOf(ByteArray(300000) { 3 })).cutter,2*hour))
    // Changes its sample rate on the way.
    val other = List(100) { ByteArray(384).also { it[0] = -1; it[1] = 0xfb.toByte(); it[2] = 0x94.toByte(); it[3] = 0xc0.toByte() } }.asSequence()
    assertTrue(tooLong(cut(mp3(30,listOf(9),false)+other).cutter,2*hour))
  }
  @Test fun aCutSongDiesAwayAndComesBack() {
    val rate = 44100
    val end = 2400L*rate
    assertEquals(1.0,seam(end-5L*rate,end,rate,-1),0.0)
    assertEquals(.5,seam(end-2L*rate,end,rate,-1),.001)
    assertTrue(seam(end-1,end,rate,-1) < .0001)
    val again = 6615L
    assertEquals(0.0,seam(again,end,rate,again),0.0)
    assertEquals(1.0,seam(again+2L*rate,end,rate,again),0.0)
    // From the start the first time, and any song that ends by itself, as before.
    assertEquals(1.0,seam(again,end,rate,-1),0.0)
    assertEquals(1.0,seam(1000,1200L*rate,rate,0),0.0)
    assertEquals(1.0,seam(1200L*rate-1,1200L*rate,rate,0),0.0)
  }
  @Test fun aRefusedFileIsOpenedInAnotherWayAndABadOneStillFails() {
    val asked = mutableListOf<String>()
    fun way(name: String, opens: Boolean) = { asked += name; if (opens) name else throw java.io.IOException() }
    val waits = listOf(0L,0L,0L,0L)
    assertEquals("path",insist(listOf(way("path",true),way("reader",true)),waits))
    assertEquals(listOf("path"),asked)
    asked.clear()
    // The same way never works for this file.
    assertEquals("reader",insist(listOf(way("path",false),way("descriptor",false),way("reader",true)),waits))
    assertEquals(listOf("path","descriptor","reader"),asked)
    asked.clear()
    assertThrows(java.io.IOException::class.java) { insist(listOf(way("path",false),way("descriptor",false),way("reader",false)),waits) }
    assertEquals(listOf("path","descriptor","reader","path","descriptor"),asked)
    var tries = 0
    assertThrows(IllegalStateException::class.java) { insist<Unit>(listOf({ tries++; error("closed") }),waits) }
    assertEquals(1,tries)
  }
  @Test fun speechMp3sAreCutToo() {
    for ((index,hz) in listOf(0 to 22050,1 to 24000)) {
      val frame = ByteArray(72000*64/hz).also { it[0] = -1; it[1] = 0xf3.toByte(); it[2] = (0x80 or (index shl 2)).toByte(); it[3] = 0xc0.toByte() }
      val cut = cut(generateSequence { frame }.take(100*hz/576),40000)
      assertTrue(cut.cutter.ms in 40000..40027)
      assertEquals(40000.0,cut.file.length().toDouble()/frame.size*576000/hz,27.0)
    }
  }
}
