package com.shanidms22.glucose

import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone
import kotlin.math.floor

private data class BasalSchedule(val zone: TimeZone, val rates: List<Pair<Int, Double>>)
private data class EffectiveBasalSchedule(val start: Long, val schedule: BasalSchedule)
private data class BasalControl(
  val start: Long, val end: Long?, val restore: Boolean = false,
  val programmedRate: Double? = null,
  val percentDelta: Double? = null,
)

/**
 * Loop can upload whole-second starts alongside fractional-minute durations.
 * For adjacent completed temps from that same uploader, align a subsecond
 * overrun to the next start. Keep the amount intact before clipping to the
 * requested period. This correction applies only to the estimate.
 */
private fun alignedBasalIntervals(intervals: Map<WidgetBasalInterval, String?>, endMs: Long): List<WidgetBasalInterval>? {
  val sorted = intervals.keys.sortedBy { it.start }
  return sorted.takeWhile { it.start < endMs }.mapIndexed { index, current ->
    val next = sorted.getOrNull(index + 1)
    if (next == null || current.end <= next.start) return@mapIndexed current
    val source = intervals[current]
    if (source == null || source != intervals[next] || current.start >= next.start ||
      current.end >= next.end || current.end - next.start >= 1_000L ||
      sorted.getOrNull(index + 2)?.start == next.start) {
      // Conflicts beyond the cutoff cannot invalidate an earlier window.
      if (next.start >= endMs) return@mapIndexed current
      return null
    }
    current.copy(end = next.start)
  }
}

/** Completed delivered amounts win; the schedule fills only uncovered time. */
internal fun withWidgetBasalEstimate(
  recorded: WidgetInsulinStats?, treatments: JSONArray?, profile: JSONObject?,
  startMs: Long, endMs: Long, observedAtMs: Long, zone: TimeZone,
  treatmentObservedAtMs: (JSONObject) -> Long = { observedAtMs },
): WidgetInsulinStats? {
  if (recorded == null) return null
  if (treatments == null) return recorded.copy(estimatedBasalUnits = null, estimatedTotalUnits = null)
  return WidgetTreatments(treatments, observedAtMs, treatmentObservedAtMs)
    .withBasalEstimate(recorded, profile, startMs, endMs, zone)
}

internal fun WidgetTreatments.withBasalEstimate(
  recorded: WidgetInsulinStats, profile: JSONObject?, startMs: Long, endMs: Long, zone: TimeZone,
): WidgetInsulinStats {
  val basal = estimateWidgetBasal(profile, startMs, endMs, zone)
  val total = if (basal != null && recorded.totalBolus != null) (basal + recorded.totalBolus).takeIf { it.isFinite() } else null
  return recorded.copy(estimatedBasalUnits = basal, estimatedTotalUnits = total)
}

internal fun validWidgetBasalProfile(profile: JSONObject?, asOfMs: Long, zone: TimeZone): Boolean =
  parseBasalSchedules(profile, asOfMs, asOfMs, zone) != null

private fun parseBasalSchedules(
  profile: JSONObject?, startMs: Long, endMs: Long, zone: TimeZone,
): List<EffectiveBasalSchedule>? {
  if (profile == null) return null
  val history = profile.optJSONArray("basalProfileHistory") ?: return parseBasalSchedule(profile, startMs, zone)
    ?.let { listOf(EffectiveBasalSchedule(startMs, it)) }
  if (history.length() == 0) return null
  val verifiedThrough = widgetParseTimestamp(profile.opt("basalProfileHistoryThroughMs")) ?: return null
  if (endMs - 1 > verifiedThrough) return null
  val schedules = mutableMapOf<Long, BasalSchedule>()
  for (index in 0 until history.length()) {
    val row = history.optJSONObject(index) ?: return null
    val effective = widgetParseTimestamp(row.opt("startDate")) ?: return null
    if (effective > verifiedThrough) return null
    val schedule = parseBasalSchedule(row, effective, zone) ?: return null
    val previous = schedules[effective]
    if (previous != null && previous != schedule) return null
    schedules[effective] = schedule
  }
  val sorted = schedules.toSortedMap().map { EffectiveBasalSchedule(it.key, it.value) }
  val carryIn = sorted.indexOfLast { it.start <= startMs }
  if (carryIn < 0) return null
  // Historical caches cover a full date, while comparisons use a moving matched cutoff.
  return sorted.drop(carryIn).filter { it.start <= endMs }
}

