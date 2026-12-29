package com.ggumtak.dayframe.resolution

import android.content.ContextWrapper
import java.io.File
import java.io.IOException
import java.nio.file.Files
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class KeptTest {
  private val place = Files.createTempDirectory("kept").toFile()
  private val context = object : ContextWrapper(null) { override fun getNoBackupFilesDir() = place }
  private val kept = Kept("record", 0, { 0 }, { value -> object : JSONObject() { override fun toString() = "$value" } })
  private fun disk() = File(place, "record").readText()

  /** As a full disk does it: nothing new can be written, what is there stays. */
  private fun full(yes: Boolean) = File(place, "record.tmp").let { if (yes) File(it, "in the way").mkdirs() else it.deleteRecursively() }

  @Test fun aRefusedWriteLeavesWhatWasKept() {
    kept.write(context, 1)
    full(true)
    assertThrows(IOException::class.java) { kept.write(context, 2) }
    assertEquals(1, kept.read(context))
    assertEquals("1", disk())
  }

  @Test fun whatIsHeldCountsAtOnceAndReachesTheDiskWithTheNextWrite() {
    kept.write(context, 1)
    full(true)
    kept.hold(2)
    assertEquals(2, kept.read(context))
    // The same again is still a write: the disk does not have it yet.
    assertThrows(IOException::class.java) { kept.write(context, 2) }
    full(false)
    // Windows does not rename over a file.
    File(place, "record").delete()
    kept.write(context, 2)
    assertEquals("2", disk())
  }
}
