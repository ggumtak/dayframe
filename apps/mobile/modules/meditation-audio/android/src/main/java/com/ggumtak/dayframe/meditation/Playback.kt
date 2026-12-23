package com.ggumtak.dayframe.meditation

import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

// Android lowers the volume itself for a message sound (-3). Calls and other players stop playback.
internal inline fun focusChanged(change: Int, interrupt: (String) -> Unit) {
  if (change == -1 || change == -2) interrupt("focus")
}

// Credit a stalled output only up to the last moment the writer could still feed it.
internal fun stalledAt(saved: Long, anchor: Long, heartbeat: Long, active: Long) =
  if (anchor == 0L) saved else (saved + heartbeat - anchor).coerceIn(minOf(saved,active),active)

internal enum class Tick { WAIT, NATURAL, STALLED }
// Output latency (Bluetooth: 0.2 s or more) must neither cut the closing bell nor cost a finished session.
internal fun tail(over: Long, written: Boolean, lag: Long) = when {
  over < 0 || (lag > 100 && over <= 1500) -> Tick.WAIT
  written -> Tick.NATURAL
  else -> Tick.STALLED
}

// The output's clock and the phone's never agree exactly, and short gaps add up. Over an hour that is normal, so judge how
// fast the difference grows, not how large it became. Checked every 50 ms: the usual difference follows in about 5 s.
internal class Stall {
  private var usual = 0.0
  private var late = 0
  // Once everything is written the output runs empty, and its position says nothing any more.
  fun check(lag: Long, written: Boolean): Boolean {
    if (written) return false
    usual += (lag-usual) * .01
    late = if (abs(lag-usual) > 450) late+1 else 0
    return late > 10
  }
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

// The journal is written once a minute. After the process died it holds the latest minutes that are known.
internal fun recovered(paused: Long, kept: Long, total: Long) = maxOf(paused,kept).coerceIn(0,total)

// Two clocks cut to whole milliseconds disagree by 1 ms, and network time can step back. Never end before the minutes do.
internal fun finishedAt(started: Long, active: Long, wall: Long) = maxOf(wall,started+active)

internal fun finishElapsed(segment: Long?, saved: Long, active: Long, now: Long) =
  if (segment == null) now else segment + (active-saved)
