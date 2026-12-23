package com.ggumtak.dayframe.meditation

import kotlin.math.*

internal const val RATE = 24000
internal const val MAX_MS = 10800000L
internal fun outputFrames(frames: Int, rate: Int) = (frames.toLong() * rate / RATE).toInt()
internal fun canExtend(total: Long, active: Long, queuedMs: Long) =
  total + 300000 <= MAX_MS && total - active > 6000 + queuedMs
internal fun canResume(boot: Int, current: Int, expires: Long, now: Long) =
  boot >= 0 && boot == current && now < expires
internal fun accepts(id: String, generation: Long, requestId: String, requestGeneration: Long) =
  id == requestId && generation == requestGeneration

// The background plays for this many minutes, then takes two more to reach silence. 0 plays it to the end.
internal fun silentAfter(fadeMinutes: Int) = if (fadeMinutes <= 0) Long.MAX_VALUE else (fadeMinutes+FADE_MINUTES)*60000L
private const val FADE_MINUTES = 2

// Absolute active frames. Queue size, wall-clock changes and pauses never move strike indices.
// `from` is where this output starts: the beginning, or the place it was paused.
internal class Timeline(val rate: Int, intervalMinutes: Int, val ending: Boolean,
                        private val bowl: ShortArray, private val last: ShortArray,
                        bed: Double, bell: Double, fadeMinutes: Int = 0, private val from: Long = 0) {
  private var period = intervalMinutes * 60L * rate
  @Volatile var interval = intervalMinutes
  // From this frame on the background is exactly zero. It never depends on the total, so +5 changes nothing before it.
  val silentFrom = silentAfter(fadeMinutes).let { if (it == Long.MAX_VALUE) it else it/1000*rate }
  private val fade = FADE_MINUTES * 60L * rate
  private val lead = rate * 3 / 10
  private val restore = rate * 8 / 10
  private var bedGain = bed
  private var bellGain = bell
  @Volatile var bedLevel = bed
  @Volatile var bellLevel = bell

  // Squared, so that the loudness falls evenly to the ear instead of dropping at the end.
  fun background(frame: Long): Double {
    val left = silentFrom - frame
    return if (left >= fade) 1.0 else if (left <= 0) 0.0 else (left.toDouble()/fade).let { it*it }
  }
  private fun strike(frame: Long, every: Long) = ((frame + lead) / every) * every
  private fun ringing(frame: Long, every: Long) =
    every > 0 && strike(frame,every).let { it > 0 && frame - it < bowl.size + restore }

  fun mix(frame: Long, end: Long, sample: Int): Short {
    if (frame <= 0 || frame >= end - 1) return 0
    bedGain += (bedLevel - bedGain) * .002
    bellGain += (bellLevel - bellGain) * .002
    val left = end - frame
    // A new interval counts from the start of the session too. It waits while a bell of either would be ringing.
    val every = interval * 60L * rate
    if (every != period && !ringing(frame,period) && !ringing(frame,every)) period = every
    val enter = ((frame - from).toDouble() / (rate / 10)).coerceIn(0.0,1.0)
    var gain = bedGain * enter * background(frame)
    var chime = 0.0
    if (period > 0 && bellGain > .0001) {
      val strike = strike(frame,period)
      val offset = (frame - strike).toInt()
      if (strike > 0 && strike <= end - 10L * rate && offset < bowl.size + restore) {
        gain *= when {
          offset < 0 -> .35 - .65 * offset / lead
          offset < bowl.size -> .35
          else -> .35 + .65 * (offset - bowl.size) / restore
        }
        if (offset in bowl.indices) chime = bowl[offset] * bellGain * soft(strike,offset)
      }
    }
    if (left <= 6L * rate) gain *= .5 - .5 * cos(PI * (left-1) / (6 * rate))
    if (ending && left <= last.size) (last.size - left.toInt()).let { chime = last[it] * bellGain * soft(end - last.size,it) }
    return (sample * gain + chime * enter).roundToInt().coerceIn(-32768, 32767).toShort()
  }
  // The files strike at full level within 10 ms. In silence that would startle: rise over 80 ms, to 60 %.
  private fun soft(strike: Long, offset: Int): Double {
    val quiet = 1 - background(strike)
    val attack = quiet * rate * 8 / 100
    return (1 - .4 * quiet) * if (offset >= attack) 1.0 else .5 - .5 * cos(PI * offset / attack)
  }
}