private fun parseBasalSchedule(profile: JSONObject?, asOfMs: Long, fallbackZone: TimeZone): BasalSchedule? {
  if (profile == null) return null
  val effective = widgetParseTimestamp(profile.opt("startDate")) ?: return null
  if (effective > asOfMs) return null
  val name = profile.optString("defaultProfile", "").takeIf { it.isNotBlank() } ?: return null
  val selected = profile.optJSONObject("store")?.optJSONObject(name) ?: return null
  val rawZone = selected.optString("timezone", profile.optString("timezone", "")).trim().replace("ETC/", "Etc/")
  val zone = when {
    rawZone.isEmpty() -> fallbackZone
    TimeZone.getAvailableIDs().contains(rawZone) -> TimeZone.getTimeZone(rawZone)
    Regex("(?:GMT|UTC)[+-](?:[01]?\\d|2[0-3])(?::[0-5]\\d)?", RegexOption.IGNORE_CASE).matches(rawZone) -> TimeZone.getTimeZone(rawZone.uppercase().replace("UTC", "GMT"))
    Regex("[+-](?:[01]\\d|2[0-3]):[0-5]\\d").matches(rawZone) -> TimeZone.getTimeZone("GMT$rawZone")
    else -> return null
  }
  val rows = selected.optJSONArray("basal") ?: return null
  if (rows.length() == 0) return null
  val rates = mutableListOf<Pair<Int, Double>>()
  for (index in 0 until rows.length()) {
    val row = rows.optJSONObject(index) ?: return null
    val rate = widgetNonnegative(row.opt("value")) ?: return null
    fun textualSeconds(): Int? {
      val parts = Regex("^(\\d{2}):(\\d{2})(?::(\\d{2}))?$").matchEntire(row.optString("time", ""))?.groupValues ?: return null
      val hours = parts[1].toInt(); val minutes = parts[2].toInt(); val seconds = parts[3].ifEmpty { "0" }.toInt()
      if (hours !in 0..23 || minutes !in 0..59 || seconds !in 0..59) return null
      return hours * 3600 + minutes * 60 + seconds
    }
    val textual = if (!row.isNull("time")) textualSeconds() ?: return null else null
    val seconds = if (!row.isNull("timeAsSeconds")) {
      val numericSeconds = widgetNumeric(row.opt("timeAsSeconds"))?.takeIf { it == floor(it) }?.toInt() ?: return null
      if (textual != null && textual != numericSeconds) return null
      numericSeconds
    } else textual ?: return null
    if (seconds !in 0..86_399) return null
    rates.add(seconds to rate)
  }
  val sorted = rates.sortedBy { it.first }
  if (sorted.first().first != 0 || sorted.map { it.first }.distinct().size != sorted.size) return null
  return BasalSchedule(zone, sorted)
}

