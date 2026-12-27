package com.ggumtak.dayframe.focuslive

/** One open set, in the order of the app's screen. */
internal data class Step(
  val id: String,
  /** Its exercise group and round, which it shares with its partners in a superset. A warm-up has none. */
  val turn: String,
  /** The rest after it, 0 for one without an end. */
  val restSeconds: Long,
  /** The exercise, its numbers and what kind of set (`textOf` in workoutPresses.ts): a button records only what it showed. */
  val print: String,
  /** "2세트 · 60 kg × 8회 · 벤치프레스" */
  val label: String,
) {
  val isWarmup get() = turn == "-"
}

/**
 * The open sets of the running workout, as JavaScript wrote them (`workoutSteps` in workoutPresses.ts). What a button
 * does to them is told twice, here and in model.ts, by the same rules: workout-presses.txt holds both to it.
 */
internal data class Steps(
  /** The last press that is in the app's own workout. */
  val applied: Long,
  /** How long after its last set a workout is forgotten. */
  val idle: Long,
  /** The set to do now, where that is not simply the first one. */
  val at: String?,
  /** To be done after all others. */
  val skipped: List<String>,
  val open: List<Step>,
  /** There are none at all, not even done ones. */
  val none: Boolean = false,
) {
  val current: Step? = open.find { it.id == at } ?: open.find { !it.isWarmup && it.id !in skipped }
    ?: skipped.firstNotNullOfOrNull { id -> open.find { !it.isWarmup && it.id == id } }

  /** What the button for a set stands for now. One that was skipped and comes round again has a button of its own. */
  fun print(step: Step) = if (step.id in skipped) step.print + "*" else step.print

  /** Whether another set is there to go on to. */
  val hasOther get() = open.any { !it.isWarmup && it.id != current?.id }
}

/** An id may hold any character, also those that hold the text together (`packed` in model.ts). */
internal fun packed(id: String) = id.replace(Regex("[%,#\\x00-\\x1f]")) { "%" + it.value[0].code.toString(16).padStart(2, '0') }
internal fun unpacked(id: String) = id.replace(Regex("%([0-9a-f]{2})")) { it.groupValues[1].toInt(16).toChar().toString() }

/** Null for what it cannot read whole: then there are no buttons, as before there were any. */
internal fun parseSteps(text: String?): Steps? {
  val lines = text?.split('\n')?.map { it.split('\t') } ?: return null
  val head = lines[0]
  if (head.size != 5 || (head[0] != "0" && head[0] != "1")) return null
  val open = lines.drop(1).map {
    if (it.size != 5 || it[0].isEmpty()) return null
    Step(unpacked(it[0]), it[1], it[2].toLongOrNull()?.takeIf { s -> s >= 0L } ?: return null, it[3], it[4])
  }
  return Steps(head[1].toLongOrNull() ?: return null, head[2].toLongOrNull() ?: return null,
    unpacked(head[3]).ifEmpty { null }, if (head[4].isEmpty()) emptyList() else head[4].split(',').map(::unpacked), open, none = head[0] == "0")
}

/** What a button of the workout does. The words are those the app knows it by. */
internal enum class PressKind(val word: String) { DONE("done"), SKIP("skip"), REST("rest") }

/** A press: `key` is the set, or the start of the rest that is to end; `print` that of the set as the button showed it. */
internal data class Press(
  val n: Long, val kind: PressKind, val session: String, val key: String, val print: String, val at: Long,
  /** The app has it in the workout, or its workout is over. */
  val answered: Boolean = false,
)

/** Kept as text, one press a line. A damaged line is left out. */
internal fun writePresses(presses: List<Press>) = presses.joinToString("\n") {
  listOf(it.n, it.kind.word, packed(it.session), packed(it.key), it.print, it.at, if (it.answered) 1 else 0).joinToString("\t")
}
internal fun readPresses(text: String?): List<Press> = text.orEmpty().split('\n').mapNotNull { line ->
  val parts = line.split('\t')
  val kind = PressKind.entries.find { it.word == parts.getOrNull(1) }
  if (parts.size != 7 || kind == null) null
  else Press(parts[0].toLongOrNull() ?: return@mapNotNull null, kind, unpacked(parts[2]), unpacked(parts[3]), parts[4],
    parts[5].toLongOrNull() ?: return@mapNotNull null, parts[6] == "1")
}

/**
 * The number of the next press: after all there ever were, also where a part of what is known of them was lost. From the
 * clock, so that none is given twice even where all of it was.
 */
