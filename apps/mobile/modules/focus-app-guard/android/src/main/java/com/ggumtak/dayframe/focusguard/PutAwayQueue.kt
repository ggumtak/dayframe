package com.ggumtak.dayframe.focusguard

import java.util.concurrent.Executor

/**
 * Saves notifications and takes them out of the list, one after another in the order they came, off the main thread.
 * `executor` runs one thing at a time. A notification is only removed once what it says now is saved: an update that
 * came while the one before was being written leaves the removal to its own turn, and a group's heading, which takes
 * its messages with it, waits until those are saved. One that goes away by itself meanwhile is saved all the same: it
 * may have gone with its heading.
 */
internal class PutAwayQueue(private val executor: Executor) {
  enum class Outcome { REMOVED, NOT_WANTED, HEADING, NOT_SAVED, NOT_REMOVED, UPDATED }

  interface Job {
    val key: String
    val group: String
    val heading: Boolean
    /** Whether it is still to be put away: the quiet stretch may have ended meanwhile. */
    fun wanted(): Boolean
    /** A heading that still holds notifications which are not saved. */
    fun holdsOthers(): Boolean
    fun save(): Boolean
    fun remove()
    /** Forgets what was saved: the notification is still in the list. */
    fun undo()
    fun done(outcome: Outcome)
  }

  /** The turn that may remove each notification: the one of its latest post. */
  private val latest = HashMap<String, Job>()
  /** Messages of each group not dealt with yet. */
  private val messages = HashMap<String, Int>()
  /** Could not be saved or removed, so they are in the list with no copy. */
  private val left = HashSet<String>()

  /** Every post of a notification, before it is decided what happens to it: an earlier one may no longer remove it. */
  @Synchronized
  fun posted(key: String) {
    latest.remove(key)
  }

  fun add(job: Job) {
    synchronized(this) {
      latest[job.key] = job
      if (!job.heading) messages[job.group] = (messages[job.group] ?: 0) + 1
    }
    executor.execute { run(job) }
  }

  @Synchronized
  fun isLeft(key: String): Boolean = key in left

  /** A new quiet stretch begins. */
  @Synchronized
  fun forgetLeft() = left.clear()

  @Synchronized
  private fun isLatest(job: Job) = latest[job.key] === job

  private fun run(job: Job) {
    val waits = synchronized(this) { job.heading && isLatest(job) && (messages[job.group] ?: 0) > 0 }
    if (waits) {
      executor.execute { run(job) }
      return
    }
    // Nothing may throw here: it would stop the app.
    val outcome = runCatching { putAway(job) }.getOrDefault(Outcome.NOT_SAVED)
    synchronized(this) {
      if (isLatest(job)) latest.remove(job.key)
      if (!job.heading) {
        val rest = (messages[job.group] ?: 1) - 1
        if (rest > 0) messages[job.group] = rest else messages.remove(job.group)
      }
      if (outcome == Outcome.REMOVED) left.remove(job.key)
      if (outcome == Outcome.NOT_SAVED || outcome == Outcome.NOT_REMOVED) left.add(job.key)
    }
    runCatching { job.done(outcome) }
  }

  private fun putAway(job: Job): Outcome {
    if (!job.wanted()) return Outcome.NOT_WANTED
    if (job.heading && job.holdsOthers()) return Outcome.HEADING
    if (!runCatching { job.save() }.getOrDefault(false)) return Outcome.NOT_SAVED
    if (!isLatest(job)) return Outcome.UPDATED
    if (runCatching { job.remove() }.isSuccess) return Outcome.REMOVED
    runCatching { job.undo() }
    return Outcome.NOT_REMOVED
  }
}
