package com.shanidms22.glucose

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToLong

/** Resolve revisions once for the entire comparison, before discarding tombstones.
 * Keep each winning object so historical rows retain their original observation time. */
internal class WidgetTreatments(
  source: JSONArray,
  val observedAtMs: Long,
  observedAt: (JSONObject) -> Long = { observedAtMs },
) {
  val rows: List<WidgetTreatment>
  val malformed: Boolean

  init {
    fun revision(row: JSONObject) =
      widgetParseTimestamp(row.opt("srvModified")) ?: widgetParseTimestamp(row.opt("modified_at")) ?: 0L

    val latest = linkedMapOf<String, JSONObject>()
    var invalid = false
    for (index in 0 until source.length()) {
      val row = source.optJSONObject(index)
      if (row == null) {
        invalid = true
        continue
      }
      val identity = sequenceOf("syncIdentifier", "identifier", "_id")
        .mapNotNull { (row.opt(it) as? String)?.trim() }
        .firstOrNull { it.isNotEmpty() } ?: "row:$index"
      val previous = latest[identity]
      if (previous == null || revision(row) >= revision(previous)) latest[identity] = row
    }
    malformed = invalid
    rows = latest.values.mapNotNull { row ->
      if (row.opt("isValid") == false || row.opt("deleted") == true) null
      else WidgetTreatment(row, minOf(observedAtMs, observedAt(row)))
    }
  }
}

internal class WidgetTreatment(val row: JSONObject, observedAtMs: Long) {
  val type = row.optString("eventType", "")
  val isBolus = type.contains("bolus", true)
  val isBasal = type.equals("Temp Basal", true) || type.equals("Basal", true)
  val start = widgetParseTimestamp(row.opt("created_at")) ?: widgetParseTimestamp(row.opt("timestamp"))
    ?: widgetParseTimestamp(row.opt("date"))
  private val hasExplicitEnd = !row.isNull("endDate") || !row.isNull("endTime")
  val hasLifetime = hasExplicitEnd || !row.isNull("duration")
  val end = start?.let { endTime(it) }
  private val completed = end != null && end <= observedAtMs && row.opt("isMutable") != true && row.opt("mutable") != true

  private val loop = row.optString("enteredBy", "").takeIf { it.startsWith("loop://", true) }
  val loopDurationSource = loop?.takeIf {
    type.equals("Temp Basal", true) && !hasExplicitEnd && start != null && start % 1_000L == 0L
  }
  // A malformed explicit amount must never fall through to a programmed rate.
  private val explicit = when {
    !row.isNull("deliveredUnits") -> row.opt("deliveredUnits")
    isBolus -> row.opt("insulin")
    isBasal && loop != null && !row.isNull("amount") -> row.opt("amount")
    else -> null
  }
  private val units = if (completed) widgetNonnegative(explicit) else null
  val bolusUnits = if (isBolus) units else null
  val invalidBasalAmount = isBasal && completed && explicit != null && units == null
  val basalInterval = if (isBasal && units != null && start != null && end != null && end > start)
    WidgetBasalInterval(start, end, units) else null

  private fun endTime(startMs: Long): Long? {
    if (hasExplicitEnd) return widgetParseTimestamp(row.opt("endDate")) ?: widgetParseTimestamp(row.opt("endTime"))
    // A bolus can be instantaneous. A missing duration cannot cancel a temp basal.
    if (!hasLifetime) return if (isBolus) startMs else null
    val durationMs = (widgetNonnegative(row.opt("duration")) ?: return null) * 60_000
    if (!durationMs.isFinite() || durationMs > MAX_TIMESTAMP_MS - startMs) return null
    return startMs + durationMs.roundToLong()
  }
}

/** Prorate a completed dose over the covered segment of this interval. */
internal data class WidgetBasalInterval(val start: Long, val end: Long, val units: Double) {
  fun unitsBetween(left: Long, right: Long): Double = units * ((right - left).toDouble() / (end - start))
}

internal fun widgetNonnegative(value: Any?): Double? = widgetNumeric(value)?.takeIf { it >= 0 }
