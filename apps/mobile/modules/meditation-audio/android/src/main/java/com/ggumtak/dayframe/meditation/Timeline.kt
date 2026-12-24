package com.ggumtak.dayframe.meditation

import kotlin.math.*

/** Every number that decides how a session sounds. The defaults a user can change are in packages/shared/meditation.ts. */
internal object Tuning {
  const val FADE_MINUTES = 2 // From full background to silence. The app's texts use fadeMinutes in packages/shared/meditation.ts.
  const val DUCKED = .35 // The background while a middle bell rings,
  const val DUCK_MS = 300 // lowered this long before it
  const val UNDUCK_MS = 800 // and raised again this long after it.
  const val START_MS = 100 // Fade-in at the start and after a pause.
  const val END_MS = 6000 // The background's own fade-out before the end of the session.
  const val QUIET_BELL = .6 // How loud a bell is in silence, against the same bell over the background.
  const val QUIET_BELL_RISE_MS = 80 // Softens its strike in silence.
  const val IMPORTED = .42 // Imported music against the built-in sounds, whose files already have their level.
  const val SEAM_MS = 150 // Every background overlaps itself this long where it repeats. The built-in files repeat this much of their beginning at the end.
  const val CUT_FADE_MS = 4000 // A song cut at 40 minutes dies away over this long
  const val CUT_RETURN_MS = 1500 // and comes back over this long.
}
internal const val RATE = 24000
internal fun converted(source: java.nio.ShortBuffer, rate: Int) =
  ShortArray(outputFrames(source.limit(),rate)) { source.get((it.toLong()*RATE/rate).toInt()) }
internal const val MAX_MS = 10800000L
internal fun outputFrames(frames: Int, rate: Int) = (frames.toLong() * rate / RATE).toInt()
internal fun canExtend(total: Long, active: Long, queuedMs: Long) =
  total + 300000 <= MAX_MS && total - active > 6000 + queuedMs
internal fun canResume(boot: Int, current: Int, expires: Long, now: Long) =
  boot >= 0 && boot == current && now < expires
internal fun accepts(id: String, generation: Long, requestId: String, requestGeneration: Long) =
  id == requestId && generation == requestGeneration

// The background plays for this many minutes, then takes a few more to reach silence. 0 plays it to the end.
internal fun silentAfter(fadeMinutes: Int) = if (fadeMinutes <= 0) Long.MAX_VALUE else (fadeMinutes+Tuning.FADE_MINUTES)*60000L

// Absolute active frames. Queue size, wall-clock changes and pauses never move strike indices.
// `from` is where this output starts: the beginning, or the place it was paused.
internal class Timeline(val rate: Int, intervalMinutes: Int, val ending: Boolean,
                        private val bowl: ShortArray, private val last: ShortArray,
                        bed: Double, bell: Double, fadeMinutes: Int = 0, private val from: Long = 0) {
  private var period = intervalMinutes * 60L * rate
  @Volatile var interval = intervalMinutes
  // From this frame on the background is exactly zero. It never depends on the total, so +5 changes nothing before it.
  val silentFrom = silentAfter(fadeMinutes).let { if (it == Long.MAX_VALUE) it else it/1000*rate }
  private val fade = Tuning.FADE_MINUTES * 60L * rate
  private val lead = rate * Tuning.DUCK_MS / 1000
  private val restore = rate * Tuning.UNDUCK_MS / 1000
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
    val enter = ((frame - from).toDouble() / (rate * Tuning.START_MS / 1000)).coerceIn(0.0,1.0)
    var gain = bedGain * enter * background(frame)
    var chime = 0.0
    if (period > 0 && bellGain > .0001) {
      val strike = strike(frame,period)
      val offset = (frame - strike).toInt()
      if (strike > 0 && strike <= end - 10L * rate && offset < bowl.size + restore) {
        gain *= when {
          offset < 0 -> Tuning.DUCKED - (1 - Tuning.DUCKED) * offset / lead
          offset < bowl.size -> Tuning.DUCKED
          else -> Tuning.DUCKED + (1 - Tuning.DUCKED) * (offset - bowl.size) / restore
        }
        if (offset in bowl.indices) chime = bowl[offset] * bellGain * soft(strike,offset)
      }
    }
    val closing = Tuning.END_MS.toLong() * rate / 1000
    if (left <= closing) gain *= .5 - .5 * cos(PI * (left-1) / closing)
    if (ending && left <= last.size) (last.size - left.toInt()).let { chime = last[it] * bellGain * soft(end - last.size,it) }
    return (sample * gain + chime * enter).roundToInt().coerceIn(-32768, 32767).toShort()
  }
  // The files strike at full level within 10 ms. In silence that would startle: rise more slowly, and not as loud.
  private fun soft(strike: Long, offset: Int): Double {
    val quiet = 1 - background(strike)
    val attack = quiet * rate * Tuning.QUIET_BELL_RISE_MS / 1000
    return (1 - (1 - Tuning.QUIET_BELL) * quiet) * if (offset >= attack) 1.0 else .5 - .5 * cos(PI * offset / attack)
  }
}