private fun WidgetTreatments.estimateWidgetBasal(
  profile: JSONObject?, startMs: Long, endMs: Long, zone: TimeZone,
): Double? {
  if (malformed || endMs <= startMs || endMs > observedAtMs) return null
  val schedule = parseBasalSchedules(profile, startMs, endMs, zone) ?: return null
  val controls = mutableListOf<BasalControl>()
  val recordedIntervals = linkedMapOf<WidgetBasalInterval, String?>()
  val fingerprints = mutableSetOf<String>()
  for (treatment in rows) {
    val row = treatment.row
    val type = treatment.type
    if (Regex("^Profile\\s*(Switch|Change)$", RegexOption.IGNORE_CASE).matches(type)) {
      val changedAt = treatment.start ?: return null
      if (changedAt >= endMs) continue
      val switchEnd = treatment.end ?: return null
      // defaultProfile does not prove which profile/percentage an active switch selected.
      if (switchEnd <= changedAt || switchEnd > startMs) return null
      continue
    }
    val isBasal = treatment.isBasal
    val suspended = Regex("^(Suspend\\s*Pump|Pump\\s*Suspend)$", RegexOption.IGNORE_CASE).matches(type)
    val resumed = Regex("^(Resume\\s*Pump|Pump\\s*Resume)$", RegexOption.IGNORE_CASE).matches(type)
    val unknownBasalControl = !isBasal && !suspended && !resumed &&
      Regex("basal|suspend.*pump|pump.*suspend|resume.*pump|pump.*resume", RegexOption.IGNORE_CASE).containsMatchIn(type)
    if (!isBasal && !suspended && !resumed && !unknownBasalControl) continue
    val start = treatment.start ?: return null
    // For historical windows a completed successor can establish the exact
    // boundary. Its command and amount never enter the requested period.
    if (start >= endMs && (!isBasal || start - endMs >= 1_000L)) continue
    if (unknownBasalControl) { controls.add(BasalControl(start, null)); continue }
    if (resumed) { controls.add(BasalControl(start, start, restore = true)); continue }
    val end = treatment.end
    if (start >= endMs && (end == null || end <= start)) continue
    if (suspended) {
      if (treatment.hasLifetime && (end == null || end < start)) return null
      controls.add(BasalControl(start, end?.takeIf { it > start }, programmedRate = 0.0)); continue
    }
    if (end == null || end < start) { controls.add(BasalControl(start, null)); continue }
    if (end == start) { controls.add(BasalControl(start, start, restore = true)); continue }
    val interval = treatment.basalInterval
    val invalidRecorded = treatment.invalidBasalAmount
    // Completed amount evidence is independent of commands which may have superseded it.
    if (invalidRecorded && start < endMs && end > startMs) return null
    if (interval != null && end > startMs) {
      val uploader = treatment.loopDurationSource
      // Duplicates count once. Conflicting provenance cannot justify alignment.
      recordedIntervals[interval] = if (interval in recordedIntervals &&
        recordedIntervals[interval] != uploader) null else uploader
    }
    if (start >= endMs) continue
    val absolute = if (!row.isNull("absolute")) widgetNonnegative(row.opt("absolute")) else null
    val invalidAbsolute = !row.isNull("absolute") && absolute == null
    val mode = (row.opt("temp") as? String)?.trim()?.lowercase()
    val hasPercent = !row.isNull("percent") || mode == "percentage"
    val percent = if (hasPercent) widgetNumeric(row.opt("percent"))?.takeIf { it >= -100 } else null
    val rate = if (!hasPercent && !row.isNull("rate") && (row.isNull("temp") || mode == "absolute"))
      widgetNonnegative(row.opt("rate")) else null
    val control = BasalControl(start, end,
      programmedRate = if (interval != null || invalidRecorded || invalidAbsolute) null else absolute ?: rate,
      percentDelta = if (interval != null || invalidRecorded || invalidAbsolute || absolute != null) null else percent)
    if (fingerprints.add(control.toString())) controls.add(control)
  }
  val actuals = alignedBasalIntervals(recordedIntervals, endMs) ?: return null
  val sorted = mutableListOf<BasalControl>()
  for (control in controls.sortedBy { it.start }) {
    val previous = sorted.lastOrNull()
    if (previous == null || previous.start != control.start) sorted.add(control)
    else if (previous != control) {
      // Conflicting commands identify no unique programmed rate. Completed actual
      // delivery can still resolve that time; uncovered portions remain unknown.
      val until = maxOf(previous.end ?: Long.MAX_VALUE, control.end ?: Long.MAX_VALUE)
      sorted[sorted.lastIndex] = BasalControl(control.start, until.takeUnless { it == Long.MAX_VALUE })
    }
  }
  var cursor = startMs
  var total = 0.0
  var index = 0
  var actualIndex = 0
  var active: BasalControl? = null
  while (cursor < endMs) {
    while (index < sorted.size && sorted[index].start <= cursor) active = sorted[index++]
    while (actualIndex < actuals.size && actuals[actualIndex].end <= cursor) actualIndex++
    val nextActual = actuals.getOrNull(actualIndex)
    val actual = nextActual?.takeIf { it.start <= cursor && cursor < it.end }
    val command = active?.takeIf { !it.restore && (it.end == null || cursor < it.end) }
    val until = minOf(endMs, sorted.getOrNull(index)?.start ?: endMs, command?.end ?: endMs,
      actual?.end ?: nextActual?.start ?: endMs)
    val value = when {
      actual != null -> actual.unitsBetween(cursor, until)
      command?.programmedRate != null -> command.programmedRate * (until - cursor) / HOUR_MS
      command?.percentDelta != null -> integrateSchedule(schedule, cursor, until)?.let { it * (100 + command.percentDelta) / 100 }
      command != null -> null
      else -> integrateSchedule(schedule, cursor, until)
    } ?: return null
    total += value
    if (!total.isFinite() || until <= cursor) return null
    cursor = until
  }
  return total.takeIf { it >= 0 }
}

/** Wall-clock schedule with actual elapsed durations, including repeated/skipped DST hours. */
private fun integrateSchedule(schedules: List<EffectiveBasalSchedule>, start: Long, end: Long): Double? {
  var cursor = start
  var total = 0.0
  while (cursor < end) {
    val index = schedules.indexOfLast { it.start <= cursor }
    if (index < 0) return null
    val until = minOf(end, schedules.getOrNull(index + 1)?.start ?: end)
    val value = integrateSingleSchedule(schedules[index].schedule, cursor, until) ?: return null
    total += value
    cursor = until
  }
  return total.takeIf { it.isFinite() }
}

private fun integrateSingleSchedule(schedule: BasalSchedule, start: Long, end: Long): Double? {
  var cursor = start
  var total = 0.0
  val clock = Calendar.getInstance(schedule.zone)
  while (cursor < end) {
    clock.timeInMillis = cursor
    val second = clock.get(Calendar.HOUR_OF_DAY) * 3600 + clock.get(Calendar.MINUTE) * 60 + clock.get(Calendar.SECOND)
    val rate = schedule.rates.last { it.first <= second }.second
    // Check every elapsed minute so a timezone offset change is observed at its real boundary.
    var until = minOf(end, (cursor / MINUTE_MS + 1) * MINUTE_MS)
    schedule.rates.firstOrNull { it.first > second && it.first / 60 == second / 60 }?.let {
      until = minOf(until, cursor + (it.first - second) * 1000L - clock.get(Calendar.MILLISECOND))
    }
    total += rate * (until - cursor) / HOUR_MS
    cursor = until
  }
  return total.takeIf { it.isFinite() }
}

private const val MINUTE_MS = 60_000L
private const val HOUR_MS = 3_600_000.0
