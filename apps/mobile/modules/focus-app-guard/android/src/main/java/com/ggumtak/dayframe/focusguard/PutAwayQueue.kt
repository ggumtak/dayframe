package com.ggumtak.dayframe.focusguard

import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Saves notifications and takes them out of the list, one after another in the order they came, off the main thread.
 * `executor` runs one thing at a time. A notification is only removed once what it says now is saved: an update that
 * came while the one before was being written leaves the removal to its own turn, and a group's heading, which takes
 * its messages with it, waits until those are saved. One that goes away by itself meanwhile is saved all the same: it
 * may have gone with its heading.
 *
 * Android may hold an update this app has not been told of yet. Removing the notification then takes the update with
 * it, so one that is told of after such a removal is saved even when it was no longer to be put away.
 */
internal class PutAwayQueue(private val executor: Executor, private val clock: () -> Long = System::currentTimeMillis) {
  enum class Outcome { REMOVED, NOT_WANTED, HEADING, NOT_SAVED, NOT_REMOVED, UPDATED, RESCUED }

  interface Job {
    val key: String
    val group: String
    val heading: Boolean
    /** When Android got it, on the clock of this queue. */
    val postedAt: Long
    /** Whether it is still to be put away: the quiet stretch may have ended meanwhile. */
    fun wanted(): Boolean
    /** A heading that still holds notifications which are not saved. */
    fun holdsOthers(): Boolean
    /** `always`: it is gone from the list, so also when the store is full. */
    fun save(always: Boolean): Boolean
    fun remove()
    /** Forgets what was saved: the notification is still in the list. */
    fun undo()
    /** Whether it is in the list, once a removal asked for just now has been carried out. */
    fun inList(): Boolean
    fun done(outcome: Outcome)
  }

  /** Added and not finished yet. */
  private val open = HashSet<Job>()
  /** The turn that may remove each notification: the one of its latest post. */
  private val latest = HashMap<String, Job>()
  /** Messages of each group not dealt with yet. */
  private val messages = HashMap<String, Int>()
  /** Could not be saved or removed, so they are in the list with no copy. */
  private val left = HashSet<String>()
  /** When each notification, or a heading with its group, was last removed; only the last minute. */
  private val removedKeys = HashMap<String, Long>()
  private val removedGroups = HashMap<String, Long>()

  /** Every post of a notification, before it is decided what happens to it: an earlier one may no longer remove it. */
  @Synchronized
  fun posted(key: String) {
    latest.remove(key)
  }

  fun add(job: Job) {
    synchronized(this) {
      open.add(job)
      latest[job.key] = job
      if (!job.heading) messages[job.group] = (messages[job.group] ?: 0) + 1
    }
    execute(job)
  }

  private fun execute(job: Job) {
    // No thread to be had: it stays in the list.
    if (runCatching { executor.execute { run(job) } }.isFailure) finish(job, Outcome.NOT_SAVED)
  }

  @Synchronized
  fun isLeft(key: String): Boolean = key in left

  /** A new quiet stretch begins. */
  @Synchronized
  fun forgetLeft() = left.clear()

  /** Whether a removal may have taken this post along, unsaved. */
  @Synchronized
  fun mayBeGone(key: String, group: String, postedAt: Long): Boolean {
    val removedAt = listOfNotNull(removedKeys[key], removedGroups[group]).maxOrNull() ?: return false
    return postedAt <= removedAt + REMOVAL_MS
  }

  @Synchronized
  private fun isLatest(job: Job) = latest[job.key] === job

  @Synchronized
  private fun mustWait(job: Job) = job.heading && isLatest(job) && (messages[job.group] ?: 0) > 0

  private fun run(job: Job) {
    if (synchronized(this) { job !in open }) return
    // Nothing may throw here: it would stop the app. Null: its messages go first.
    val outcome = runCatching { if (mustWait(job)) null else putAway(job) }.getOrDefault(Outcome.NOT_SAVED)
    if (outcome == null) execute(job) else finish(job, runCatching { rescue(job, outcome) }.getOrDefault(outcome))
  }

  private fun finish(job: Job, outcome: Outcome) {
    synchronized(this) {
      if (!open.remove(job)) return
      if (isLatest(job)) latest.remove(job.key)
      if (!job.heading) {
        val rest = (messages[job.group] ?: 1) - 1
        if (rest > 0) messages[job.group] = rest else messages.remove(job.group)
      }
      if (outcome == Outcome.REMOVED || outcome == Outcome.RESCUED) left.remove(job.key)
      if (outcome == Outcome.NOT_SAVED || outcome == Outcome.NOT_REMOVED) left.add(job.key)
    }
    runCatching { job.done(outcome) }
  }

  private fun putAway(job: Job): Outcome? {
    if (!job.wanted()) return Outcome.NOT_WANTED
    if (job.heading && job.holdsOthers()) return Outcome.HEADING
    if (!runCatching { job.save(false) }.getOrDefault(false)) return Outcome.NOT_SAVED
    if (!isLatest(job)) return Outcome.UPDATED
    // A message may have come while the heading was being saved.
    if (job.heading && (job.holdsOthers() || mustWait(job))) {
      runCatching { job.undo() }
      return null
    }
    // Noted first: an update may be told of before the removal returns.
    removing(job)
    if (runCatching { job.remove() }.isSuccess) {
      removing(job)
      return Outcome.REMOVED
    }
    runCatching { job.undo() }
    return Outcome.NOT_REMOVED
  }

  @Synchronized
  private fun removing(job: Job) {
    val now = clock()
    listOf(removedKeys, removedGroups).forEach { times -> times.values.removeAll { now - it !in 0..60_000L } }
    removedKeys[job.key] = now
    if (job.heading) removedGroups[job.group] = now
  }

  /** One meant to stay in the list, but no longer there because of an earlier removal. */
  private fun rescue(job: Job, outcome: Outcome): Outcome {
    if (outcome != Outcome.NOT_WANTED && outcome != Outcome.NOT_SAVED && outcome != Outcome.HEADING) return outcome
    if (!mayBeGone(job.key, job.group, job.postedAt) || job.inList()) return outcome
    return if (job.save(true)) Outcome.RESCUED else outcome
  }

  companion object {
    /** Android carries a removal out a moment after it was asked for. */
    private const val REMOVAL_MS = 1_000L

    /** Calls `finish` once: after what waits on `worker` now, or at the latest when `later` runs what it is given. */
    fun finishAfter(worker: Executor, later: (Runnable) -> Unit, finish: () -> Unit) {
      val done = AtomicBoolean()
      val once = Runnable { if (done.compareAndSet(false, true)) runCatching { finish() } }
      runCatching { later(once) }
      if (runCatching { worker.execute(once) }.isFailure) once.run()
    }
  }
}
