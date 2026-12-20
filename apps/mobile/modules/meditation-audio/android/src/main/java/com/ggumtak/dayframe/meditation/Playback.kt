package com.ggumtak.dayframe.meditation

import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

internal inline fun focusChanged(change: Int, interrupt: (String) -> Unit) {
  if (change < 0) interrupt("focus")
}

// A single writer advances this cursor. Focus and route callbacks cancel from other threads.
internal class Playback(val first: Long) {
  private val stopped = AtomicBoolean()
  @Volatile var cursor = first
  fun stop() = stopped.compareAndSet(false,true)
  fun running() = !stopped.get()
  inline fun prime(frames: Long, write: (Int) -> Unit) {
    val end = first + frames
    while (cursor < end) {
      check(running())
      val before = cursor
      write((end-before).toInt())
      check(running() && cursor > before)
    }
  }
  inline fun submit(count: Int, write: (Int, Int) -> Int) {
    var offset = 0
    while (offset < count) {
      check(running())
      val n = write(offset,count-offset)
      check(n in 1..(count-offset))
      cursor += n
      offset += n
    }
    check(running())
  }
}

// 0 is a known speaker, positive values identify the previous output, -1 is uncertain.
internal fun needsWarning(reason: String, route: Int, connected: (Int) -> Boolean) =
  reason == "route" || route < 0 || (route > 0 && !connected(route))

internal fun pausedRoute(previous: Int, current: Int) = when {
  previous > 0 -> previous // Never replace the private output with a fallback speaker.
  current > 0 -> current
  previous == 0 && current == 0 -> 0
  else -> -1
}

internal fun clockChanged(started: Long, initial: Long, wall: Long, elapsed: Long) =
  initial < 0 || elapsed < initial || abs((wall-started)-(elapsed-initial)) > 60000L

internal fun finishElapsed(segment: Long?, saved: Long, active: Long, now: Long) =
  if (segment == null) now else segment + (active-saved)