internal fun nextPress(counted: Long, presses: List<Press>, workout: Workout, now: Long): Long =
  (maxOf(counted, workout.steps?.applied ?: 0L, presses.maxOfOrNull { it.n } ?: 0L) + 1L).coerceAtLeast(now)

/** The presses to keep: those the app has not answered, and those it has not yet sent back as part of the workout. */
internal fun unsettled(presses: List<Press>, workout: Workout?) = presses.filter {
  !it.answered || (it.session == workout?.session && it.n > (workout.steps?.applied ?: Long.MAX_VALUE))
}

/** The workout after the presses that were not in it yet. They go by their numbers alone, whatever the clock said. */
internal fun Workout.with(presses: List<Press>) = presses.fold(this) { workout, press -> workout.with(press) }

internal fun Workout.with(press: Press): Workout {
  val steps = steps ?: return this
  if (press.session != session || press.n <= steps.applied) return this
  val next = copy(steps = steps.copy(applied = press.n))
  return when (press.kind) {
    PressKind.DONE -> next.done(press)
    PressKind.SKIP -> if (steps.open.none { it.id == press.key && steps.print(it) == press.print }) next else
      next.copy(steps = next.steps!!.copy(at = steps.at.takeIf { it != press.key }, skipped = steps.skipped - press.key + press.key))
    PressKind.REST -> if (restStart == 0L || restStart.toString() != press.key) next else next.copy(restStart = 0L, restEnd = 0L)
  }
}

private fun Workout.done(press: Press): Workout {
  val steps = steps ?: return this
  val id = press.key
  val now = press.at
  val set = steps.open.find { it.id == id && steps.print(it) == press.print } ?: return this
  val left = steps.copy(open = steps.open - set, skipped = steps.skipped - id)
  // A clock set back since does not make this the earlier one. The rest goes by the clock as it is now.
  val until = maxOf(until, now + steps.idle)
  if (set.isWarmup) return copy(until = until, steps = left.copy(at = null))
  // The rest comes after the round, not between partners. One that was skipped is not waited for.
  val partners = steps.open.filter { it.turn == set.turn && it.id != id && it.id !in steps.skipped }
  val next = partners.find { steps.open.indexOf(it) > steps.open.indexOf(set) } ?: partners.firstOrNull()
  val rests = next == null
  return copy(
    restStart = if (rests) now else 0L, restEnd = if (rests && set.restSeconds > 0L) now + set.restSeconds * 1000L else 0L,
    until = until, steps = left.copy(at = next?.id),
  )
}

/**
 * What the app sent, over what is shown (`before`). Without its sets (`steps`) the app could not read all of its own
 * workout, and has not taken in what was pressed: the rest that came of that stays as it is.
 */
internal fun Workout.over(before: Workout?, presses: List<Press>): Workout =
  if (steps != null || before?.session != session || presses.none { it.session == session && !it.answered }) this
  else copy(restStart = before.restStart, restEnd = before.restEnd, until = maxOf(until, before.until))

/** A button as it stands on the notification: it answers only for the set, as it was then, or the rest it was drawn for. */
internal data class WorkoutButton(val kind: PressKind, val key: String, val print: String = "") {
  /** How its intent says which one it is. */
  val name get() = packed(key) + "," + print
}
internal fun namedButton(kind: PressKind, name: String) = WorkoutButton(kind, unpacked(name.substringBefore(',')), name.substringAfter(',', ""))

/** While a rest counts down only that can be ended: its end goes on to the next set by itself. */
internal fun workoutButtons(workout: Workout, now: Long): List<WorkoutButton> {
  val steps = workout.steps ?: return emptyList()
  val counts = workout.rests(now)
  val set = steps.current
  return buildList {
    if (set != null && !counts) add(WorkoutButton(PressKind.DONE, set.id, steps.print(set)))
    if (counts || workout.openRest) add(WorkoutButton(PressKind.REST, workout.restStart.toString()))
    else if (set != null && steps.hasOther) add(WorkoutButton(PressKind.SKIP, set.id, steps.print(set)))
  }
}

/** The set to do now or after the rest. Empty where the app told nothing about its sets. */
internal fun workoutLine(workout: Workout, now: Long): String {
  val steps = workout.steps?.takeIf { !it.none } ?: return ""
  val set = steps.current?.label ?: "모든 세트 완료"
  return if (workout.rests(now) || workout.openRest) "휴식 · $set" else set
}

/**
 * Buttons answer only once they have stood for so long. A second press this soon is the first one again, and a finger on
 * its way to end a rest that just ended by itself would check a set.
 */
internal const val STANDS_MS = 600L
internal fun stands(since: Long, now: Long) = since == 0L || now - since >= STANDS_MS
