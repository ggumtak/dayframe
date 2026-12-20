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

// Absolute active frames. Queue size, wall-clock changes and pauses never move strike indices.
internal class Timeline(val rate: Int, intervalMinutes: Int, val ending: Boolean,
                        private val bowl: ShortArray, private val last: ShortArray,
                        bed: Double, bell: Double) {
  private val period = intervalMinutes * 60L * rate
  private val lead = rate * 3 / 10
  private val restore = rate * 8 / 10
  private var bedGain = bed
  private var bellGain = bell
  @Volatile var bedLevel = bed
  @Volatile var bellLevel = bell

  fun mix(frame: Long, end: Long, sample: Int): Short {
    if (frame <= 0 || frame >= end - 1) return 0
    bedGain += (bedLevel - bedGain) * .002
    bellGain += (bellLevel - bellGain) * .002
    val left = end - frame
    var gain = bedGain * min(1.0, frame.toDouble() / (rate / 10))
    var chime = 0.0
    if (period > 0 && bellGain > .0001) {
      val strike = ((frame + lead) / period) * period
      val offset = (frame - strike).toInt()
      if (strike > 0 && strike <= end - 10L * rate && offset < bowl.size + restore) {
        gain *= when {
          offset < 0 -> .35 - .65 * offset / lead
          offset < bowl.size -> .35
          else -> .35 + .65 * (offset - bowl.size) / restore
        }
        if (offset in bowl.indices) chime = bowl[offset] * bellGain
      }
    }
    if (left <= 6L * rate) gain *= .5 - .5 * cos(PI * (left-1) / (6 * rate))
    if (ending && left <= last.size) chime = last[last.size - left.toInt()] * bellGain
    return (sample * gain + chime).roundToInt().coerceIn(-32768, 32767).toShort()
  }
}
